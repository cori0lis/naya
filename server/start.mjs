import { randomBytes } from 'node:crypto';
import { app } from './http.mjs';
import { openStore } from './store.mjs';
import { testProvider } from './payment.mjs';
process.umask(0o077);
const stripe = testProvider(process.env);
const store = openStore();
store.releaseStale();
const expiry = setInterval(() => store.releaseStale(),60000).unref();
const managerKey = process.argv.includes('--manage') ? randomBytes(32).toString('hex') : null;
const server = app(store, stripe, managerKey);
server.listen(Number(process.env.PORT ?? (managerKey ? 4174 : 4173)), '127.0.0.1', () => {
  if (managerKey) console.log('Gestion privée · Ne partagez pas ce lien · http://127.0.0.1:' + server.address().port + '/gestion#' + managerKey);
  console.log('Naya · ' + (stripe ? 'Stripe test' : 'simulation locale') + ' · http://127.0.0.1:' + server.address().port);
});
server.once('close', () => clearInterval(expiry));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close(() => store.close()));
