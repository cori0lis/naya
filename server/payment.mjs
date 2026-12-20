import Stripe from 'stripe';
import { byId } from '../assets/js/catalog.mjs';
import { receipt, ShopError } from './store.mjs';

export function testProvider(env) {
  if (!env.NAYA_PAYMENT || env.NAYA_PAYMENT === 'local') return null;
  if (env.NAYA_PAYMENT !== 'stripe-test' || !env.STRIPE_SECRET_KEY?.startsWith('sk_test_') ||
      !env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) throw Error('Only Stripe sandbox credentials are accepted.');
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 1, timeout: 8000 });
  return {
    sessions: stripe.checkout.sessions,
    verify: (body, signature) => stripe.webhooks.constructEvent(body, signature, env.STRIPE_WEBHOOK_SECRET),
  };
}
export function reconcile(store, session) {
  if (session.status === 'expired') return store.transition(session.client_reference_id, 'cancelled', session);
  if (session.status === 'complete' && session.payment_status === 'paid')
    return store.transition(session.client_reference_id, 'paid', session);
}
export function webhook(store, service, body, signature) {
  let event;
  try { event = service.verify(body, signature); }
  catch { throw new ShopError('Signature invalide.'); }
  if (event.livemode !== false) throw new ShopError('Test uniquement.');
  if (['checkout.session.completed', 'checkout.session.expired'].includes(event.type)) {
    reconcile(store, event.data.object);
  }
}
export async function payment(store, service, row, origin, resume = false) {
  if (row.state !== 'pending') return receipt(row);
  if (!service) throw new ShopError('Paiement test indisponible.', 503);
  if (!row.session && !resume) return receipt(row);
  const items = JSON.parse(row.items);
  const { shipping } = JSON.parse(row.totals);
  const sessions = service.sessions;
  const line = (name, unit_amount, quantity) => ({
    quantity, price_data: { currency: 'eur', product_data: { name }, unit_amount },
  });
  const lines = items.map(({id, quantity, unit}) => line(byId(id).name + ' · ' + byId(id).animal, unit, quantity));
  if (shipping) lines.push(line('Livraison en France métropolitaine', shipping, 1));
  // Identical retries use the original reference, parameters and deadline.
  const params = {
    client_reference_id: row.ref, mode: 'payment', locale: 'fr', payment_method_types: ['card'],
    success_url: origin + '/#suivi', cancel_url: origin + '/#suivi',
    expires_at: Math.floor(row.created / 1000) + 3600,
    customer_email: JSON.parse(row.destination).email, line_items: lines,
  };
  let session;
  try {
    session = row.session ? await sessions.retrieve(row.session) :
      await sessions.create(params, { idempotencyKey: row.ref });
  } catch {
    // An ambiguous network failure must not create a second reservation.
    throw new ShopError('Paiement en attente. Réessayez depuis le suivi de commande.', 503);
  }
  if (!session.id?.startsWith('cs_test_') || session.livemode !== false ||
      session.client_reference_id !== row.ref || session.currency !== 'eur' ||
      session.amount_total !== JSON.parse(row.totals).total) throw new ShopError('Session de test incorrecte.', 502);
  store.setSession(row.ref, session.id);
  const completed = reconcile(store, session);
  if (completed) return completed;
  return { ...receipt(row), ...(resume && session.url?.startsWith('https://checkout.stripe.com/') && {url:session.url}) };
}

export async function cancelPayment(store, service, row) {
  if (row.state !== 'pending') return receipt(row);
  if (!row.session && store.cancelUnlinked(row.token)) return receipt(store.lookup(row.token));
  const current = store.lookup(row.token);
  if (current.state !== 'pending') return receipt(current);
  if (!service) throw new ShopError('Paiement test indisponible.',503);
  // A payment may finish during cancellation. Trust only a verified final status.
  let session;
  try {
    session = await service.sessions.expire(current.session);
  } catch {
    session = await service.sessions.retrieve(current.session);
  }
  if (session.id !== current.session || session.client_reference_id !== current.ref)
    throw new ShopError('Session de test incorrecte.',502);
  const result = reconcile(store,session);
  if (!result) throw new ShopError('Vérifiez le suivi avant de réessayer.',503);
  return result;
}
