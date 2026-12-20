import { randomUUID } from 'node:crypto';
import { byId, money, carriers } from '../assets/js/catalog.mjs';

const subjects = {
  receipt: 'Votre commande est confirmée',
  sent: 'Votre commande est expédiée',
  cancelled: 'Votre commande est annulée',
  refunded: 'Votre remboursement est confirmé',
};
export { carriers };

// The queue holds only event metadata. Never fetch the buyer's details or tracking key here.
export function createOutbox(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY, ref TEXT NOT NULL REFERENCES orders(ref), kind TEXT NOT NULL,
      created INTEGER NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      lease TEXT, completed INTEGER, UNIQUE(ref,kind)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS outbox_due ON outbox(due,id) WHERE completed IS NULL;`);

  function enqueue(ref, kind) {
    if (!Object.hasOwn(subjects, kind)) throw Error('Événement de commande inconnu.');
    const now = Date.now();
    db.prepare('INSERT INTO outbox(ref,kind,created,due) VALUES(?,?,?,?)').run(ref,kind,now,now);
  }
  function status() {
    return { ...db.prepare('SELECT count(*) AS total, count(*)-count(completed) AS pending, ' +
      'count(completed) AS completed FROM outbox').get() };
  }
  // One SQLite write claims the next event. A delayed receipt holds later events for
  // that order only. A crashed worker releases its claim after one minute.
  async function processBatch(deliver, {limit=100, now=Date.now}={}) {
    if (typeof deliver !== 'function' || !Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw Error('Configuration de traitement incorrecte.');
    const claim = db.prepare(`
      UPDATE outbox SET due=?,lease=?,attempts=attempts+1 WHERE id=(
        SELECT q.id FROM outbox q WHERE q.completed IS NULL AND q.due<=?
        AND NOT EXISTS (
          SELECT 1 FROM outbox earlier
          WHERE earlier.ref=q.ref AND earlier.id<q.id AND earlier.completed IS NULL
        )
        ORDER BY q.due,q.id LIMIT 1
      ) RETURNING id,ref,kind,created,attempts`);
    const order = db.prepare('SELECT items,totals,parcel,provider FROM orders WHERE ref=?');
    const finish = db.prepare('UPDATE outbox SET lease=NULL, completed=?, due=? WHERE id=? AND lease=?');
    let completed = 0, failed = 0;
    for (let i=0; i<limit; ++i) {
      const time = now(), lease = randomUUID();
      const event = claim.get(time + 60000,lease,time);
      if (!event) break;
      try {
        await deliver(message(event, order.get(event.ref)));
      } catch {
        // Never log a body, a recipient or an exception from a transport.
        const delay = Math.min(3600000, 5000 * 2 ** Math.min(event.attempts-1,10));
        finish.run(null,now()+delay,event.id,lease);
        failed++;
        continue;
      }
      completed += finish.run(now(),0,event.id,lease).changes;
    }
    return {completed,failed};
  }
  return {enqueue, status, processBatch};
}

function message({ref, kind, created}, order) {
  if (!/^NY-[A-F0-9]{12}$/.test(ref) || !Object.hasOwn(subjects,kind)
      || !['local','stripe'].includes(order.provider)) throw Error('Aperçu impossible.');
  const subject = '[Test] Naya · ' + subjects[kind];
  const body = [
    'Simulation Naya France · Aucun débit ni envoi réel.',
    '', subjects[kind] + '.', 'Référence ' + ref,
  ];
  if (kind === 'receipt') {
    body.push('');
    for (const {id, quantity, unit} of JSON.parse(order.items)) {
      const product = byId(id);
      const label = product ? product.name + ' · ' + product.animal : 'Article';
      body.push(label + ' · ' + quantity + ' × ' + money(unit) + ' = ' + money(quantity * unit));
    }
    const {subtotal, shipping, total} = JSON.parse(order.totals);
    body.push('', 'Articles ' + money(subtotal), 'Livraison ' + money(shipping), 'Total ' + money(total));
  } else if (kind === 'sent' && order.parcel) {
    const {carrier,tracking} = JSON.parse(order.parcel);
    body.push('Transporteur ' + carriers.get(carrier), 'Numéro de suivi ' + tracking);
  } else if (kind === 'refunded') {
    body.push('Montant simulé ' + money(JSON.parse(order.totals).total));
  }
  body.push('', 'Retrouvez cette commande dans « Mes commandes » sur cet appareil.');
  return {key:ref + '-' + kind, created, subject, text:body.join('\r\n') + '\r\n'};
}
