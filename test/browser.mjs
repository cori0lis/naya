import { chromium, webkit } from 'playwright';
import axe from 'axe-core';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { app } from '../server/http.mjs';
import { openStore } from '../server/store.mjs';
import { products } from '../assets/js/catalog.mjs';

console.log('Naya browser controller',process.pid);
const store = openStore(':memory:');
const server = app(store);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const failures = [];
async function flow(br, width) {
  const page = await br.newPage({viewport:{width,height:width>1000 ? 980 : 844},reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const el = selector=>page.locator(selector);
  const click = selector=>el(selector).click();
  const text = selector=>el(selector).innerText();
  const check = async step=>{
    const overflow = await page.evaluate(()=>[document.documentElement,document.querySelector('dialog[open]')]
      .some(e=>e && e.scrollWidth > e.clientWidth+1));
    assert.equal(overflow,false,step+' overflow '+width);
    if(width===390) {
      if(!await page.evaluate(()=>!!window.axe)) await page.evaluate(axe.source);
      const issues=await page.evaluate(async()=> (await window.axe.run(document)).violations
        .map(v=>({id:v.id,items:v.nodes.map(n=>[n.target,n.failureSummary])})));
      if(issues.length) failures.push({step,issues});
    }
  };
  const capture=async step=>{
    if(process.env.SCREEN_DIR && width!==320)
      await page.screenshot({path:join(process.env.SCREEN_DIR,step+'-'+width+'.png')});
  };
  const problems=[];
  page.on('pageerror',e=>problems.push(e.message));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin) return route.continue();
    problems.push('External request');
    return route.abort();
  });
  const start = store.list().length;
  try {
    console.log('Testing',br.browserType().name(),width);
    await page.goto(origin);
    await page.evaluate(()=>document.fonts.ready);
    await check('home');
    await capture('home');
    if(width<800) {
      await click('#menu');
      assert.ok(await el('nav').isVisible());
      await page.keyboard.press('Escape');
      assert.ok(await el('nav').isHidden());
      assert.equal(await page.evaluate(()=>document.activeElement.id),'menu');
    }
    assert.equal(await el('article').count(),4);
    for(const animal of ['Chat','Chien','']) {
      await click('[data-filter="'+animal+'"]');
      const recipeCount = animal ? 2 : 4;
      assert.equal(await el('article:visible').count(),recipeCount);
      assert.equal(await text('#results'),recipeCount+' recettes');
    }
    await click('[data-add="filet-de-poulet"]');
    assert.match(await text('.totals b'),/11,80/);
    await click('#drawer [data-step="1"]');
    assert.equal(await text('#count'),'2');
    await click('#drawer [data-step="-1"]');
    assert.equal(await text('#count'),'1');
    await page.keyboard.press('Escape');
    await el('#drawer').waitFor({state:'hidden'});
    await page.reload();
    assert.equal(await text('#count'),'1');
    await click('header [data-cart]');
    await click('[data-remove]');
    assert.match(await text('#panel'),/vide/);
    await click('.panel-top button');
    for (const product of products) {
      await page.goto(origin+'/produit/'+product.id);
      assert.equal(await text('h1'),product.name);
      assert.equal(await el('article').count(),3);
      if(product.label) {
        await click('.about details:has(dl) summary');
        assert.equal(await el('dl dd').count(),5);
      }
    }
    await check('product');
    await capture('product');
    await click('.order [data-step="1"]');
    await click('.order [data-add]');
    assert.equal(await text('#count'),'2');
    await page.keyboard.press('Escape');
    await click('[data-add="foie-de-poulet"]');
    await check('cart');
    await capture('cart');
    assert.match(await text('.totals b'),/23,80/);
    await click('#next');
    await click('#sample');
    await check('shipping');
    await el('[name=postcode]').fill('97111');
    await click('#shipping .button');
    assert.ok(await el('#shipping').isVisible());
    await click('#sample');
    await click('#shipping .button');
    await click('#edit');
    assert.equal(await el('[name=city]').inputValue(),'Paris');
    await click('#shipping .button');
    await check('review');
    await capture('review');
    await click('#place');
    await el('.status').waitFor();
    assert.match(await text('.status'),/simulé/);
    assert.equal(store.list().length,start+1);
    assert.equal(await text('#count'),'0');
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/Paris|Camille|example.com/);
    await check('confirmation');
    const order=store.list()[0];
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    await page.click('#print-order');
    assert.equal(await page.evaluate(() => window.printed), true);
    await page.emulateMedia({media:'print'});
    assert.equal(await page.isVisible('main'),false);
    assert.equal(await page.isVisible('#print-order'),false);
    assert.equal(await page.isVisible('.totals'),true);
    assert.equal(await page.isVisible('address'),false);
    if (process.env.SCREEN_DIR && width>800 && page.context().browser().browserType().name()==='chromium')
      await page.pdf({path:join(process.env.SCREEN_DIR,'customer.pdf'),format:'A4'});
    await page.emulateMedia({media:'screen'});
    store.transition(order.reference,'preparing');
    await page.reload();
    await click('footer [data-history]');
    await click('button.history');
    await el('.status').waitFor();
    assert.match(await text('.status'),/préparation/);
    store.transition(order.reference,'sent');
    await click('#retry');
    await el('.status').waitFor();
    assert.match(await text('.status'),/Expédiée/);
    assert.equal(store.list().length,start+1);
    await page.keyboard.press('Escape');
    await click('details:has(#forget) summary');
    await click('#forget');
    await click('footer [data-history]');
    assert.match(await text('#panel'),/Aucune commande/);
    assert.deepEqual(problems,[]);
    console.log('Passed checkout, history and layout',width);
  } catch(e) {
    await capture('error');
    console.log('Last page errors',problems,'panel',await text('#drawer').catch(()=>'?'));
    throw e;
  } finally { await page.close(); }
}

try {
  for(const [engine,widths] of [[chromium,[390,1440,320]],[webkit,[390,1280]]]) {
    const br = await engine.launch();
    try { for(const width of widths) await flow(br,width); }
    finally { await br.close(); }
  }
  if(failures.length) console.log(JSON.stringify(failures,null,2));
  assert.equal(failures.length,0,'axe violations');
  console.log('Chromium and WebKit accessibility checks passed');
} finally { server.close(); store.close(); }
