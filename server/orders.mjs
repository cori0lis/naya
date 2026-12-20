import { openStore } from './store.mjs';
process.umask(0o077);
const store = openStore();
const [action = 'list', ref, count, tracking] = process.argv.slice(2);
try {
  if (action === 'list') console.table(store.list().map(({reference,state,provider,total,created}) =>
    ({ reference, state, provider, cents: total, date: new Date(created).toISOString() })));
  else if (action === 'stock') console.table(store.stock());
  else if (action === 'show') {
    const order = store.list().find(o => o.reference === ref);
    if (!order) throw Error('Commande inconnue.');
    console.log(order, store.address(ref));
  } else if (action === 'restock') {
    store.restock(ref, Number(count));
    console.table(store.stock());
  } else if (['preparing', 'sent', 'cancelled', 'refunded'].includes(action)) {
    const parcel = action === 'sent' && count ? {carrier:count,tracking} : null;
    console.log(store.transition(ref,action,null,parcel));
  }
  else throw Error('Utilisez list, stock, show, restock, preparing, sent [transporteur suivi], refunded ou cancelled.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  store.close();
}
