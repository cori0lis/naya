import {chromium,webkit} from 'playwright';
import axe from 'axe-core';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {app} from '../server/http.mjs';
import {preview} from '../server/preview.mjs';
import {openStore} from '../server/store.mjs';
import {products,quote} from '../assets/js/catalog.mjs';

console.log('Naya independent checkout controller',process.pid);
const storage = 'naya-test-v1';
async function run(browser,width) {
  const page = await browser.newPage({viewport:{width,height:860},reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  const store = openStore(':memory:');
  const key = randomBytes(32).toString('hex');
  const server = app(store,null,key);
  const requests = [], errors = [];
  try {
    const [a,b] = products;
    const lines = [{id:a.id,quantity:1}];
    const contact = {name:'Camille Test',email:'camille@example.com',street:'1 rue Exemple',postcode:'75001',city:'Paris'};
    const rows = Array.from({length:27},()=>store.reserve({
      token:randomUUID(),lines,contact,expectedTotal:quote(lines).total
    },'local'));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        errors.push('Unexpected request');
        return route.abort();
      }
      requests.push(url.pathname);
      return route.continue();
    });
    const check = async name => {
      if (!await page.evaluate(()=>!!window.axe)) await page.evaluate(axe.source);
      const issues = await page.evaluate(async ()=>(await window.axe.run(document)).violations
        .map(v=>[v.id,v.nodes.map(n=>n.target)]));
      assert.deepEqual(issues,[]);
      assert.equal(await page.evaluate(()=>[document.documentElement,document.querySelector('dialog[open]')]
        .some(e=>e && e.scrollWidth > e.clientWidth+1)),false);
      if (process.env.SCREEN_DIR) await page.screenshot({path:join(process.env.SCREEN_DIR,name+'-'+width+'.png')});
    };
    await page.goto(origin+'/gestion#'+key);
    await page.waitForSelector('#next:not([disabled])');
    const first = await page.locator('.ticket b').allTextContents();
    assert.equal(first.length,25);
    await page.click('#next');
    await page.waitForSelector('#summary:text("Page 2")');
    const second = await page.locator('.ticket b').allTextContents();
    assert.equal(second.length,2);
    assert.equal(new Set([...first,...second]).size,27);
    await check('page2');
    await page.click('#prev');
    await page.waitForSelector('#summary:text("Page 1")');
    await page.fill('#reference',rows[0].ref.slice(3).toLowerCase());
    await page.press('#reference','Enter');
    await page.waitForSelector('#summary:text("'+rows[0].ref+'")');
    assert.equal(await page.locator('.ticket').count(),1);
    await check('lookup');
    await page.click('#reset');
    await page.waitForSelector('#summary:text("Page 1")');
    const cart = [{id:a.id,quantity:2},{id:b.id,quantity:1}];
    const saved = {cart,orders:rows.slice(0,20).map(r=>r.token),attempt:null};
    const read = () => page.evaluate(k=>JSON.parse(localStorage.getItem(k)),storage);
    const write = data => page.evaluate(([k,o])=>localStorage.setItem(k,JSON.stringify(o)),[storage,data]);
    await write(saved);
    await page.goto(origin+'/');
    await page.click('[data-history]');
    await page.waitForSelector('button.history:text("'+rows[0].ref+'")');
    assert.equal(await page.locator('.history').count(),20);
    assert.equal(requests.filter(p=>p==='/api/history').length,1);
    assert.ok(!requests.includes('/api/status'));
    const repeat = async () => {
      await page.locator('.history').first().click();
      await page.click('#repeat');
      await page.waitForSelector('#confirm-repeat');
    };
    await repeat();
    await check('reorder');
    assert.deepEqual(await read(),saved);
    store.adjust(a.id,2,13);
    await page.click('#confirm-repeat');
    await page.waitForSelector('#error:text("stock a changé")');
    assert.deepEqual(await read(),saved);
    store.adjust(a.id,13,2);
    const changed = {...saved,cart:[cart[1]]};
    await write(changed);
    await page.click('#confirm-repeat');
    await page.waitForSelector('#error:text("autre onglet")');
    assert.deepEqual(await read(),changed);
    await page.click('#panel [data-history]');
    await repeat();
    await page.click('#confirm-repeat');
    await page.waitForSelector('#next');
    assert.deepEqual((await read()).cart,[cart[1],...lines]);
    assert.equal(store.stock()[a.id],13);
    assert.ok(!requests.includes('/api/checkout'));
    assert.deepEqual(errors,[]);
    console.log(browser.browserType().name(),width,'seller search, navigation, buyer history, reorder conflicts and axe passed');
  } finally {
    await page.close();
    await new Promise(resolve=>server.close(resolve));
    store.close();
  }
}
async function phone(browser) {
  const {url,stop} = await preview('127.0.0.1');
  const page = await browser.newPage({viewport:{width:360,height:740},hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors = [], submissions = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    if (new URL(req.url()).pathname === '/api/checkout') submissions.push(req.postDataJSON());
  });
  try {
    await page.goto(url);
    assert.equal(page.url(),new URL(url).origin+'/');
    await page.locator('[data-add]').first().tap();
    for (let i=0; i<2; ++i) {
      await page.tap('#next');
      await page.waitForSelector('#address:text("Camille Test")');
      assert.equal(await page.locator('#edit,#shipping').count(),0);
      await page.tap('#place');
      await page.waitForSelector('#repeat');
      if (!i) {
        await page.tap('#repeat');
        await page.tap('#confirm-repeat');
      }
    }
    assert.equal(submissions.length,2);
    assert.ok(submissions.every(body=>!('contact' in body)));
    assert.notEqual(submissions[0].token,submissions[1].token);
    await page.reload();
    await page.tap('[data-history]');
    await page.waitForSelector('button.history');
    assert.equal(await page.locator('.history').count(),2);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    await page.evaluate(axe.source);
    assert.deepEqual(await page.evaluate(async ()=>(await window.axe.run(document)).violations.map(v=>v.id)),[]);
    if (process.env.SCREEN_DIR) await page.screenshot({path:join(process.env.SCREEN_DIR,'phone-'+browser.browserType().name()+'.png')});
    assert.deepEqual(errors,[]);
    console.log(browser.browserType().name(),'disposable phone preview, two test purchases, history and axe passed');
  } finally { stop(); await page.close(); }
}
for (const [engine,width] of [[chromium,1280],[webkit,360]]) {
  const browser = await engine.launch({headless:true});
  try { await run(browser,width); await phone(browser); } finally { await browser.close(); }
}
