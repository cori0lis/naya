import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { products } from '../assets/js/catalog.mjs';
import { draftCsv } from '../tools/shopify-drafts.mjs';

test('four French products have unique handles and stay unpublished drafts', () => {
  const [header, ...rows] = draftCsv().trimEnd().split('\n');
  assert.equal(header, 'Title,URL handle,Description,Vendor,Tags,Published on online store,Status');
  assert.deepEqual(products.map(p => p.id), ['filet-de-poulet', 'filet-de-dinde', 'foie-de-poulet', 'gesiers-de-dinde']);
  assert.equal(rows.length, 4);
  products.forEach(({ name, id, description, animal }, i) => {
    const body = description.includes(',') ? '"' + description + '"' : description;
    assert.equal(rows[i], [name, id, body, 'Naya', animal, 'false', 'draft'].join(','));
  });
  assert.match(draftCsv(), /Gésiers de dinde/);
  const changed = products.map(p => ({ ...p, price: 99999, grams: 1, stock: 100, status: 'active', published: true }));
  assert.equal(draftCsv(changed), draftCsv());
});

test('quote French text and keep product descriptions as plain text', () => {
  const csv = draftCsv([{ ...products[0], name: 'Éclats, "chat"', description: 'A & B, <b>"test"</b>' }]);
  assert.equal(csv.split('\n')[1], '"Éclats, ""chat""",filet-de-poulet,"A &amp; B, &lt;b&gt;""test""&lt;/b&gt;",Naya,Chat,false,draft');
});

test('reject duplicate handles, malformed fields and spreadsheet formulas', () => {
  assert.throws(() => draftCsv([]), /empty/);
  assert.throws(() => draftCsv([products[0], products[0]]), /handle/);
  for (const patch of [{id: 'bad URL'}, {name: ''}, {animal: 'Chat,Chien'}, {description: 'one\ntwo'},
    {name: ' =1+1'}, {name: '+1'}, {description: '-1'}, {description: '@name'}, {description: '\ttext'}])
    assert.throws(() => draftCsv([{ ...products[0], ...patch }]));
});

test('CLI writes UTF-8 once and leaves existing files untouched', t => {
  const dir = mkdtempSync(join(tmpdir(), 'naya-csv-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../tools/shopify-drafts.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(run().status, 1);
  assert.equal(run('drafts.csv', '--publish').status, 1);
  const result = run('drafts.csv');
  assert.equal(result.status, 0, result.stderr);
  const file = join(dir, 'drafts.csv');
  assert.deepEqual(readFileSync(file), Buffer.from(draftCsv()));
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  assert.equal(run('drafts.csv').status, 1);
  assert.deepEqual(readFileSync(file), Buffer.from(draftCsv()));
});
