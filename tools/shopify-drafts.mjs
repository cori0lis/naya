import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { products } from '../assets/js/catalog.mjs';

const header = 'Title,URL handle,Description,Vendor,Tags,Published on online store,Status';

// Keep each recipe on one line. Quoting alone does not stop spreadsheet formulas.
function cell(value) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]|^\s*[=+@-]/u.test(value))
    throw new Error('Expected nonempty, single-line catalogue text without spreadsheet formulas.');
  return /[",]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

export function draftCsv(catalogue = products) {
  if (!catalogue.length) throw new Error('The catalogue is empty.');
  const handles = new Set();
  const rows = [header];
  for (const { id, name, description, animal } of catalogue) {
    if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || handles.has(id))
      throw new Error('Each recipe needs a unique URL handle.');
    handles.add(id);
    if (!['Chat', 'Chien'].includes(animal)) throw new Error('Check the animal tag.');
    // Shopify descriptions support HTML. The catalogue only supplies plain text.
    const text = description.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    rows.push([name, id, text, 'Naya', animal, 'false', 'draft'].map(cell).join(','));
  }
  return rows.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, ...extra] = process.argv.slice(2);
  try {
    if (!file?.endsWith('.csv') || extra.length) throw new Error('Usage: node tools/shopify-drafts.mjs NEW-FILE.csv');
    writeFileSync(file, draftCsv(), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    console.log('Created %d local drafts. No upload. Confirm prices and stock before publication.', products.length);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? 'File exists. Choose a new CSV path.' : error.message);
    process.exitCode = 1;
  }
}
