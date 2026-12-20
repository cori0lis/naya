// Run with node test/list-benchmark.mjs. No files, network or personal data.
import {openStore} from '../server/store.mjs';
import {randomUUID} from 'node:crypto';
import {products,quote} from '../assets/js/catalog.mjs';
import assert from 'node:assert/strict';

const store = openStore(':memory:');
const lines = [{id:products[0].id,quantity:1}];
const contact = {name:'Camille Test',email:'camille@example.com',street:'1 rue Exemple',postcode:'75001',city:'Paris'};
const input = {lines,contact,expectedTotal:quote(lines).total};
const runs = 21;
const clock = () => performance.now();
try {
  store.adjust(lines[0].id,10000,40);
  for (let i=0;i<10000;i++) store.reserve({...input,token:randomUUID()},'local');
  const complete = () => JSON.stringify({orders:store.list(),stock:store.stock()});
  const first = () => JSON.stringify({...store.page(),stock:store.stock()});
  const rows = store.list();
  assert.equal(rows.length,10000);
  const expected = rows.sort((a,b)=>b.created-a.created || (a.reference < b.reference ? 1 : -1))
    .slice(0,25).map(({reference,state,created,total})=>({reference,created,state,total}));
  assert.deepEqual(JSON.parse(first()).orders,expected);
  const cases = [complete,first].map(run=>({run,times:[],bytes:Buffer.byteLength(run())}));
  for (let i=0;i<runs+4;i++) {
    for (const item of cases.reverse()) {
      const start = clock();
      const data = item.run();
      const elapsed = clock()-start;
      assert.equal(Buffer.byteLength(data),item.bytes);
      if (i>=4) item.times.push(elapsed);
    }
  }
  for (const {run,times,bytes} of cases) {
    const median = times.sort((a,b)=>a-b)[Math.floor(runs/2)];
    console.log(run.name,bytes,'bytes',median.toFixed(3),'ms median');
  }
  console.log('10,000 synthetic orders · in-memory SQLite and JSON · 4 warmups and 21 timed runs per case');
} finally { store.close(); }
