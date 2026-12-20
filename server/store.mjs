import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createOutbox, carriers } from './outbox.mjs';
import { products, byId, quote, validToken } from '../assets/js/catalog.mjs';

export class ShopError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function defaultFile() {
  return join(homedir(), '.naya-test', 'shop.sqlite');
}
function cleanAddress(value) {
  const data = {};
  for (const k of ['name', 'email', 'street', 'city', 'postcode']) {
    const s = value?.[k];
    if (typeof s !== 'string' || !s.trim() || s.length > (k === 'email' ? 254 : 100)
      || /[\u0000-\u001f\u007f]/.test(s)) throw new ShopError('Vérifiez les coordonnées de livraison.');
    data[k] = s.trim();
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new ShopError('Vérifiez votre adresse e-mail.');
  if (!/^(?:0[1-9]|[1-8][0-9]|9[0-5])\d{3}$/.test(data.postcode))
    throw new ShopError('Indiquez un code postal de France métropolitaine.');
  return data;
}
function cleanParcel(value) {
  if (!carriers.has(value?.carrier) || typeof value.tracking !== 'string'
      || !/^[0-9A-Za-z]{6,35}$/.test(value.tracking)) throw new ShopError('Vérifiez le transporteur et le numéro de suivi.');
  return JSON.stringify({carrier:value.carrier, tracking:value.tracking});
}
export function receipt(row) {
  return { reference: row.ref, created: row.created, state: row.state, provider: row.provider,
    lines: JSON.parse(row.items), ...JSON.parse(row.totals), ...(row.parcel && {parcel:JSON.parse(row.parcel)}) };
}

export function openStore(file) {
  if (file === undefined) {
    file = defaultFile();
    mkdirSync(dirname(file), {recursive:true, mode:0o700});
  }
  const db = new DatabaseSync(file);
  let mail;
  try {
    db.exec('PRAGMA busy_timeout=3000');
    mail = atomic(initialize);
  } catch (error) {
    db.close();
    throw error;
  }
  function initialize() {
    db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (id TEXT PRIMARY KEY, stock INTEGER NOT NULL CHECK(stock>=0)) STRICT;
    CREATE TABLE IF NOT EXISTS orders (
      token TEXT PRIMARY KEY, ref TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, provider TEXT NOT NULL,
      items TEXT NOT NULL, totals TEXT NOT NULL, destination TEXT NOT NULL, state TEXT NOT NULL, session TEXT UNIQUE, parcel TEXT
    ) STRICT;`);
    if (!db.prepare('PRAGMA table_info(orders)').all().some(column => column.name === 'parcel'))
      db.exec('ALTER TABLE orders ADD COLUMN parcel TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS orders_by_time ON orders(created DESC, ref DESC);
      CREATE INDEX IF NOT EXISTS orders_by_state ON orders(state, created DESC, ref DESC);`);
    for (const p of products) db.prepare('INSERT OR IGNORE INTO inventory VALUES (?, ?)').run(p.id, 40);
    return createOutbox(db);
  }
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function lookup(token) {
    if (!validToken(token)) throw new ShopError('Référence invalide.');
    return db.prepare('SELECT * FROM orders WHERE token=?').get(token);
  }
  function reserve({ token, lines, contact, expectedTotal }, provider) {
    const totals = quote(lines);
    if (!totals) throw new ShopError('Vérifiez les produits et les quantités.');
    if (totals.total !== expectedTotal) throw new ShopError('Le prix a changé. Rechargez la boutique.', 409);
    const destination = JSON.stringify(cleanAddress(contact));
    const items = JSON.stringify(lines.map(({ id, quantity }) => ({ id, quantity, unit: byId(id).price })));
    return atomic(() => {
      const existing = lookup(token);
      if (existing) {
        if (existing.items !== items || existing.destination !== destination || existing.provider !== provider ||
          existing.totals !== JSON.stringify(totals)) throw new ShopError('Cette tentative existe déjà. Vérifiez son suivi.', 409);
        return existing;
      }
      for (const { id, quantity } of lines) {
        const updated = db.prepare('UPDATE inventory SET stock=stock-? WHERE id=? AND stock>=?').run(quantity, id, quantity);
        if (!updated.changes) throw new ShopError('Stock insuffisant pour « ' + byId(id).name + ' ». Modifiez le panier.', 409);
      }
      const ref = 'NY-' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
      db.prepare('INSERT INTO orders(token,ref,created,provider,items,totals,destination,state) VALUES (?,?,?,?,?,?,?,?)')
        .run(token, ref, Date.now(), provider, items,
          JSON.stringify(totals), destination, provider === 'local' ? 'simulated' : 'pending');
      if (provider === 'local') mail.enqueue(ref,'receipt');
      return lookup(token);
    });
  }
  function setSession(ref, id) {
    const result = db.prepare(`UPDATE orders SET session=? WHERE ref=? AND
      ((session IS NULL AND state='pending') OR session=?)`).run(id, ref, id);
    if (!result.changes) throw new ShopError('Session différente.', 409);
  }
  function release(row) {
    for (const { id, quantity } of JSON.parse(row.items))
      db.prepare('UPDATE inventory SET stock=stock+? WHERE id=?').run(quantity, id);
  }
  // An unlinked session has never been offered to the shopper. The transaction
  // excludes a late create response from attaching a URL after cancellation.
  function cancelUnlinked(token) {
    return atomic(() => {
      const row = lookup(token);
      if (!row || row.state !== 'pending' || row.session !== null) return false;
      db.prepare("UPDATE orders SET state='cancelled' WHERE token=?").run(token);
      release(row);
      mail.enqueue(row.ref,'cancelled');
      return true;
    });
  }
  function releaseStale(now = Date.now()) {
    const rows = db.prepare(`SELECT token FROM orders WHERE state='pending'
      AND session IS NULL AND created<=?`).all(now - 3600000);
    for (const row of rows) cancelUnlinked(row.token);
  }
  function transition(ref, state, session = null, parcel = null, expectedState = undefined) {
    return atomic(() => {
      const row = db.prepare('SELECT * FROM orders WHERE ref=?').get(ref);
      if (!row) throw new ShopError('Commande inconnue.', 404);
      if (expectedState !== undefined && expectedState !== row.state)
        throw new ShopError('La commande a changé. Fermez la fiche et actualisez la liste.',409);
      if (parcel !== null && state !== 'sent') throw new ShopError('Suivi réservé aux expéditions.');
      if (session) {
        const amount = JSON.parse(row.totals).total;
        if (row.provider !== 'stripe' || row.session !== session.id || session.livemode !== false ||
            session.client_reference_id !== ref || session.currency !== 'eur' || session.amount_total !== amount)
          throw new ShopError('Session incorrecte.');
        if (row.state !== 'pending') return receipt(row);
        if (state === 'paid' && session.payment_status !== 'paid') throw new ShopError('Paiement non confirmé.');
        if (state === 'cancelled' && session.status !== 'expired') throw new ShopError('Session en cours.');
      }
      const allowed = {
        pending: session ? ['paid','cancelled'] : [],
        simulated: ['preparing','cancelled'], paid: ['preparing'],
        preparing: row.provider === 'local' ? ['sent','refunded'] : ['sent'],
        sent: row.provider === 'local' ? ['refunded'] : [],
      };
      if (!allowed[row.state]?.includes(state)) throw new ShopError('Transition impossible.', 409);
      if (state === 'cancelled' || (state === 'refunded' && row.state === 'preparing')) release(row);
      const parcelData = parcel === null ? row.parcel : cleanParcel(parcel);
      db.prepare('UPDATE orders SET state=?, parcel=? WHERE ref=?').run(state, parcelData, ref);
      if (state !== 'preparing') mail.enqueue(ref, state === 'paid' ? 'receipt' : state);
      return receipt(lookup(row.token));
    });
  }
  const summary = "ref AS reference, created, state, json_extract(totals, '$.total') AS total";
  function history(tokens) {
    if (!Array.isArray(tokens) || !tokens.length || tokens.length > 20 ||
        !tokens.every(validToken) || new Set(tokens).size !== tokens.length)
      throw new ShopError('Suivis incorrects.');
    const read = db.prepare('SELECT ' + summary + ' FROM orders WHERE token=?');
    return tokens.map(token => read.get(token) ?? null);
  }
  function page(query = {}) {
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new ShopError('Filtres incorrects.');
    const {filter='', search='', cursor=null, snapshot=null} = query;
    if ((snapshot !== null && (!Number.isSafeInteger(snapshot) || snapshot < 0)) ||
        !['','ready','preparing','sent','cancelled','refunded','pending'].includes(filter) ||
        typeof search !== 'string' || (search && !/^(?:NY-)?[0-9A-F]{12}$/i.test(search)) ||
        (cursor !== null && (!Number.isSafeInteger(cursor?.created) || typeof cursor.ref !== 'string' ||
          !/^NY-[A-F0-9]{12}$/.test(cursor.ref)))) throw new ShopError('Filtres incorrects.');
    // Orders are never deleted. Keep later inserts out of this traversal even
    // when an order shares a timestamp with the first page. States stay live.
    const ceiling = snapshot ?? db.prepare('SELECT coalesce(max(rowid),0) AS id FROM orders').get().id;
    const conditions = ['rowid<=?'], args = [ceiling];
    if (search) {
      conditions.push('ref=?');
      args.push('NY-' + search.slice(-12).toUpperCase());
    }
    if (cursor) {
      conditions.push('(created,ref)<(?,?)');
      args.push(cursor.created,cursor.ref);
    }
    if (filter) conditions.push('state=?');
    const where = ' WHERE ' + conditions.join(' AND ');
    const sql = 'SELECT ' + summary + ' FROM orders' + where + ' ORDER BY created DESC,ref DESC LIMIT 26';
    const statement = db.prepare(sql);
    // Merge the two bounded index ranges. No sort over the entire order history.
    const rows = filter === 'ready' ?
      ['simulated','paid'].flatMap(state => statement.all(...args,state))
        .sort((a,b) => b.created-a.created || (a.reference < b.reference ? 1 : -1)) :
      statement.all(...args,...(filter ? [filter] : []));
    const orders = rows.slice(0,25), last = orders.at(-1);
    return {orders, snapshot:ceiling, next: rows.length > 25 ? {created:last.created,ref:last.reference} : null};
  }
  function detail(reference) {
    const row = db.prepare('SELECT * FROM orders WHERE ref=?').get(reference);
    if (!row) throw new ShopError('Commande inconnue.',404);
    return {order:receipt(row),address:JSON.parse(row.destination)};
  }
  return {
    reserve, lookup, transition, setSession, cancelUnlinked, releaseStale, history, page, detail,
    mail: {status:mail.status, processBatch:mail.processBatch},
    stock: () => Object.fromEntries(db.prepare('SELECT * FROM inventory').all().map(row => [row.id, row.stock])),
    list: () => db.prepare('SELECT * FROM orders ORDER BY created DESC').all().map(receipt),
    address: ref => JSON.parse(db.prepare('SELECT destination FROM orders WHERE ref=?').get(ref)?.destination ?? 'null'),
    adjust(id, stock, expected) {
      if (!byId(id) || !Number.isInteger(stock) || stock < 0 || stock > 10000 ||
          !Number.isInteger(expected)) throw new ShopError('Stock invalide.');
      const result = db.prepare('UPDATE inventory SET stock=? WHERE id=? AND stock=?').run(stock,id,expected);
      if (!result.changes) throw new ShopError('Le stock a changé. Actualisez la liste avant de continuer.',409);
    },
    restock(id, quantity) {
      if (!byId(id) || !Number.isInteger(quantity) || quantity <= 0 || quantity > 10000) throw new ShopError('Stock invalide.');
      db.prepare('UPDATE inventory SET stock=stock+? WHERE id=?').run(quantity, id);
    },
    close: () => db.close(),
  };
}
