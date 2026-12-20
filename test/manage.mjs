import { chromium, webkit } from 'playwright';
import axe from 'axe-core';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { app } from '../server/http.mjs';
import { openStore } from '../server/store.mjs';
import { products, quote } from '../assets/js/catalog.mjs';

console.log('Naya management controller',process.pid);
async function test(browser,width) {
  const store = openStore(':memory:');
  const key = randomBytes(32).toString('hex');
  const server = app(store,null,key);
  const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const problems = [];
  try {
    const id = products[0].id;
    const contact = {name:'Camille Test',email:'camille@example.com',street:'1 rue Exemple',postcode:'75001',city:'Paris'};
    const tokens = new Map();
    for (const quantity of [1,2]) {
      const lines = [{id,quantity}];
      const token = randomUUID();
      const row = store.reserve({token,lines,contact,expectedTotal:quote(lines).total},'local');
      tokens.set(row.ref,token);
    }
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('pageerror',e=>problems.push(e.message));
    await page.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin) return route.continue();
      problems.push('Unexpected request');
      return route.abort();
    });
    const check = async () => {
      assert.equal(await page.evaluate(()=>[document.documentElement,document.querySelector('dialog[open]')]
        .some(e=>e && e.scrollWidth > e.clientWidth+1)),false);
      if(!await page.evaluate(()=>!!window.axe)) await page.evaluate(axe.source);
      const issues=await page.evaluate(async()=> (await window.axe.run(document)).violations
        .map(v=>({id:v.id,items:v.nodes.map(n=>[n.target,n.failureSummary])})));
      problems.push(...issues);
    };
    const locked = await fetch(origin+'/api/manage',{method:'POST',
      headers:{origin,'Content-Type':'application/json'},body:'{"op":"overview"}'});
    assert.equal(locked.status,403);
    await page.goto(origin+'/gestion');
    await page.waitForSelector('#lock:disabled');
    assert.equal(await page.isVisible('#board'),false);
    await page.goto('about:blank');
    await page.goto(origin+'/gestion#'+key);
    await page.waitForSelector('.ticket');
    assert.equal(page.url()===origin+'/gestion',true);
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    assert.equal(await page.locator('.ticket').count(),2);
    assert.equal((await page.innerText('body')).includes(contact.email),false);
    await check();
    if (process.env.SCREEN_DIR && width>800)
      await page.screenshot({path:join(process.env.SCREEN_DIR,'manage.png')});
    await page.click('.stock');
    store.restock(id,1);
    await page.fill('#available','11');
    await page.click('#inventory button');
    await page.waitForSelector('#error:not(:empty)');
    assert.equal(store.stock()[id],38);
    await page.click('#close');
    await page.click('#reload');
    await page.waitForSelector('.stock b:text("38")');
    await page.click('.stock');
    await page.fill('#available','11');
    await page.click('#inventory button');
    await page.waitForSelector('.stock b:text("11")');
    assert.equal(store.stock()[id],11);
    await page.route(origin+'/api/manage',route=>route.abort(),{times:1});
    await page.selectOption('#filter','ready');
    await page.waitForSelector('#summary button');
    assert.match(await page.innerText('#summary'),/Liste indisponible/);
    await page.press('#summary button','Enter');
    await page.waitForSelector('#summary:focus');
    assert.equal(await page.locator('.ticket').count(),2);
    await page.click('.ticket');
    assert.ok((await page.innerText('address')).includes(contact.email));
    await check();
    const ref = await page.innerText('#modal-title');
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    await page.click('#print-order');
    assert.equal(await page.evaluate(() => window.printed), true);
    await page.emulateMedia({media:'print'});
    assert.equal(await page.isVisible('main'),false);
    assert.equal(await page.isVisible('#print-order'),false);
    assert.equal(await page.isVisible('.totals'),true);
    assert.equal(await page.isVisible('address'),true);
    if (process.env.SCREEN_DIR && width>800 && page.context().browser().browserType().name()==='chromium')
      await page.pdf({path:join(process.env.SCREEN_DIR,'seller.pdf'),format:'A4'});
    await page.emulateMedia({media:'screen'});
    const boxes = store.list().find(o=>o.reference===ref).lines[0].quantity;
    await page.click('#cancel');
    assert.equal(store.stock()[id],11);
    await page.click('#cancel');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('#board:not([aria-busy])');
    assert.equal(store.stock()[id],11+boxes);
    assert.equal(await page.locator('.ticket').count(),1);
    await page.click('.ticket');
    await page.click('#advance');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('#board:not([aria-busy])');
    assert.equal(await page.locator('.ticket').count(),0);
    await page.selectOption('#filter','preparing');
    await page.click('.ticket');
    assert.equal(await page.isVisible('#cancel'),false);
    const dispatched = await page.innerText('#modal-title');
    await page.selectOption('#carrier','laposte');
    await page.fill('#tracking','123');
    await page.click('#advance');
    assert.equal(await page.locator('#tracking').evaluate(input=>input.validity.valid),false);
    assert.equal(store.list().find(o=>o.reference===dispatched).state,'preparing');
    const tracking = 'FR'+'12345678901'.repeat(3);
    await page.fill('#tracking',tracking);
    await check();
    await page.click('#advance');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('#board:not([aria-busy])');
    assert.equal(await page.locator('.ticket').count(),0);
    assert.deepEqual(store.list().map(o=>o.state).sort(),['cancelled','sent']);
    await page.selectOption('#filter','sent');
    await page.click('.ticket');
    assert.ok((await page.innerText('.parcel')).includes(tracking));
    await check();
    await page.click('#refund');
    assert.match(await page.innerText('#refund'),/sans remise/);
    await page.click('#refund');
    await page.waitForSelector('dialog',{state:'hidden'});
    await page.waitForSelector('#board:not([aria-busy])');
    assert.equal(await page.locator('.ticket').count(),0);
    assert.equal(store.stock()[id],11+boxes);
    await page.selectOption('#filter','refunded');
    await page.click('.ticket');
    assert.equal(await page.isVisible('#refund'),false);
    await page.click('#close');
    await page.click('#lock');
    assert.equal(await page.isVisible('#board'),false);
    assert.equal(await page.locator('address,.ticket').count(),0);
    await page.evaluate(token=>localStorage.setItem('naya-test-v1',JSON.stringify({cart:[],orders:[token]})),tokens.get(dispatched));
    await page.goto(origin+'/');
    await page.click('[data-history]');
    await page.click('.history');
    await page.waitForSelector('.parcel');
    assert.equal(await page.innerText('.parcel'),'Suivi · La Poste · '+tracking);
    assert.match(await page.innerText('.status'),/Remboursement simulé/);
    await check();
    assert.deepEqual(problems,[]);
    console.log(browser.browserType().name(),width,'manager permissions, inventory, tracking, refund and cancellation passed');
  } finally {
    await page.close();
    await new Promise(resolve=>server.close(resolve));
    store.close();
  }
}
for(const [engine,width] of [[chromium,1280],[webkit,360]]) {
  const browser = await engine.launch({headless:true});
  try { await test(browser,width); } finally { await browser.close(); }
}
