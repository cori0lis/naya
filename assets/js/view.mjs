import { money, maximum, carriers } from './catalog.mjs';

const glyphs = {
  arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>',
  bag: '<path d="M4.6 7.5h14.8l1.2 12.1q.1 1.8-1.6 1.8H5q-1.7 0-1.6-1.8zM8.2 9V6a3.8 3.8 0 0 1 7.6 0v3"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
  truck: '<path d="M3 5h11v12H9m-5 0H2m12-9h4l4 5v4h-1m-5 0h-2M1 9h6m-5 4h3"/><circle cx="6.5" cy="17" r="2.4"/><circle cx="18.5" cy="17" r="2.4"/>',
  menu: '<path d="M2 5h20M2 12h20M2 19h15"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  Chien: '<path d="M7 6q5-2 10 0M5 13q0 8 7 8t7-8M8 5Q6 1 3 6t-1 7q4 2 6-8Zm8 0q2-4 5 1t1 7q-4 2-6-8ZM9 11v1m6-1v1m-4.5 3h3L12 17Z"/>',
  Chat: '<path d="M3 12 3 4q0-2 6 3a13 13 0 0 1 6 0q6-5 6-3l-.2 8q2 9-9 9T3 12Zm5 0v1m8-1v1m-5 2h2m-8 1-4-1m4 3-4 1m18-3 4-1m-4 3 4 1"/>',
  paw: '<g fill="currentColor" stroke="none"><ellipse cx="8.6" cy="5.3" rx="2.5" ry="3.6"/><ellipse cx="15.4" cy="5.3" rx="2.5" ry="3.6"/><ellipse cx="3.5" cy="11.5" rx="2.4" ry="3.4" transform="rotate(-25 3.5 11.5)"/><ellipse cx="20.5" cy="11.5" rx="2.4" ry="3.4" transform="rotate(25 20.5 11.5)"/><path d="M5 17Q12 4 19 17q2 6-4 4c-2-1-4-1-6 0q-6 2-4-4Z"/></g>',
};
export const icon = key => `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${glyphs[key]}</svg>`;
export const pack = p => `<span class="pack ${p.color}"><img width="400" height="420" src="/assets/shop/${p.photo}" alt="Boîte Naya de ${p.name.toLowerCase()} pour ${p.animal.toLowerCase()}"></span>`;
export function quantity(p, n, limit=maximum) {
  return `<div class="quantity" data-id="${p.id}">
    <button type="button" aria-label="Retirer une boîte de ${p.name}" data-step="-1" ${n <= 1 ? 'disabled' : ''}>${icon('minus')}</button>
    <span>${n}</span>
    <button type="button" aria-label="Ajouter une boîte de ${p.name}" data-step="1" ${n >= Math.min(maximum, limit) ? 'disabled' : ''}>${icon('plus')}</button>
  </div>`;
}
export function line(p, n, unit, editing, limit) {
  return `<div class="line"><div class="tile ${p.color}">${pack(p)}</div>
    <div><h3>${p.name}</h3><span>${p.animal} · ${n} × ${money(unit)}</span>
    ${editing ? quantity(p,n,limit) : ''}</div>
    <div><b>${money(n * unit)}</b>${editing ? `<button type="button" class="link" data-remove="${p.id}" aria-label="Retirer du panier · ${p.name}">Retirer</button>` : ''}</div></div>`;
}
export function totals({ subtotal, shipping, total }) {
  return `<div class="totals"><p>Sous-total <span>${money(subtotal)}</span></p>
    <p>Livraison <span>${shipping ? money(shipping) : 'Offerte'}</span></p>
    <p>Total <b>${money(total)}</b></p></div>`;
}

export function showParcel(target, parcel) {
  if (parcel && carriers.has(parcel.carrier)) {
    target.textContent = 'Suivi · ' + carriers.get(parcel.carrier) + ' · ' + parcel.tracking;
    target.hidden = false;
  }
}
