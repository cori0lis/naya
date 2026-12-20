import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { themeFiles, buildTheme } from '../tools/shopify-theme.mjs';
import { products } from '../assets/js/catalog.mjs';

const files = themeFiles();
test('the preview is closed in both default settings and installed settings', () => {
  const schema = JSON.parse(files.get('config/settings_schema.json'));
  const check = schema[0].settings.find(s => s.id === 'orders_open');
  assert.equal(check.type, 'checkbox');
  assert.equal(check.default, false);
  assert.equal(JSON.parse(files.get('config/settings_data.json')).current.orders_open, false);
  const product = files.get('templates/product.liquid');
  assert.match(product, /settings.orders_open != true[\s\S]*product.has_only_default_variant and variant.available and variant.price > 0[\s\S]*form 'product', product/);
  assert.match(product, /name="id" value="{{ variant.id }}"/);
  assert.match(product, /name="quantity" value="1" min="1"/);
  const cart = files.get('templates/cart.liquid');
  assert.match(cart, /can_checkout = settings.orders_open/);
  assert.match(cart, /item.variant.available != true or item.product.has_only_default_variant != true or item.variant.price == 0/);
  assert.match(cart, /name="updates\[\]"/);
  assert.match(cart, /if can_checkout and cart.total_price > 0[\s\S]*name="checkout"/);
});
test('all four draft handles agree with product, cart, photo, ingredient and card templates', () => {
  for (const path of ['templates/product', 'templates/cart', 'snippets/pack', 'snippets/ingredients', 'snippets/card']) {
    const actual = [...files.get(path + '.liquid').matchAll(/\.handle [!=]= '([a-z-]+)'/g)].map(m=>m[1]);
    assert.deepEqual(actual.sort(), products.map(p=>p.id).sort(), path);
  }
  for (const p of products) {
    for (const file of [p.photo, p.front, p.label].filter(Boolean))
      assert.deepEqual(files.get('assets/' + file), readFileSync(new URL('../assets/shop/' + file, import.meta.url)));
  }
});
test('theme entry points, snippets, font licences and every asset are present', () => {
  const layout = files.get('layout/theme.liquid');
  assert.match(layout, /<head>[\s\S]*{{ content_for_header }}[\s\S]*<\/head>/);
  assert.match(layout, /<main [^>]+>{{ content_for_layout }}<\/main>/);
  for (const file of ['dm-sans','fraunces']) assert.ok(files.get('assets/' + file + '-LICENSE.txt').length > 500);
  for (const [path,content] of files) {
    if (path.endsWith('.json')) JSON.parse(content);
    if (!path.endsWith('.liquid')) continue;
    assert.doesNotMatch(content, /<script|Boutique test|\b[0-9]+,[0-9]{2}\s*€|\.sqlite|stripe|\/api\/|localhost|\.mjs/i);
    for (const [,name] of content.matchAll(/'([^']+)' \| asset_url/g)) assert.ok(files.has('assets/' + name), name);
    for (const [,name] of content.matchAll(/render '([^']+)'/g)) assert.ok(files.has('snippets/' + name + '.liquid'), name);
    const stack = [];
    for (const [,tag] of content.matchAll(/{% (\w+)/g)) {
      if (['if','for','form'].includes(tag)) stack.push(tag);
      if (tag.startsWith('end')) assert.equal(stack.pop(),tag.slice(3),path);
    }
    assert.deepEqual(stack,[],path);
  }
});
test('archive contents are exact and an existing destination cannot be replaced', t => {
  const dir = mkdtempSync(join(tmpdir(),'naya-theme-'));
  t.after(() => rmSync(dir,{ recursive:true, force:true }));
  const zip = join(dir,'theme.zip');
  buildTheme(zip);
  const before = readFileSync(zip);
  assert.throws(() => buildTheme(zip), {code:'EEXIST'});
  assert.deepEqual(readFileSync(zip),before);
  const listing = execFileSync('unzip',['-Z1',zip],{encoding:'utf8'}).trim().split('\n');
  assert.deepEqual(listing,[...files.keys()]);
  for (const name of listing)
    assert.deepEqual(execFileSync('unzip',['-p',zip,name]),Buffer.from(files.get(name)), name);
});
test('the home page looks up each Naya recipe independently of collection order', () => {
  const page = files.get('templates/index.liquid');
  assert.doesNotMatch(page, /collections\.all/);
  const handles = [...page.matchAll(/all_products\['([a-z-]+)'\]/g)].map(m => m[1]);
  assert.deepEqual(handles.sort(), products.map(p => p.id).sort());
  for (const path of ['templates/product', 'templates/cart', 'snippets/pack', 'snippets/ingredients', 'snippets/card'])
    assert.match(files.get(path + '.liquid'), /\.vendor [!=]= 'Naya'/, path);
});
test('stock limits include every line of the same tracked variant', () => {
  const product = files.get('templates/product.liquid');
  const cart = files.get('templates/cart.liquid');
  for (const tpl of [product, cart]) {
    assert.match(tpl, /inventory_management and (item\.)?variant.inventory_policy == 'deny'/);
    assert.match(tpl, /cart \| item_count_for_variant: (item\.)?variant.id/);
    assert.match(tpl, /max="{{ maximum }}"/);
  }
  assert.match(product, /minus: in_cart \| at_least: 0/);
  assert.match(product, /maximum == 0[\s\S]*routes.cart_url/);
  assert.match(cart, /if in_cart > maximum[\s\S]*assign can_checkout = false/);
});
test('closed carts present quantities without editing controls', () => {
  const cart = files.get('templates/cart.liquid');
  assert.match(cart, /if settings.orders_open %}<form/);
  assert.match(cart, /if settings.orders_open %}[\s\S]*?item.url_to_remove/);
  assert.match(cart, /{% else %}\s*<span>Boîtes × {{ item.quantity }}<\/span>/);
  assert.match(cart, /if settings.orders_open %}\s*<div class="actions">/);
});
