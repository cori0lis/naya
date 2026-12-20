import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {app} from '../server/http.mjs';
import {openStore} from '../server/store.mjs';
import {products,quote} from '../assets/js/catalog.mjs';

const id = products[0].id;
const lines = [{id,quantity:1}];
const expectedTotal = quote(lines).total;
const contact = {name:'Camille Test',email:'camille@example.com',street:'1 rue Exemple',postcode:'75001',city:'Paris'};
const reserve = (store,provider='local') =>
  store.reserve({token:randomUUID(),lines,expectedTotal,contact},provider);
async function setup(t, stripe) {
  const store = openStore(':memory:');
  const key = randomBytes(32).toString('hex');
  const server = app(store,stripe,key);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    await new Promise(resolve=>server.close(resolve));
    store.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const post = (url,body,manager=false) => fetch(origin+'/api/'+url,{
    method:'POST',headers:{origin,'Content-Type':'application/json',...(manager && {authorization:'Bearer '+key})},
    body:JSON.stringify(body)
  });
  return {store,origin,post,manage:body=>post('manage',body,true)};
}

test('buyer history preserves requested order and never fetches a payment or exposes private fields',async t=>{
  let calls = 0;
  const {store,post} = await setup(t,{sessions:{retrieve:()=>calls++}});
  const a = reserve(store), b = reserve(store,'stripe');
  store.setSession(b.ref,'cs_test_history');
  const tokens = [b.token,randomUUID(),a.token];
  const response = await post('history',{tokens});
  assert.equal(response.headers.get('cache-control'),'no-store');
  const summary = r => ({reference:r.ref,created:r.created,state:r.state,total:expectedTotal});
  assert.deepEqual(await response.json(),[summary(b),null,summary(a)]);
  assert.equal(calls,0);
  assert.equal((await post('history',{tokens:Array.from({length:20},()=>randomUUID())})).status,200);
  for (const tokens of [null,'oops',[],[a.ref],[a.token,a.token],Array.from({length:21},()=>randomUUID())])
    assert.equal((await post('history',{tokens})).status,400);
});

test('seller searches by reference and state and sees a stable second page for equal timestamps',async t=>{
  const {store,post,manage} = await setup(t);
  t.mock.method(Date,'now',()=>1760000000000);
  const rows = Array.from({length:32},()=>reserve(store));
  const other = reserve(store,'stripe');
  store.setSession(other.ref,'cs_test_paid');
  store.transition(other.ref,'paid',{id:'cs_test_paid',client_reference_id:other.ref,
    currency:'eur',amount_total:expectedTotal,livemode:false,payment_status:'paid'});
  store.transition(rows[0].ref,'preparing');
  assert.equal((await post('manage',{op:'overview'})).status,403);
  const read = async query=>(await manage({op:'overview',query})).json();
  const first = await read({filter:'ready'});
  assert.equal(first.orders.length,25);
  assert.deepEqual(Object.keys(first.orders[0]).sort(),['created','reference','state','total']);
  const second = await read({filter:'ready',cursor:first.next});
  assert.equal(second.next,null);
  assert.deepEqual([...first.orders,...second.orders].map(o=>o.reference),
    [...rows.slice(1),other].map(o=>o.ref).sort().reverse());
  const search = rows[0].ref.slice(3).toLowerCase();
  assert.equal((await read({search})).orders[0].reference,rows[0].ref);
  assert.deepEqual((await read({search,filter:'ready'})).orders,[]);
  for (const query of [{filter:'x'},{search:'NY-1234'},{cursor:{}},{cursor:{ref:rows[1].ref,created:1.5}}])
    assert.equal((await manage({op:'overview',query})).status,400);
});

test('seller pagination holds its initial order set until refresh, even on tied timestamps',async t=>{
  const {store,manage} = await setup(t);
  let now = 1760000000000;
  t.mock.method(Date,'now',()=>now);
  const original = Array.from({length:28},()=>reserve(store).ref).sort().reverse();
  const read = async query=>(await manage({op:'overview',query})).json();
  const refs = page=>page.orders.map(o=>o.reference);
  const first = await read({filter:'ready'});
  const view = {filter:'ready',snapshot:first.snapshot};
  reserve(store); // Same millisecond. Its random reference can sort anywhere.
  const second = await read({...view,cursor:first.next});
  now++;
  const latest = reserve(store);
  const previous = await read(view);
  assert.deepEqual([...refs(previous),...refs(second)],original);
  assert.deepEqual(previous.next,first.next);
  assert.equal(second.next,null);
  assert.equal(refs(await read({filter:'ready'}))[0],latest.ref);
  for (const snapshot of [-1,'1',1.5,Number.MAX_SAFE_INTEGER+1])
    assert.equal((await manage({op:'overview',query:{snapshot}})).status,400);
});

test('stale seller refund cannot change shipped inventory',async t=>{
  const {store,manage} = await setup(t);
  const {ref:reference} = reserve(store);
  store.transition(reference,'preparing');
  const {order,address} = await (await manage({op:'detail',reference})).json();
  assert.deepEqual(address,contact);
  assert.equal(order.state,'preparing');
  store.transition(reference,'sent');
  const before = store.stock();
  assert.equal((await manage({op:'refunded',reference,expectedState:order.state})).status,409);
  assert.equal((await manage({op:'refunded',reference})).status,400);
  assert.equal(store.detail(reference).order.state,'sent');
  assert.deepEqual(store.stock(),before);
});

test('static assets revalidate without transferring bytes and never cache the shop or stock',async t=>{
  const {origin} = await setup(t);
  const url = origin + '/assets/js/shop.mjs';
  const original = await fetch(url);
  const tag = original.headers.get('etag');
  assert.match(tag,/^W\//);
  const size = (await original.arrayBuffer()).byteLength;
  const head = await fetch(url,{method:'HEAD'});
  assert.equal(head.headers.get('content-length'),String(size));
  assert.equal(await head.text(),'');
  const fresh = await fetch(url,{headers:{'if-none-match':'"other", '+tag}});
  assert.equal(fresh.status,304);
  assert.equal(await fresh.text(),'');
  assert.equal((await fetch(url,{headers:{'if-none-match':'"old"'}})).status,200);
  for (const path of ['/','/gestion','/api/store']) {
    const res = await fetch(origin+path,{headers:{'if-none-match':tag}});
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.equal(res.status,200);
    await res.text();
  }
});
