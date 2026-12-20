import { readFileSync } from 'node:fs';
import { delivery, products, money, byId } from '../assets/js/catalog.mjs';
import { icon, pack, quantity } from '../assets/js/view.mjs';

const template = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scallops = Array.from({length: 18}, (_, i) =>
  `<circle cx="70" cy="13" r="13" transform="rotate(${20*i} 70 70)"/>`).join('');
const stamp = `<svg class="stamp" viewBox="0 0 140 140" aria-label="100 % viande, un ingrédient" role="img">
  <g fill="#ffdb74">${scallops}<circle cx="70" cy="70" r="58"/></g>
  <path id="top" d="M24 70a46 46 0 0 1 92 0" fill="none"/>
  <path id="bottom" d="M15 70a55 55 0 0 0 110 0" fill="none"/>
  <text><textPath href="#top" startOffset="50%">100 % VIANDE</textPath></text>
  <text><textPath href="#bottom" startOffset="50%">UN INGRÉDIENT</textPath></text>
  <g fill="currentColor"><circle cx="20" cy="70" r="2.5"/><circle cx="120" cy="70" r="2.5"/></g>
  <g transform="translate(46 44) scale(2)">${icon('paw').replace('<svg ', '<svg width="24" height="24" ')}</g>
</svg>`;
const tag = p => `<span class="tag">${icon(p.animal)} ${p.animal}</span>`;
function card(p, stock) {
  return `<article data-animal="${p.animal}">
    <a href="/produit/${p.id}">
      <div class="tile ${p.color}">${tag(p)}${pack(p)}</div>
      <h3>${p.name}</h3>
    </a>
    <div class="buy"><span>${money(p.price)}</span>
      <button data-add="${p.id}" ${stock ? '' : 'disabled'} aria-label="${stock ? 'Ajouter au panier' : 'Épuisé'} · ${p.name}">${stock ? 'Ajouter ' + icon('plus') : 'Épuisé'}</button>
    </div>
  </article>`;
}
function detail(p, stock) {
  const keys = ['Protéines','Matières grasses','Cendres brutes','Fibres brutes','Humidité'];
  const analysis = p.analysis ? `<details><summary>Constituants analytiques</summary>
    <dl>${keys.map((k,i)=>`<dt>${k}</dt><dd>${p.analysis[i]} %</dd>`).join('')}</dl>
    <a class="link" href="/assets/shop/${p.label}">Voir l’étiquette au dos de la boîte ${icon('arrow')}</a></details>` : '';
  return `<section class="wrap detail">
    <div class="tile ${p.color}">${pack(p)}</div>
    <div class="about">
      <a href="/#boutique" class="link">← Toutes les friandises</a>
      <p class="eyebrow">${icon(p.animal)} Pour ${p.animal.toLowerCase()} ${p.grams ? '· '+p.grams+' g' : ''}</p>
      <h1>${p.name}</h1>
      <p class="price">${money(p.price)} ${p.grams ? `<small>${money(Math.round(p.price*1000/p.grams))} / kg</small>` : ''}</p>
      <p>${p.description}</p>
      <div class="order">${stock ? quantity(p,1,stock) : ''}
        <button data-add="${p.id}" class="button" ${stock ? '' : 'disabled'}>${stock ? 'Ajouter au panier '+icon('bag') : 'Épuisé'}</button>
      </div>
      <details open><summary>Composition et fabrication</summary>
        <p>100 % ${p.ingredient ?? p.name.toLowerCase()}. Viande lyophilisée.${p.label ? ' Fabriqué en Pologne pour Naya France.' : ''}</p></details>
      ${analysis}
      ${p.front ? `<a class="link original" href="/assets/shop/${p.front}">Voir la boîte en détail ${icon("arrow")}</a>` : ""}
      <details><summary>Livraison</summary><p>France métropolitaine · ${money(delivery.fee)} ou offerte dès ${money(delivery.freeFrom)}. Simulation uniquement.</p></details>
    </div>
  </section>`;
}

export function render(path, stock, stripe) {
  const p = path.startsWith('/produit/') && byId(path.slice(9));
  if (!p && !['/', '/index.html'].includes(path)) return null;
  let html = template;
  if (p) html = html.replace(/<!--home-->[\s\S]*?<!--\/home-->/, detail(p, stock[p.id]))
    .replace(/<title>.*?<\/title>/, `<title>${p.name} pour ${p.animal.toLowerCase()} · Naya</title>`)
    .replace(/<meta name="description".*?>/, `<meta name="description" content="${p.description}">`)
    .replace('Nos friandises','Les autres recettes').replace(/<div class="filter"[\s\S]*?<\/div>/, '');
  const slots = {
    fee: money(delivery.fee), threshold: money(delivery.freeFrom).replace(',00',''), stamp,
    products: products.filter(product => p !== product).map(item=>card(item, stock[item.id])).join(''),
    privacy: stripe ? 'Stripe reçoit votre e-mail et le contenu du panier en mode test.' : '',
  };
  return html.replace(/{{(\w+)}}/g, (_, key) => slots[key] ?? icon(key));
}
