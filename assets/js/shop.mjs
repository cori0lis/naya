import { byId, quote, maximum, money, delivery, labels, validToken, sampleContact } from './catalog.mjs';
import { quantity, totals, line, icon, showParcel } from './view.mjs';

const $ = selector => document.querySelector(selector);
const drawer = $('#drawer'), panel = $('#panel'), title = $('#modal-title');
const storageKey = 'naya-test-v1';
const preview = document.body.hasAttribute('data-preview');
const storage = () => preview ? sessionStorage : localStorage;
let previewToken;
const initial = () => ({cart:[], orders:[], attempt:null});
function load(fallback = initial()) {
  try {
    const saved = JSON.parse(storage().getItem(storageKey));
    const cart = quote(saved?.cart) ? saved.cart.map(({id, quantity}) => ({id, quantity})) : [];
    const orders = Array.isArray(saved?.orders) ? [...new Set(saved.orders.filter(validToken))].slice(0,20) : [];
    const attempt = orders.includes(saved?.attempt) ? saved.attempt : null;
    return {cart, orders, attempt};
  } catch {}
  return fallback;
}
let state = load();
let stock = {}, stripe = false, busy = false, amount = 1, contact = {};
const limit = id => Math.min(stock[id] ?? maximum, maximum);
const count = id => state.cart.find(l => l.id === id)?.quantity ?? 0;
function refresh() {
  $('#count').textContent = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  for (const add of document.querySelectorAll('[data-add]')) {
    if (stock[add.dataset.add] === undefined) continue;
    add.disabled = !stock[add.dataset.add];
    add.innerHTML = add.disabled ? 'Épuisé' : add.closest('article') ? 'Ajouter '+icon('plus') : 'Ajouter au panier '+icon('bag');
    add.setAttribute('aria-label', (add.disabled ? 'Épuisé' : 'Ajouter au panier') + ' · ' + byId(add.dataset.add).name);
  }
}
function save() {
  try { storage().setItem(storageKey,JSON.stringify(state)); } catch {}
  refresh();
}
async function request(path, data) {
  const response = await fetch('/api/' + path, data ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data), signal:AbortSignal.timeout(25000)
  } : {signal:AbortSignal.timeout(3000)});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
  return result;
}
async function updateStock() {
  const data = await request('store');
  stock = data.stock;
  stripe = data.stripe;
  refresh();
  return data.previewToken;
}
refresh();
updateStock().catch(()=>{});
function present(heading, html) {
  title.textContent = heading;
  panel.innerHTML = html;
  $('#error').textContent = '';
  $('#announcement').textContent = '';
  if (!drawer.open) drawer.showModal();
  drawer.scrollTop = 0;
  title.focus({preventScroll:true});
}
function error(text) {
  $('#error').textContent = text;
  $('#error').scrollIntoView({block:'nearest'});
}
function list(lines, edit=false) {
  return lines.map(({id,quantity,unit})=>line(byId(id),quantity,unit ?? byId(id).price,edit,limit(id))).join('');
}
function cart(announce='') {
  const current = quote(state.cart);
  const recent = state.orders.length ? '<button data-history class="back link">Mes commandes</button>' : '';
  if (!current) return present('Mon panier', `<div class="empty">${icon('bag')}Votre panier est vide.
    <a class="button" href="/#boutique" data-close>Voir les friandises ${icon('arrow')}</a>${recent}</div>`);
  const remaining = delivery.freeFrom - current.subtotal;
  const over = state.cart.find(l => l.quantity > limit(l.id));
  const help = over ? 'Stock insuffisant. Modifiez la quantité de ' + byId(over.id).name + ' ou retirez cet article.' :
    (remaining > 0 ? 'Encore ' + money(remaining) + ' pour la livraison offerte.' : 'La livraison est offerte !');
  present('Mon panier', `<p class="hint">${help}</p>${list(state.cart,true)}${totals(current)}
    <button class="button" id="next" ${over ? 'disabled' : ''}>Passer commande ${icon('arrow')}</button>
    <a class="back link" href="/#boutique" data-close>Continuer mes achats</a>${recent}`);
  $('#announcement').textContent = announce;
}
// A second tab may have changed or submitted the cart during review.
function reconcileCart() {
  const latest = load(state);
  if (JSON.stringify(latest) === JSON.stringify(state)) return true;
  state = latest;
  refresh();
  cart();
  error('Le panier a changé dans un autre onglet. Vérifiez le panier ou consultez vos commandes.');
  return false;
}
window.addEventListener('storage', event => {
  if (!drawer.open && (event.key === storageKey || event.key === null)) {
    state = load(state);
    refresh();
  }
});
function change(id, n) {
  if (!reconcileCart()) return;
  if (state.attempt) {
    return present('Vérifier la commande', `<p>Une tentative reste à vérifier avant de modifier le panier.</p>
      <button data-history class="button">Mes commandes</button>`);
  }
  if (n > limit(id) && n >= count(id)) {
    cart();
    return error('Maximum disponible pour cette recette : ' + limit(id) + '.');
  }
  const lines = state.cart.filter(l => l.id !== id);
  state.cart = count(id) && n > 0 ? state.cart.map(l => l.id === id ? {id, quantity:n} : l) : lines;
  if (!count(id) && n > 0) state.cart.push({ id, quantity:n });
  save();
  cart(byId(id).name + ' · ' + (n ? 'Quantité ' + n + '. Total ' + money(quote(state.cart).total) : 'Article retiré.'));
}
function shipping() {
  present('Livraison', $('#checkout').innerHTML);
  const form = $('#shipping');
  const fill = values => {
    for (const [k,v] of Object.entries(values)) form.elements.namedItem(k).value = v;
  };
  fill(contact);
  $('#sample').onclick = () => fill(sampleContact);
  form.onsubmit = e => {
    e.preventDefault();
    contact = Object.fromEntries(new FormData(form));
    review();
  };
}
function review() {
  const prices = quote(state.cart);
  present('Récapitulatif', `<p class="hint">Commande de test · Aucun débit ni envoi.</p>
    <p id="address"></p><button class="link" id="edit">Modifier la livraison</button>
    ${list(state.cart)}${totals(prices)}
    <button class="button" id="place">${stripe ? 'Continuer sur Stripe test' : 'Simuler le paiement'} · ${money(prices.total)}</button>
    <button class="back link" data-cart>Modifier mon panier</button>`);
  $('#address').textContent = [contact.name,contact.street,contact.postcode,contact.city,contact.email].join(' · ');
  $('#edit').onclick = shipping;
  if (preview) $('#edit').remove();
  $('#place').onclick = place;
}
function pending(token) {
  state.attempt = token;
  state.orders = [token,...state.orders.filter(t => t !== token)].slice(0,20);
  save();
}
function resetAttempt(token) {
  state.orders = state.orders.filter(t => t !== token);
  if (state.attempt === token) state.attempt = null;
  save();
}
function place(event) {
  const button = event.currentTarget;
  const submit = () => {
    if (!busy && button.isConnected && reconcileCart()) return submitOrder();
  };
  // Serialize the read and reservation through the response, even across tabs.
  return navigator.locks ? navigator.locks.request(storageKey, submit) : submit();
}
async function submitOrder() {
  if (state.attempt) return track(state.attempt);
  const token = preview ? previewToken : crypto.randomUUID();
  pending(token);
  if (load().attempt !== token) {
    resetAttempt(token);
    return error('Activez le stockage local pour conserver le suivi avant de commander.');
  }
  const lines = state.cart;
  await track(token, 'checkout', { lines, contact:preview ? undefined : contact, expectedTotal:quote(lines).total });
}
async function track(token, path='status', data={}) {
  if (busy) return;
  busy = true;
  present('Ma commande', '<p role="status">Vérification en cours…</p>');
  try {
    const result = await request(path, {token,...data});
    if (result.url) return location.assign(result.url);
    if (state.attempt === token && result.state !== 'pending') {
      if (result.state !== 'cancelled') state.cart = [];
      contact = {};
      state.attempt = null;
      save();
    }
    showOrder(token, result);
    updateStock().catch(()=>{});
  } catch (e) {
    if (e.status && e.status < 500 && (path === 'checkout' || e.status === 404)) {
      resetAttempt(token);
      await updateStock().catch(()=>{});
      cart();
    } else {
      present('Commande à vérifier','<p>La réponse est incertaine. Vérifiez le suivi avant tout nouvel essai.</p><button class="button" id="retry">Vérifier le suivi</button>');
      $('#retry').onclick = () => track(token);
    }
    error(e.status ? e.message : 'Connexion interrompue.');
  } finally { busy = false; }
}
function showOrder(token, result) {
  const waiting = result.state === 'pending';
  const repeat = !state.attempt && ['simulated','paid','preparing','sent'].includes(result.state);
  present('Ma commande', `<p class="hint">Mode test · Aucun débit ni envoi.</p>
    <p class="status">${waiting || result.state === 'cancelled' ? '' : icon('check')}${labels[result.state]}</p>
    <p>${result.reference} · ${new Date(result.created).toLocaleDateString('fr-FR')}</p>
    <p class="parcel" hidden></p>
    ${list(result.lines)}${totals(result)}
    ${waiting ? '<button class="button" id="resume">Reprendre le paiement test</button><button class="link back" id="cancel-test">Annuler le paiement test</button>' : '<button class="button" data-close>Fermer le suivi</button>'}
    ${repeat ? '<button class="link back" id="repeat">Commander à nouveau</button>' : ''}
    <button class="link back" id="print-order">Imprimer le récapitulatif</button>
    <button class="link back" id="retry">Actualiser le suivi</button>
    <button class="link back" data-history>Mes commandes</button>`);
  $('#retry').onclick = () => track(token);
  if (repeat) $('#repeat').onclick = event => reorder(event.currentTarget,result.lines);
  showParcel($('.parcel'),result.parcel);
  $('#print-order').onclick = () => window.print();
  if (waiting) {
    $('#resume').onclick = () => track(token,'resume');
    $('#cancel-test').onclick = () => track(token,'cancel');
  }
}
async function reorder(button, lines) {
  if (!reconcileCart() || state.attempt) return;
  button.disabled = true;
  try {
    await updateStock();
    if (!drawer.open || !button.isConnected || !reconcileCart()) return;
    const combined = new Map(state.cart.map(l => [l.id,l.quantity]));
    for (const {id,quantity} of lines) combined.set(id,(combined.get(id) ?? 0)+quantity);
    const proposed = Array.from(combined,([id,quantity]) => ({id,quantity}));
    const prices = quote(proposed);
    const over = proposed.find(l => l.quantity > limit(l.id));
    if (!prices || over) return error('Quantité indisponible pour cette commande. Votre panier reste inchangé.');
    present('Vérifier le panier', `<p class="hint">Ce panier inclut vos articles actuels aux prix du jour. Aucun paiement à cette étape.</p>
      ${list(proposed)}${totals(prices)}
      <button class="button" id="confirm-repeat">Ajouter au panier</button>
      <button class="link back" data-history>Retour à mes commandes</button>`);
    $('#confirm-repeat').onclick = async event => {
      const confirm = event.currentTarget;
      if (!reconcileCart()) return;
      confirm.disabled = true;
      try {
        await updateStock();
        if (!drawer.open || !confirm.isConnected || !reconcileCart()) return;
        if (proposed.some(l => l.quantity > limit(l.id)))
          return error('Le stock a changé. Votre panier reste inchangé.');
        state.cart = proposed;
        save();
        cart('Articles ajoutés. Vérifiez le panier avant de commander.');
      } catch { if (drawer.open && confirm.isConnected) error('Stock indisponible. Réessayez plus tard.'); }
      finally { confirm.disabled = false; }
    };
  } catch { if (drawer.open && button.isConnected) error('Stock indisponible. Réessayez plus tard.'); }
  finally { button.disabled = false; }
}
function orders() {
  present('Mes commandes',state.orders.length ?
    '<p class="hint">Commandes de test sur cet appareil, de la plus récente à la plus ancienne.</p>' : '<p>Aucune commande sur cet appareil.</p>');
  const buttons = state.orders.map((token,i) => {
    const button = document.createElement('button');
    button.className = 'history';
    button.textContent = (token === state.attempt ? 'Vérifier la dernière tentative' : 'Commande ' + (state.orders.length-i)) + ' →';
    button.onclick = () => track(token);
    panel.append(button);
    return button;
  });
  if (!buttons.length) return;
  request('history',{tokens:state.orders}).then(rows => {
    rows.forEach((r,i) => {
      if (r) buttons[i].textContent = r.reference + ' · ' + new Date(r.created).toLocaleDateString('fr-FR') +
        ' · ' + labels[r.state] + ' · ' + money(r.total) + ' →';
    });
  }).catch(() => {
    if (buttons[0].isConnected && drawer.open) error('Ouvrez une commande pour actualiser son suivi.');
  });
}

function menu(open) {
  $('#menu').setAttribute('aria-expanded',String(open));
  $('#menu').innerHTML = icon(open ? 'close' : 'menu');
}
$('#menu').onclick = () => menu($('#menu').getAttribute('aria-expanded') !== 'true');
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#menu').getAttribute('aria-expanded') === 'true') {
    menu(false);
    $('#menu').focus();
  }
});
drawer.oncancel = e => { if (busy) e.preventDefault(); };
drawer.onclose = () => { if (!drawer.open) { panel.replaceChildren(); contact = {}; } };
document.addEventListener('click', async event => {
  const b = event.target.closest('button,a');
  if (!event.composedPath().includes($('#menu')) && $('#menu').getAttribute('aria-expanded') === 'true') menu(false);
  if (busy) return;
  if (event.target === drawer && event.clientX < drawer.getBoundingClientRect().left) drawer.close();
  if (!b) return;
  const d = b.dataset;
  if ('close' in d) drawer.close();
  if ('history' in d) orders();
  if ('cart' in d && reconcileCart()) cart();
  if ('filter' in d) {
    document.querySelectorAll('[data-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x === b)));
    for (const a of document.querySelectorAll('article')) a.hidden = !!d.filter && a.dataset.animal !== d.filter;
    $('#results').textContent = document.querySelectorAll('article:not([hidden])').length + ' recettes';
  }
  if ('add' in d) {
    change(d.add,count(d.add) + (b.closest('.order') ? amount : 1));
  }
  if ('remove' in d) change(d.remove,0);
  if ('step' in d) {
    const group = b.closest('.quantity');
    const id = group.dataset.id;
    if (drawer.open) change(id,count(id)+Number(d.step));
    else {
      amount = Math.max(1,Math.min(limit(id),amount+Number(d.step)));
      group.outerHTML = quantity(byId(id),amount,limit(id));
    }
    const controls = $(drawer.open ? '#panel [data-id="'+id+'"]' : '.order .quantity');
    (controls?.querySelector('[data-step="'+d.step+'"]:enabled') ?? controls?.querySelector(':enabled'))?.focus();
  }
  if (b.id === 'next') {
    if (state.attempt) return track(state.attempt);
    try {
      const token = await updateStock();
      if (!drawer.open || !b.isConnected) return;
      if (state.cart.some(l=>l.quantity>limit(l.id))) return cart();
      if (preview) {
        if (!validToken(token)) throw new Error();
        previewToken = token;
        contact = sampleContact;
        return review();
      }
      shipping();
    } catch { error('Boutique indisponible. Relancez le serveur pour continuer.'); }
  }
  if (b.id === 'forget') {
    state = initial();
    save();
    $('#forgot').textContent = 'Le panier et les suivis ont été effacés de cet appareil.';
  }
});
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    state = load();
    drawer.close();
    refresh();
    updateStock().catch(()=>{});
  }
});
if (location.hash === '#suivi') {
  history.replaceState(null,'',location.pathname);
  if (state.orders.length) track(state.orders[0]);
  else orders();
}
