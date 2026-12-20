import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { products, quote } from '../assets/js/catalog.mjs';
import { openStore, receipt, ShopError } from '../server/store.mjs';

const item = products[0].id;
const parcel = {carrier:'laposte', tracking:'AA0012345FR'};
function order() {
  const lines = [{id:item,quantity:2}];
  return {token:randomUUID(),lines,expectedTotal:quote(lines).total,
    contact:{name:'<b>Fictif</b>',street:'1 rue Fictive',city:'Tours',postcode:'37000',email:'fiction@example.test'}};
}
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),'naya-ops-'));
  const directory = join(home,'.naya-test');
  mkdirSync(directory,{mode:0o700});
  const file = join(directory,'shop.sqlite');
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(home,{force:true,recursive:true});
  });
  const open = (path=file) => {
    const store = openStore(path);
    chmodSync(path,0o600);
    stores.push(store);
    return store;
  };
  function cli(script, ...args) {
    const result = spawnSync(process.execPath,['server/'+script+'.mjs',...args],{
      env:{HOME:home,PATH:process.env.PATH},encoding:'utf8',timeout:10000,
    });
    if (result.error) throw result.error;
    assert.doesNotMatch(result.stdout + result.stderr,/Fictif|Fictive|Tours|37000|fiction@example|AA0012345FR/);
    return result;
  }
  return {home,directory,file,open,cli};
}
function sandbox(store) {
  const row = store.reserve(order(),'stripe');
  const session = {id:'cs_test_'+randomUUID(),client_reference_id:row.ref,currency:'eur',livemode:false,
    amount_total:JSON.parse(row.totals).total,payment_status:'paid',status:'complete'};
  store.setSession(row.ref,session.id);
  return session;
}

test('simulated receipts, tracking and refunds are private and ordered',async t=>{
  const {open}=fixture(t), store=open(), data=order();
  const row=store.reserve(data,'local');
  store.reserve(data,'local');
  assert.equal('parcel' in receipt(row),false);
  assert.throws(()=>store.transition(row.ref,'refunded'),ShopError);
  assert.throws(()=>store.transition(row.ref,'preparing',null,parcel),ShopError);
  store.transition(row.ref,'preparing');
  for(const bad of [{},'url',{...parcel,carrier:'other'},{...parcel,carrier:'constructor'},
    ...['ABCDE','a'.repeat(36),'éééééé','A12345\t','ABC 123','ABC123\r\nBcc: extra',123456]
      .map(tracking=>({...parcel,tracking}))])
    assert.throws(()=>store.transition(row.ref,'sent',null,bad),ShopError);
  assert.deepEqual(store.transition(row.ref,'sent',null,{...parcel,ignored:'no'}).parcel,parcel);
  assert.deepEqual(store.transition(row.ref,'refunded').parcel,parcel);
  assert.throws(()=>store.transition(row.ref,'refunded'),ShopError);
  assert.equal(store.stock()[item],38);
  const messages=[];
  assert.deepEqual(await store.mail.processBatch(m=>messages.push(m)),{completed:3,failed:0});
  assert.deepEqual(messages.map(m=>m.key),['receipt','sent','refunded'].map(k=>row.ref+'-'+k));
  assert.match(messages[0].text,/2 × 6,90.*13,80[\s\S]+Livraison 4,90[\s\S]+Total 18,70/);
  assert.doesNotMatch(messages[0].text,/AA0012345/);
  assert.match(messages[1].text,/La Poste[\s\S]+AA0012345FR/);
  assert.match(messages[2].text,/Montant simulé 18,70/);
  assert.doesNotMatch(JSON.stringify(messages),/fiction@|Fictive|Fictif|Tours|37000|<b>/);
  assert.ok(!JSON.stringify(messages).includes(data.token));
  assert.deepEqual(store.mail.status(),{total:3,pending:0,completed:3});
});

test('early refund restocks once, cancellations never generate duplicate receipts',async t=>{
  const {open}=fixture(t), store=open();
  const first=store.reserve(order(),'local');
  store.transition(first.ref,'preparing');
  store.transition(first.ref,'refunded');
  assert.throws(()=>store.transition(first.ref,'refunded'),ShopError);
  const second=store.reserve(order(),'local');
  store.transition(second.ref,'cancelled');
  const third=store.reserve(order(),'stripe');
  store.releaseStale(third.created+3600000);
  assert.equal(store.cancelUnlinked(third.token),false);
  const expired={...sandbox(store),status:'expired',payment_status:'unpaid'};
  for(let i=0;i<2;++i) store.transition(expired.client_reference_id,'cancelled',expired);
  assert.equal(store.stock()[item],40);
  const keys=[];
  await store.mail.processBatch(m=>keys.push(m.key));
  assert.deepEqual(keys,[first.ref+'-receipt',first.ref+'-refunded',second.ref+'-receipt',
    second.ref+'-cancelled',third.ref+'-cancelled',expired.client_reference_id+'-cancelled']);
});

test('sandbox queues only verified payment once and refuses a simulated refund',t=>{
  const {open}=fixture(t), store=open(), session=sandbox(store), ref=session.client_reference_id;
  assert.throws(()=>store.transition(ref,'paid',{...session,amount_total:1}),ShopError);
  assert.equal(store.mail.status().total,0);
  for(let i=0;i<2;++i) store.transition(ref,'paid',session);
  store.transition(ref,'preparing');
  assert.throws(()=>store.transition(ref,'refunded'),ShopError);
  store.transition(ref,'sent');
  assert.throws(()=>store.transition(ref,'refunded'),ShopError);
  assert.deepEqual(store.mail.status(),{total:2,pending:2,completed:0});
});

test('outbox failures roll back state, stock and order creation together',t=>{
  const {open,file}=fixture(t), store=open(), db=new DatabaseSync(file);
  const row=store.reserve(order(),'local');
  db.exec("CREATE TRIGGER blocked BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'full'); END;");
  db.close();
  assert.throws(()=>store.reserve(order(),'local'),/full/);
  assert.throws(()=>store.transition(row.ref,'cancelled'),/full/);
  assert.equal(store.stock()[item],38);
  assert.equal(store.list().length,1);
  assert.equal(store.lookup(row.token).state,'simulated');
  assert.equal(store.mail.status().total,1);
});

test('two workers respect claims, per-order sequencing, retries and expired leases',async t=>{
  const {open}=fixture(t), one=open(), two=open();
  const {ref}=one.reserve(order(),'local');
  one.transition(ref,'cancelled');
  let time=Date.now()+1000;
  const options={now:()=>time};
  const seen=[];
  let concurrent;
  await one.mail.processBatch(async m=>{
    seen.push(m.key);
    concurrent=await two.mail.processBatch(m=>seen.push(m.key),options);
    throw Error('private delivery failure');
  },options);
  assert.deepEqual(concurrent,{completed:0,failed:0});
  const other=one.reserve(order(),'local');
  await two.mail.processBatch(m=>seen.push(m.key),options);
  time+=5000;
  const stale=await one.mail.processBatch(async m=>{
    seen.push(m.key);
    time+=60001;
    await two.mail.processBatch(m=>seen.push(m.key),options);
    throw Error('stale worker');
  },options);
  assert.equal(stale.completed,0);
  assert.deepEqual(seen,[ref+'-receipt',other.ref+'-receipt',ref+'-receipt',ref+'-receipt',ref+'-cancelled']);
  assert.deepEqual(two.mail.status(),{total:3,pending:0,completed:3});
});

test('private EML is deterministic on replay and never copies buyer input into headers', t=>{
  const {open,cli,directory,file}=fixture(t), store=open();
  const data=order();
  data.contact.email='first@example.test\r\nBcc: unexpected@example.test';
  assert.throws(()=>store.reserve(data,'local'),ShopError);
  const row=store.reserve(order(),'local');
  store.transition(row.ref,'preparing');
  store.transition(row.ref,'sent',null,{carrier:'mondialrelay',tracking:'D123456'});
  const dir=join(directory,'mail');
  assert.match(cli('mail','status').stdout,/"pending":2/);
  assert.equal(existsSync(dir),false);
  assert.equal(cli('mail','preview').status,0);
  const files=readdirSync(dir).sort();
  assert.deepEqual(files,[row.ref+'-receipt.eml',row.ref+'-sent.eml']);
  assert.equal(statSync(dir).mode&0o777,0o700);
  for(const name of files){
    const path=join(dir,name);
    assert.equal(statSync(path).mode&0o777,0o600);
    const raw=readFileSync(path,'utf8');
    const [headers,body]=raw.split('\r\n\r\n');
    assert.match(headers,/To: acheteur@example\.invalid/);
    assert.match(headers,/Content-Type: text\/plain/);
    assert.doesNotMatch(headers,/Bcc|fiction@|Fictif/);
    assert.ok(headers.split('\r\n').every(line=>line.length<=78));
    const text=Buffer.from(body,'base64').toString('utf8');
    assert.ok(text.includes(row.ref));
    assert.doesNotMatch(text,/fiction@|Fictif|Fictive|Tours|37000|<b>/);
    if(name.endsWith('-sent.eml'))assert.match(text,/Mondial Relay[\s\S]+D123456/);
  }
  const db=new DatabaseSync(file);
  const event=db.prepare('SELECT * FROM outbox LIMIT 1').get();
  assert.doesNotMatch(JSON.stringify(event),/fiction@|Fictive|Fictif|Tours|37000|D123456/);
  db.exec('UPDATE outbox SET completed=NULL,due=0');
  assert.equal(cli('mail','preview').status,0);
  assert.deepEqual(readdirSync(dir).sort(),files);
  const target=join(dir,files[0]);
  writeFileSync(target,'existing');
  db.exec('UPDATE outbox SET completed=NULL,due=0');
  db.close();
  assert.equal(cli('mail','preview').status,1);
  assert.equal(readFileSync(target,'utf8'),'existing');
  assert.equal(store.mail.status().pending,2);
});

test('online SQLite snapshot includes committed WAL data, orders, stock and pending mail',async t=>{
  const {home,file,open,cli}=fixture(t);
  const old=new DatabaseSync(file);
  old.exec('PRAGMA journal_mode=WAL');
  old.close();
  const store=open();
  const row=store.reserve(order(),'local');
  await store.mail.processBatch(()=>{});
  store.transition(row.ref,'preparing');
  store.transition(row.ref,'sent',null,parcel);
  assert.ok(statSync(file+'-wal').size>0);
  const copy=join(home,'backup'), restored=join(home,'restored');
  assert.equal(cli('database','backup',copy).status,0);
  assert.deepEqual(readdirSync(copy).sort(),['shop.sqlite','shop.sqlite.sha256']);
  assert.equal(statSync(copy).mode&0o777,0o700);
  for(const name of readdirSync(copy)) assert.equal(statSync(join(copy,name)).mode&0o777,0o600);
  store.transition(row.ref,'refunded');
  store.restock(item,3);
  assert.equal(cli('database','restore',copy,restored).status,0);
  const path=join(restored,'shop.sqlite');
  assert.equal(statSync(path).mode&0o777,0o600);
  const recovered=open(path);
  assert.equal(recovered.stock()[item],38);
  assert.equal(store.stock()[item],41);
  assert.deepEqual(recovered.address(row.ref),store.address(row.ref));
  assert.equal(recovered.lookup(row.token).state,'sent');
  assert.deepEqual(recovered.list()[0].parcel,parcel);
  assert.deepEqual(recovered.mail.status(),{total:2,pending:1,completed:1});
  assert.equal(store.lookup(row.token).state,'refunded');
  const sent=[];
  await recovered.mail.processBatch(m=>sent.push(m.key));
  assert.deepEqual(sent,[row.ref+'-sent']);
});

test('restore rejects altered copies, existing directories and unrelated SQLite files',t=>{
  const {home,directory,file,open,cli}=fixture(t);
  const copy=join(home,'copy'), restored=join(home,'restored');
  assert.equal(cli('database','backup',copy).status,1);
  assert.equal(existsSync(file),false);
  assert.equal(existsSync(copy),false);
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE other(id INTEGER)');
  db.close();
  assert.equal(cli('database','backup',copy).status,1);
  assert.equal(existsSync(copy),false);
  rmSync(file);
  const store=open();
  const {ref}=store.reserve(order(),'local');
  assert.equal(cli('database','backup',copy).status,0);
  assert.equal(cli('database','backup',copy).status,1);
  assert.equal(cli('database','restore',copy,directory).status,1);
  assert.equal(store.list()[0].reference,ref);
  appendFileSync(join(copy,'shop.sqlite'),'x');
  assert.equal(cli('database','restore',copy,restored).status,1);
  assert.equal(existsSync(restored),false);
  const broken=Buffer.from('invalid snapshot');
  writeFileSync(join(copy,'shop.sqlite'),broken);
  writeFileSync(join(copy,'shop.sqlite.sha256'),createHash('sha256').update(broken).digest('hex'));
  assert.equal(cli('database','restore',copy,restored).status,1);
  assert.equal(existsSync(restored),false);
  rmSync(join(copy,'shop.sqlite'));
  symlinkSync(file,join(copy,'shop.sqlite'));
  assert.equal(cli('database','restore',copy,restored).status,1);
  assert.equal(existsSync(restored),false);
});

test('legacy orders survive backup, restore and the first schema update without backfill',t=>{
  const {home,file,open,cli}=fixture(t);
  const legacy=new DatabaseSync(file);
  const {token,contact}=order();
  const reference = 'NY-0123456789AB';
  legacy.exec('CREATE TABLE inventory (id TEXT PRIMARY KEY, stock INTEGER NOT NULL CHECK(stock>=0)) STRICT; '+
    'CREATE TABLE orders (token TEXT PRIMARY KEY,ref TEXT UNIQUE NOT NULL,created INTEGER NOT NULL,'+
    'provider TEXT NOT NULL,items TEXT NOT NULL,totals TEXT NOT NULL,destination TEXT NOT NULL,'+
    'state TEXT NOT NULL,session TEXT UNIQUE) STRICT;');
  legacy.prepare('INSERT INTO inventory VALUES(?,11)').run(item);
  legacy.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,NULL)').run(token,reference,Date.now(),
    'local','[]','{}',JSON.stringify(contact),'preparing');
  legacy.close();
  const copy=join(home,'archive'), target=join(home,'working');
  assert.equal(cli('database','backup',copy).status,0);
  assert.equal(cli('database','restore',copy,target).status,0);
  const recovered=open(join(target,'shop.sqlite'));
  assert.equal(recovered.stock()[item],11);
  assert.equal(recovered.mail.status().total,0);
  assert.deepEqual(recovered.transition(reference,'sent',null,parcel).parcel,parcel);
  assert.equal(recovered.mail.status().total,1);
  const original=new DatabaseSync(file,{readOnly:true});
  assert.equal(original.prepare('PRAGMA table_info(orders)').all().length,9);
  original.close();
});

test('mail previews refuse a shared folder or redirected output without taking a job',t=>{
  const {home,open,cli,directory}=fixture(t), store=open();
  store.reserve(order(),'local');
  const folder=join(directory,'mail');
  const redirected=join(home,'elsewhere');
  mkdirSync(redirected,{mode:0o700});
  symlinkSync(redirected,folder);
  assert.equal(cli('mail','preview').status,1);
  assert.deepEqual(readdirSync(redirected),[]);
  rmSync(folder);
  mkdirSync(folder);
  chmodSync(folder,0o755);
  assert.equal(cli('mail','preview').status,1);
  assert.equal(store.mail.status().pending,1);
  chmodSync(folder,0o700);
  assert.equal(cli('mail','preview').status,0);
  assert.equal(store.mail.status().pending,0);
});
