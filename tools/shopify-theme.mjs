import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, linkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { products } from '../assets/js/catalog.mjs';
import { icon, pack } from '../assets/js/view.mjs';
import { render } from '../server/render.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const assetUrls = text => text.replace(/\/assets\/(?:shop|fonts)\/([a-z0-9.-]+)/g,
  (_, file) => "{{ '" + file + "' | asset_url }}");
const eachRecipe = content => products.map(p =>
  "{% if recipe.vendor == 'Naya' and recipe.handle == '" + p.id + "' %}\n" + assetUrls(content(p)) + "\n{% endif %}"
).join('\n');

export function themeFiles() {
  const files = new Map();
  for (const name of [
    'layout/theme.liquid', 'config/settings_data.json', 'config/settings_schema.json',
    'locales/fr.default.json', 'snippets/card.liquid', 'snippets/catalogue.liquid',
    ...['404','cart','collection','index','page','product','search'].map(t => 'templates/' + t + '.liquid')
  ]) files.set(name, read('shopify/' + name));

  const css = read('assets/css/shop.css');
  const start = css.indexOf(':root');
  if (start < 1) throw Error('Missing shop stylesheet');
  files.set('snippets/fonts.liquid', '<style>\n' + assetUrls(css.slice(0, start)) + '</style>');
  files.set('assets/theme.css', css.slice(start) + '\n' + read('shopify/assets/naya.css'));
  files.set('snippets/bag.liquid', icon('bag'));
  const home = render('/', {}, null);
  const hero = home.match(/<!--home-->([\s\S]+?)<!--\/home-->/)?.[1];
  const story = home.match(/<section class="story"[\s\S]+?<\/section>/)?.[0];
  if (!hero || !story) throw Error('Missing Naya storefront sections');
  files.set('snippets/hero.liquid', assetUrls(hero.trim()));
  files.set('snippets/story.liquid', assetUrls(story.replace(
    'href="/lettre.html">Découvrir la lettre de Naya', 'href="#boutique">Choisir une friandise')));
  files.set('snippets/pack.liquid', eachRecipe(p =>
    '<div class="tile ' + p.color + '"><span class="tag">' + icon(p.animal) + ' ' + p.animal +
    '</span>' + pack(p).replace('<img ', '<img loading="lazy" ') + '</div>'));
  files.set('snippets/ingredients.liquid', eachRecipe(p => {
    const html = render('/produit/' + p.id, {}, null);
    const details = html.match(/<details open><summary>Composition et fabrication[\s\S]+?(?=<details><summary>Livraison)/);
    if (!details) throw Error('Missing composition for ' + p.id);
    return '<p class="eyebrow">' + icon(p.animal) + ' Pour ' + p.animal.toLowerCase() +
      (p.grams ? ' · ' + p.grams + ' g' : '') + '</p>\n' + details[0].trim();
  }));

  const markup = Array.from(files.values()).join('\n');
  if (/\/assets\/|lettre\.html|localhost|127\.0\.0\.1|\b[0-9]+,[0-9]{2}\s*€|Simulation uniquement/.test(markup))
    throw Error('Local-only content in theme');
  for (const [,file] of markup.matchAll(/'([a-z0-9.-]+)' \| asset_url/g)) {
    const sub = file.endsWith('.woff2') ? 'fonts' : file.endsWith('.svg') ? 'img' : 'shop';
    if (!files.has('assets/' + file))
      files.set('assets/' + file, readFileSync(new URL('assets/' + sub + '/' + file, root)));
  }
  for (const font of ['dm-sans','fraunces']) {
    files.set('assets/' + font + '-LICENSE.txt', read('assets/fonts/' + font + '-LICENSE.txt'));
  }
  return files;
}

// Only curated theme files can enter the archive. Never include the working tree or local data.
export function buildTheme(output) {
  const target = resolve(output);
  const temp = mkdtempSync(join(dirname(target), '.naya-'));
  try {
    const files = themeFiles();
    for (const [name, content] of files) {
      mkdirSync(dirname(join(temp,name)), { recursive:true });
      writeFileSync(join(temp,name), content);
    }
    const zip = join(temp, 'theme.zip');
    execFileSync('zip', ['-q','-X',zip,...files.keys()], {cwd:temp});
    linkSync(zip, target);
  } finally { rmSync(temp, {recursive:true, force:true}); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (process.argv.length !== 3 || !process.argv[2].endsWith('.zip'))
    throw Error('Usage: node tools/shopify-theme.mjs /path/to/new-theme.zip');
  buildTheme(process.argv[2]);
  console.log('Created a local Naya theme. No store was contacted.');
}
