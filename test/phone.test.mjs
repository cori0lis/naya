import {test} from 'node:test';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {preview} from '../server/preview.mjs';
import {products,quote,sampleContact} from '../assets/js/catalog.mjs';

test('phone preview limits the interface and lifetime',async () => {
  for (const address of [undefined,'0.0.0.0','::','127.0.0.2','203.0.113.1'])
    await assert.rejects(preview(address),/privée/);
  await assert.rejects(preview('127.0.0.1',1800001),/Durée/);
  const {server} = await preview('127.0.0.1',25);
  await once(server,'close');
  assert.equal(server.listening,false);
});

test('one-use phone link permits only simulated purchases with the fixed address',async t => {
  const {url,stop} = await preview('127.0.0.1');
  t.after(stop);
  const {origin} = new URL(url);
  const read = (path,cookie='') => fetch(origin+path,{headers:{cookie}});
  assert.equal((await read('/')).status,403);
  const access = await fetch(url,{redirect:'manual'});
  assert.equal(access.status,303);
  const header = access.headers.get('set-cookie');
  assert.match(header,/HttpOnly; SameSite=Lax/);
  const cookie = header.split(';')[0];
  assert.equal((await fetch(url)).status,403);
  assert.equal((await read('/api/store')).status,403);
  assert.equal((await read('/gestion',cookie)).status,404);
  const post = (path,body) => fetch(origin+'/api/'+path,{
    method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal((await post('manage',{op:'overview'})).status,404);
  assert.equal((await post('stripe',{})).status,404);
  const data = await (await read('/api/store',cookie)).json();
  assert.equal(data.stripe,false);
  const lines = [{id:products[0].id, quantity:1}];
  const body = {lines,token:data.previewToken,expectedTotal:quote(lines).total};
  assert.equal((await post('checkout',{...body,contact:sampleContact})).status,400);
  const receipt = await (await post('checkout',body)).json();
  assert.equal(receipt.state,'simulated');
  assert.equal((await (await post('checkout',body)).json()).reference,receipt.reference);
  const after = await (await read('/api/store',cookie)).json();
  assert.equal(after.stock[lines[0].id],data.stock[lines[0].id]-1);
  assert.notEqual(after.previewToken,data.previewToken);
});
