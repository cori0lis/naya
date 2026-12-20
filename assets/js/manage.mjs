import { byId, carriers, labels, money, products } from './catalog.mjs';
import { icon, line, pack, totals, showParcel } from './view.mjs';

const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
const dates = new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'});
let key = location.hash.slice(1);
history.replaceState(null, '', '/gestion');
let cursors = [null], snapshot = null, search = '', busy = false;

function close() {
  dialog.close();
  $('#panel').replaceChildren();
  $('#error').textContent = '';
}
function lock() {
  key = '';
  snapshot = null;
  cursors = [null];
  search = $('#reference').value = $('#filter').value = '';
  close();
  $('#board').hidden = true;
  $('#stock').replaceChildren();
  $('#list').replaceChildren();
  $('#summary').textContent = $('#modal-title').textContent = '';
  $('#lock').disabled = $('#reload').disabled = true;
  $('#message').textContent = 'Gestion verrouillée. Ouvrez le lien privé affiché dans le terminal.';
}
function open(title, html) {
  $('#modal-title').textContent = title;
  $('#panel').innerHTML = html;
  dialog.showModal();
  $('#modal-title').focus();
}

async function request(action, apply) {
  if (!key || busy) return;
  busy = true;
  let loading = false;
  $('#board').inert = true;
  $('#board').setAttribute('aria-busy','true');
  $('#error').textContent = $('#message').textContent = '';
  try {
    async function send(body) {
      if (body.op === 'overview') {
        loading = true;
        $('#list').replaceChildren();
        $('#summary').textContent = 'Chargement…';
        $('#pages').hidden = true;
      }
      const response = await fetch('/api/manage', {
        method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer ' + key},
        body:JSON.stringify(body), signal:AbortSignal.timeout(10000)
      });
      if (response.status === 403) lock();
      const data = await response.json();
      if (!key) return;
      if (response.ok) return data;
      $(dialog.open ? '#error' : '#message').textContent = data.error;
    }
    let data = await send(action);
    if (!data || !key) return;
    if (data.updated) {
      close();
      data = await send(overview());
    }
    if (data?.orders?.length === 0 && cursors.length > 1) {
      cursors = [null];
      data = await send(overview());
    }
    if (data && key) {
      apply(data);
      loading = false;
    }
  } catch {
    if (key) $(dialog.open ? '#error' : '#message').textContent = 'Actualisez la liste pour vérifier le résultat.';
  } finally {
    busy = false;
    $('#board').inert = false;
    $('#board').removeAttribute('aria-busy');
    if (key && loading && !$('#board').hidden) {
      const retry = document.createElement('button');
      retry.className = 'link';
      retry.textContent = 'Réessayer';
      retry.onclick = () => update(overview(),true);
      $('#summary').replaceChildren('Liste indisponible. ',retry);
      retry.focus();
    }
  }
}

function overview() {
  return {op:'overview',query:{filter:$('#filter').value,search,snapshot,cursor:cursors.at(-1)}};
}
function update(action = overview(), focus = false) {
  request(action, data => {
    close();
    $('#board').hidden = false;
    $('#stock').replaceChildren(...products.map(p => {
      const current = data.stock[p.id];
      const button = document.createElement('button');
      button.className = 'stock ' + p.color;
      button.innerHTML = `<span class="tile" aria-hidden="true">${pack(p)}</span>
        <span>${p.name}<b>${current} <small>Modifier</small></b></span>`;
      button.onclick = () => inventory(p, current);
      return button;
    }));
    snapshot = data.snapshot;
    renderOrders(data);
    if (focus) queueMicrotask(() => {
      $('#summary').focus({preventScroll:true});
      $('#lookup').scrollIntoView({block:'start'});
    });
    if (action.op !== 'overview') {
      $('#message').textContent = action.op === 'inventory' ? 'Stock mis à jour.' : labels[action.op] + ' · ' + action.reference;
      $('#reload').focus({preventScroll:true});
    }
  });
}

function inventory(p, current) {
  open(p.name, `<form id="inventory">
    <label for="available">Nombre de boîtes disponibles</label>
    <input required type="number" step="1" min="0" max="10000" inputmode="numeric" id="available" value="${current}">
    <button class="button">Enregistrer le stock</button></form>`);
  $('#inventory').onsubmit = event => {
    event.preventDefault();
    update({op:'inventory',id:p.id,stock:$('#available').valueAsNumber,expectedStock:current});
  };
}
function shipment(reference) {
  const carrier = $('#carrier'), tracking = $('#tracking');
  carrier.onchange = tracking.oninput = () => {
    tracking.required = !!carrier.value;
    carrier.required = !!tracking.value;
  };
  $('#dispatch').onsubmit = event => {
    event.preventDefault();
    const parcel = carrier.value ? {carrier:carrier.value,tracking:tracking.value} : null;
    update({op:'sent', reference, parcel, expectedState:'preparing'});
  };
}
function detail({reference}) {
  request({op:'detail', reference}, ({order,address}) => {
    const {state} = order;
    const advance = op => update({op, reference, expectedState:state});
    const prepare = ['paid','simulated'].includes(state);
    const refund = order.provider === 'local' && ['preparing','sent'].includes(state);
    open(reference, `<p>${labels[state]}</p>
      ${order.lines.map(l => line(byId(l.id),l.quantity,l.unit,false)).join('')}
      ${totals(order)}<h3>Livraison</h3><address></address>
      <p class="parcel" hidden></p>
      ${prepare ? '<button class="button" id="advance">Commencer la préparation</button>' : ''}
      ${state === 'preparing' ? `<form id="dispatch">
        <label for="carrier">Transporteur</label>
        <select id="carrier"><option value="">Sans suivi</option>
          ${Array.from(carriers,([id,label]) => `<option value="${id}">${label}</option>`).join('')}
        </select>
        <label for="tracking">Numéro de suivi</label>
        <input id="tracking" pattern="[A-Za-z0-9]{6,35}" maxlength="35" aria-describedby="tracking-help" autocomplete="off">
        <small id="tracking-help">Indiquez le transporteur et 6 à 35 lettres ou chiffres, ou laissez les deux champs vides.</small>
        <button class="button" id="advance">Marquer comme expédiée</button>
      </form>` : ''}
      ${refund ? '<button class="link back" id="refund">Simuler un remboursement</button>' : ''}
      <button class="link back" id="print-order">Imprimer avec l’adresse</button>
      ${state === 'simulated' ? '<button id="cancel" class="link back">Annuler et remettre en stock</button>' : ''}`);
    $('address').textContent = [address.name,address.email,address.street,address.postcode + ' ' + address.city].join('\n');
    $('#print-order').onclick = () => window.print();
    showParcel($('.parcel'),order.parcel);
    if (prepare) $('#advance').onclick = () => advance('preparing');
    if (state === 'preparing') shipment(reference);
    if (refund) $('#refund').onclick = () => {
      $('#refund').textContent = state === 'sent' ? 'Confirmer sans remise en stock' : 'Confirmer et remettre en stock';
      $('#refund').onclick = () => advance('refunded');
    };
    if ($('#cancel')) $('#cancel').onclick = () => {
      $('#cancel').textContent = 'Confirmer l’annulation';
      $('#cancel').onclick = () => advance('cancelled');
    };
  });
}
function renderOrders({orders:rows,next}) {
  const paged = !!next || cursors.length > 1;
  $('#pages').hidden = !paged;
  $('#prev').disabled = cursors.length === 1;
  $('#next').disabled = !next;
  $('#prev').onclick = () => { cursors.pop(); update(overview(),true); };
  $('#next').onclick = () => { cursors.push(next); update(overview(),true); };
  $('#summary').textContent = (paged ? 'Page ' + cursors.length + ' · ' : '') +
    (rows.length ? rows.length + (rows.length === 1 ? ' commande' : ' commandes') : 'Aucune commande.') +
    (search ? ' · NY-' + search.slice(-12).toUpperCase() : '');
  $('#list').replaceChildren(...rows.map(order => {
    const button = document.createElement('button');
    button.className = 'ticket';
    button.innerHTML = `<span><b>${order.reference}</b><small>${dates.format(order.created)}</small></span>
      <span>${labels[order.state]}</span><strong>${money(order.total)}</strong>${icon('arrow')}`;
    button.onclick = () => detail(order);
    return button;
  }));
}
function firstPage(focus = true) {
  if (busy) return;
  snapshot = null;
  cursors = [null];
  update(overview(),focus);
}
$('#lookup').onsubmit = event => {
  event.preventDefault();
  search = $('#reference').value;
  firstPage();
};
$('#reset').onclick = () => {
  search = $('#reference').value = $('#filter').value = '';
  firstPage();
};
$('#filter').onchange = () => firstPage();
$('#reload').onclick = () => firstPage(false);
$('#lock').onclick = lock;
$('#close').onclick = close;
dialog.oncancel = close;
window.addEventListener('pagehide',lock);
if (/^[a-f0-9]{64}$/.test(key)) update();
else lock();
