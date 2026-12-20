import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chromium, webkit } from 'playwright';
import { app } from '../server/http.mjs';
import { openStore } from '../server/store.mjs';
import { maximum, products, quote } from '../assets/js/catalog.mjs';

const id = products[0].id;
const add = '[data-add="' + id + '"]';
const plus = '#panel [data-step="1"]', minus = '#panel [data-step="-1"]';
const lines = quantity => [{ id, quantity }];
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('naya-test-v1')));

async function review(page) {
  await page.click('#next');
  await page.click('#sample');
  await page.click('#shipping .button');
  await page.waitForSelector('#place');
}

async function stockChanged({ page, store }) {
  await page.click(add);
  await page.click(plus);
  await review(page);

  // Other buyers leave just one box after this shopper reviewed two.
  while (store.stock()[id] > 1) {
    const items = lines(Math.min(maximum, store.stock()[id] - 1));
    store.reserve({
      token:randomUUID(), lines:items, expectedTotal:quote(items).total,
      contact:{name:'Alice Test',street:'1 rue Exemple',email:'alice@example.com',city:'Paris',postcode:'75001'},
    }, 'local');
  }
  const before = store.list().length;
  await page.click('#place');
  await page.waitForSelector('#next:disabled');
  assert.match(await page.innerText('#error'), /Stock insuffisant/);
  assert.equal(await page.isDisabled(plus), true);
  assert.deepEqual(await saved(page), {cart:lines(2), orders:[], attempt:null});
  assert.equal(store.list().length, before);
  await page.click(minus);
  assert.equal(await page.innerText('#count'), '1');
  await review(page);
  await page.click('#place');
  await page.waitForSelector('.status');
  assert.equal(store.stock()[id], 0);
  assert.equal(store.list().length, before + 1);
  assert.equal(store.list()[0].total, quote(lines(1)).total);
  await page.waitForSelector(add + ':disabled');
}

async function lostResponse({ page, store, origin, calls }) {
  await page.click(add);
  await review(page);
  const initial = store.stock()[id];
  // Let the real server commit the order. Only the response is lost.
  let checkoutStatus;
  await page.route(origin + '/api/checkout', async route => {
    const response = await route.fetch({maxRedirects:0});
    checkoutStatus = response.status();
    await route.abort();
  }, {times:1});
  await page.click('#place');
  await page.waitForSelector('#retry');
  assert.equal(checkoutStatus, 200);
  const {attempt} = await saved(page);
  assert.ok(attempt);
  assert.deepEqual(await saved(page), {cart:lines(1), orders:[attempt], attempt});
  const first = store.lookup(attempt);
  assert.equal(first.state, 'simulated');
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /Paris|Camille|example.com/);

  // A new document must recover from the local reference alone.
  await page.goto('about:blank');
  await page.route(origin + '/api/status', route =>
    route.fulfill({status:503, json:{error:'Service temporairement indisponible.'}}), {times:1});
  await page.goto(origin + '/#suivi');
  await page.waitForSelector('#retry');
  assert.equal(page.url(), origin + '/');
  assert.equal((await saved(page)).attempt, attempt);
  await page.click('#retry');
  await page.waitForSelector('.status');
  assert.ok((await page.innerText('#panel')).includes(first.ref));
  assert.deepEqual(await saved(page), {cart:[], orders:[attempt], attempt:null});
  assert.equal(await page.innerText('#count'), '0');
  assert.deepEqual(calls, ['checkout','status','status']);
  assert.equal(store.list().length, 1);
  assert.equal(store.stock()[id], initial - 1);
}

async function offlineCheckout({ page, store, origin, calls }) {
  await page.click(add);
  await page.route(origin + '/api/store', route => route.abort(), {times:1});
  await page.click('#next');
  await page.waitForSelector('#error:not(:empty)');
  assert.equal(await page.isVisible('#shipping'), false);
  assert.deepEqual((await saved(page)).cart, lines(1));

  await review(page);
  // This time the request never reaches the server.
  await page.route(origin + '/api/checkout', route => route.abort(), {times:1});
  await page.click('#place');
  await page.click('#retry');
  await page.waitForSelector('#next:enabled');
  assert.equal(store.list().length, 0);
  assert.deepEqual(calls, ['checkout','status']);
  assert.deepEqual(await saved(page), {cart:lines(1), orders:[], attempt:null});
  await review(page);
  await page.click('#place');
  await page.waitForSelector('.status');
  assert.equal(store.list().length, 1);
  assert.deepEqual(calls, ['checkout','status','checkout']);
}

async function sharedCart({ page, store, origin }) {
  await page.click(add);
  await review(page);
  const other = await page.context().newPage();
  try {
    other.setDefaultTimeout(5000);
    await other.goto(origin);
    await other.click('.bag[data-cart]');
    await review(other);
    // Both tabs show the same review. Only one can reserve these items.
    await Promise.all([page, other].map(tab => tab.evaluate(() => document.querySelector('#place').click())));
    await Promise.all([page, other].map(tab => tab.waitForSelector('.status, #panel .empty')));
    assert.equal(store.list().length, 1);
    assert.equal(store.stock()[id], 39);
    const state = await saved(page);
    assert.equal(state.orders.length, 1);
    assert.equal(store.lookup(state.orders[0]).ref, store.list()[0].reference);
    assert.deepEqual(state.cart, []);
    assert.equal(state.attempt, null);
    assert.equal(await other.innerText('#count'), '0');
    assert.equal(await page.innerText('#count'), '0');
  } finally { await other.close(); }
}

async function stalledRefresh({ page, store, origin }) {
  await page.click(add);
  await review(page);
  store.adjust(id, 0, store.stock()[id]);
  await page.route(origin + '/api/store', () => {}, {times:1});
  await page.click('#place');
  await page.waitForSelector('#error:not(:empty)', {timeout:6000});
  assert.match(await page.innerText('#error'), /Stock insuffisant/);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#drawer', {state:'hidden'});
  assert.deepEqual(await saved(page), {cart:lines(1), orders:[], attempt:null});
  assert.equal(store.list().length, 0);
}

async function unavailableStorage({ page, origin, calls }) {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage denied', 'SecurityError'); },
    });
  });
  await page.goto('about:blank');
  await page.goto(origin + '/#suivi');
  await page.waitForSelector('#drawer[open]');
  assert.equal(page.url(), origin + '/');
  assert.match(await page.innerText('#panel'), /Aucune commande/);
  await page.keyboard.press('Escape');
  await page.click(add);
  assert.equal(await page.innerText('#count'), '1');
  await review(page);
  await page.click('#place');
  await page.waitForSelector('#error:not(:empty)');
  assert.match(await page.innerText('#error'), /stockage local/);
  assert.deepEqual(calls, []);
}

async function invalidAttempt({ page, calls }) {
  const prior = randomUUID();
  await page.evaluate(record => localStorage.setItem('naya-test-v1', JSON.stringify(record)),
    {cart:lines(1), orders:[prior], attempt:'bad'});
  await page.reload();
  await page.click(add);
  await page.waitForSelector('#next');
  assert.deepEqual(await saved(page), {cart:lines(2), orders:[prior], attempt:null});
  assert.deepEqual(calls, []);
}

async function keyboardLimit({ page, calls }) {
  await page.focus(add);
  await page.keyboard.press('Enter');
  await page.focus(plus);
  for (let n = 1; n < maximum; n++) await page.keyboard.press('Enter');
  assert.equal(await page.innerText('#count'), String(maximum));
  assert.equal(await page.isDisabled(plus), true);
  assert.equal(await page.isVisible(minus + ':focus'), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#drawer', {state:'hidden'});
  assert.equal(await page.isVisible(add + ':focus'), true);
  await page.keyboard.press('Enter');
  await page.waitForSelector('#error:not(:empty)');
  assert.deepEqual((await saved(page)).cart, lines(maximum));
  assert.deepEqual(calls, []);
}

async function run(browser, scenario) {
  const store = openStore(':memory:');
  const server = app(store);
  const calls = [], problems = [];
  let page;
  try {
    const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce', serviceWorkers:'block'});
    page = await context.newPage();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.setDefaultTimeout(4500);
    page.on('pageerror', e => problems.push(e.message));
    page.on('request', request => {
      if (request.method() === 'POST') calls.push(new URL(request.url()).pathname.split('/').at(-1));
    });
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      problems.push('External request');
      return route.abort();
    });
    await Promise.all([page.waitForResponse(origin + '/api/store'), page.goto(origin)]);
    await scenario({ page, store, origin, calls });
    assert.deepEqual(problems, []);
    console.log(browser.browserType().name(), scenario.name, 'passed');
  } finally {
    try { await page?.context().close(); } finally {
      await new Promise(resolve => server.close(resolve));
      store.close();
    }
  }
}

console.log('Naya recovery controller', process.pid);
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch({headless:true});
  try {
    for (const scenario of [sharedCart, stalledRefresh, stockChanged, lostResponse, offlineCheckout, unavailableStorage, invalidAttempt, keyboardLimit]) await run(browser, scenario);
  } finally {
    await browser.close();
  }
}
