import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import Stripe from 'stripe';
import { app } from '../server/http.mjs';
import { openStore, receipt, ShopError } from '../server/store.mjs';
import { testProvider } from '../server/payment.mjs';
import { quote, products } from '../assets/js/catalog.mjs';

const first = products[0].id, last = products.at(-1).id;
const line = (quantity=1,id=first) => ({id,quantity});
function order(lines=[line()]) {
  return {
    token:randomUUID(), lines, expectedTotal:quote(lines).total,
    contact:{name:'Alice Test',street:'1 rue Exemple',email:'alice@example.com',city:'Paris',postcode:'75001'},
  };
}
async function fixture(t, provider=null) {
  const store = openStore(':memory:');
  const srv = app(store,provider);
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>srv.close(resolve));
    store.close();
  });
  const origin = 'http://127.0.0.1:'+srv.address().port;
  const post = (path, body, headers={}) => fetch(origin+'/api/'+path,{
    method:'POST', headers:{origin,'Content-Type':'application/json',...headers}, body:JSON.stringify(body),
  });
  return {store,origin,post};
}
test('quotes use cents, enforce quantities and apply free shipping at exactly €39',()=>{
  assert.deepEqual(quote([line()]),{subtotal:690,shipping:490,total:1180});
  assert.deepEqual(quote([line(6,last)]),{subtotal:3900,shipping:0,total:3900});
  for (const lines of [[],[line(0)],[line(-2)],[line(21)],[line(1.5)],[line(1,'unknown')],
    [line('1')],[line(),line()],[null],null,{}]) assert.equal(quote(lines),null);
});
test('all pages render, private files stay private and error responses are bounded', async t=>{
  const {origin,post}=await fixture(t);
  for (const path of ['/','/lettre.html',...products.map(p=>'/produit/'+p.id)]) {
    const res = await fetch(origin+path);
    assert.equal(res.status,200);
    assert.doesNotMatch(await res.text(),/undefined|\{\{/);
    assert.equal(res.headers.get('x-robots-tag'),'noindex');
  }
  for(const path of ['/server/store.mjs','/package.json','/produit/inconnu','/.git/config']) {
    assert.equal((await fetch(origin+path)).status,404);
  }
  assert.equal((await post('checkout',order(),{origin:'https://example.com'})).status,403);
  assert.equal((await post('checkout',order(),{'Content-Type':'text/plain'})).status,403);
  assert.equal((await post('checkout',{...order(),data:'x'.repeat(8500)})).status,413);
  assert.equal((await post('status',order())).status,404);
});
test('server owns prices, validates destinations and hides contact details in tracking',async t=>{
  const {store,post} = await fixture(t);
  const data = order();
  for (const [k,v] of [['name',' '],['city',''],['email','a@b'],['street','ab\rcd'],['postcode','97111']]) {
    const result = await post('checkout',{...data,contact:{...data.contact,[k]:v}});
    assert.equal(result.status,400);
  }
  assert.equal((await post('checkout',{...data,expectedTotal:1})).status,409);
  assert.equal(store.stock()[first],40);
  data.lines[0].unit = 0;
  const result = await (await post('checkout',data)).json();
  assert.equal(result.lines[0].unit,690);
  assert.equal(result.total,1180);
  assert.equal(result.state,'simulated');
  assert.deepEqual(store.address(result.reference),data.contact);
  assert.doesNotMatch(JSON.stringify(result),/alice|Paris|token|email|75001/i);
  assert.deepEqual(await (await post('status',{token:data.token})).json(),result);
  assert.equal((await post('status',{token:result.reference})).status,400);
  assert.equal((await post('checkout',{...data,contact:{...data.contact,city:'Another'}})).status,409);
});
test('repeated checkout returns the same order and decrements once',async t=>{
  const {store,post} = await fixture(t);
  const data = order();
  const results = await Promise.all([post('checkout',data),post('checkout',data)]);
  assert.deepEqual(await results[0].json(),await results[1].json());
  assert.equal(store.stock()[first],39);
  assert.equal(store.list().length,1);
});
test('two buyers race for the last box, rollback also restores earlier lines',async t=>{
  const {store,post}=await fixture(t);
  for(const n of [20,19]) store.reserve(order([line(n)]),'local');
  const results = await Promise.all([1,2].map(()=>post('checkout',order([line(1,last),line()]))));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(store.stock()[first],0);
  assert.equal(store.stock()[last],39);
  assert.equal(store.list().length,3);
  const {reference} = await results.find(r=>r.ok).json();
  store.transition(reference,'cancelled');
  assert.throws(()=>store.transition(reference,'cancelled'), ShopError);
  assert.equal(store.stock()[first],1);
  assert.equal(store.stock()[last],40);
});
test('seller actions persist across restarts in a temporary home',t=>{
  const home=mkdtempSync(join(tmpdir(),'naya-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const cli=(...args)=>execFileSync(process.execPath,['server/orders.mjs',...args],{
    env:{...process.env,HOME:home}, encoding:'utf8',stdio:'pipe',
  });
  assert.match(cli('stock'),/40/);
  const db=join(home,'.naya-test','shop.sqlite');
  const store=openStore(db);
  const row=store.reserve(order(),'local');
  assert.throws(()=>store.transition(row.ref,'sent'), ShopError);
  store.close();
  assert.ok(cli('list').includes(row.ref));
  assert.match(cli('show',row.ref),/alice@example.com/);
  cli('restock',first,'8');
  cli('preparing',row.ref);
  cli('sent',row.ref);
  const again=openStore(db);
  assert.equal(receipt(again.lookup(row.token)).state,'sent');
  assert.equal(again.stock()[first],47);
  again.close();
});
test('sandbox requires explicit selection and rejects live keys',()=>{
  assert.equal(testProvider({}),null);
  for(const env of [{NAYA_PAYMENT:'live'}, {NAYA_PAYMENT:'stripe-test'},{
    NAYA_PAYMENT:'stripe-test',STRIPE_SECRET_KEY:'sk_live_dummy',STRIPE_WEBHOOK_SECRET:'whsec_dummy',
  }]) assert.throws(()=>testProvider(env));
});
const secret='whsec_local_fixture';
const sdk=new Stripe('sk_test_fixture');
function mockStripe(){
  const provider=testProvider({NAYA_PAYMENT:'stripe-test',STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:secret});
  const session={id:'cs_test_fixture',currency:'eur',amount_total:1180,livemode:false,status:'open',
    payment_status:'unpaid',url:'https://checkout.stripe.com/mock'};
  const calls=[];
  provider.sessions={
    async create(params,opts){
      calls.push({params,opts});
      session.client_reference_id=params.client_reference_id;
      return session;
    },
    async retrieve(id){assert.equal(id,session.id);return session;},
  };
  return {provider,calls,session};
}
const signed=(post,session,valid=true)=>{
  const event={type:'checkout.session.'+(session.status==='expired'?'expired':'completed'),livemode:false,data:{object:session}};
  const signature=sdk.webhooks.generateTestHeaderString({payload:JSON.stringify(event),secret:valid?secret:'wrong'});
  return post('stripe',event,{'stripe-signature':signature});
};
test('Stripe test checkout uses server totals, binds signed events to one order and handles duplicates', async t=>{
  const {provider,session,calls}=mockStripe();
  const {store,post}=await fixture(t,provider);
  const data=order();
  const result=await (await post('checkout',data)).json();
  assert.equal(result.url,session.url);
  assert.equal(result.state,'pending');
  assert.equal(calls[0].opts.idempotencyKey,result.reference);
  assert.deepEqual(calls[0].params.line_items.map(l=>l.price_data.unit_amount),[690,490]);
  assert.equal((await (await post('status',data)).json()).url,undefined);
  assert.equal((await (await post('resume',data)).json()).url,session.url);
  assert.equal(calls.length,1);
  const paid={...session,payment_status:'paid',status:'complete'};
  assert.equal((await signed(post,paid,false)).status,400);
  for(const diff of [{id:'cs_test_other'},{amount_total:0},{livemode:true},{currency:'usd'}])
    assert.equal((await signed(post,{...paid,...diff})).status,400);
  assert.equal(store.lookup(data.token).state,'pending');
  for(let i=0;i<2;i++) assert.equal((await signed(post,paid)).status,200);
  assert.equal(store.lookup(data.token).state,'paid');
  store.transition(result.reference,'preparing');
  await signed(post,paid);
  assert.equal(store.lookup(data.token).state,'preparing');
  assert.equal(store.stock()[first],39);
});
test('expired Stripe test session restores stock exactly once', async t=>{
  const {provider,session}=mockStripe();
  const {store,post}=await fixture(t,provider);
  const data=order();
  await post('checkout',data);
  for(let i=0;i<2;i++) await signed(post,{...session,status:'expired'});
  assert.equal(store.lookup(data.token).state,'cancelled');
  assert.equal(store.stock()[first],40);
});
test('an uncertain Stripe request retries the same reference without a second order',async t=>{
  const {provider,calls}=mockStripe();
  const create=provider.sessions.create;
  provider.sessions.create=async(...args)=>{
    const session=await create(...args);
    if(calls.length===1) throw Error('disconnect');
    return session;
  };
  const {post,store}=await fixture(t,provider);
  const data=order();
  assert.equal((await post('checkout',data)).status,503);
  assert.equal((await post('resume',data)).status,200);
  assert.deepEqual(calls[0],calls[1]);
  assert.equal(store.stock()[first],39);
  assert.equal(store.list().length,1);
});

test('an unlinked checkout releases stock after one hour and refuses a late link', async t=>{
  const {provider,calls}=mockStripe();
  const {store,post}=await fixture(t,provider);
  const data=order();
  const row=store.reserve(data,'stripe');
  assert.equal((await (await post('status',data)).json()).state,'pending');
  assert.equal(calls.length,0);
  store.releaseStale(row.created+3599999);
  assert.equal(store.stock()[first],39);
  store.releaseStale(row.created+3600000);
  store.releaseStale(row.created+3700000);
  assert.equal(store.stock()[first],40);
  assert.equal(store.lookup(data.token).state,'cancelled');
  assert.throws(()=>store.setSession(row.ref,'cs_test_late'),ShopError);
  const second=order();
  store.reserve(second,'stripe');
  assert.equal((await (await post('cancel',second)).json()).state,'cancelled');
  assert.equal(store.stock()[first],40);
});
test('a linked reservation needs confirmed expiry for cancellation',async t=>{
  const {provider,session}=mockStripe();
  const {store,post}=await fixture(t,provider);
  const data=order();
  await post('checkout',data);
  store.releaseStale(Date.now()+7200000);
  assert.equal(store.stock()[first],39);
  provider.sessions.expire=async()=>{throw Error('timeout');};
  assert.equal((await post('cancel',data)).status,503);
  assert.equal(store.stock()[first],39);
  provider.sessions.expire=async()=>({...session,status:'expired'});
  for(let i=0;i<2;i++) assert.equal((await (await post('cancel',data)).json()).state,'cancelled');
  assert.equal(store.stock()[first],40);
});
test('cancellation racing a completed payment keeps the paid order',async t=>{
  const {provider,session}=mockStripe();
  const {store,post}=await fixture(t,provider);
  const data=order();
  await post('checkout',data);
  provider.sessions.expire=async()=>{
    session.status='complete';
    session.payment_status='paid';
    throw Error('already completed');
  };
  assert.equal((await (await post('cancel',data)).json()).state,'paid');
  assert.equal(store.stock()[first],39);
});
