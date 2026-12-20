import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { open, readFile } from 'node:fs/promises';
import { sampleContact, validToken } from '../assets/js/catalog.mjs';
import { openStore, ShopError } from './store.mjs';
import { payment, webhook, cancelPayment } from './payment.mjs';
import { render } from './render.mjs';

const types = { svg:'image/svg+xml', webp:'image/webp', avif:'image/avif', jpeg:'image/jpeg',
  ico:'image/x-icon', woff2:'font/woff2', css:'text/css', js:'text/javascript', mjs:'text/javascript', txt:'text/plain' };

async function payload(req, limit) {
  const buffers = [];
  let length = 0;
  for await (const part of req) {
    length += part.length;
    if (length > limit) throw new ShopError('Requête trop longue.', 413);
    buffers.push(part);
  }
  return Buffer.concat(buffers);
}
function decode(raw) {
  let value;
  try { value = JSON.parse(raw.toString()); } catch {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ShopError('Requête invalide.');
  return value;
}

function manage(store, action) {
  const { op, reference, id, stock, expectedStock } = action ?? {};
  if (op === 'detail' && typeof reference === 'string') return store.detail(reference);
  if (op === 'overview') return { ...store.page(action.query), stock:store.stock() };
  if (op === 'inventory') store.adjust(id,stock,expectedStock);
  else if (['preparing','sent','cancelled','refunded'].includes(op) &&
      typeof reference === 'string' && typeof action.expectedState === 'string')
    store.transition(reference,op,null,action.parcel ?? null,action.expectedState);
  else throw new ShopError('Action inconnue.');
  return {updated:true};
}

export function app(store, stripe = null, managerKey = null) {
  return shop(store, stripe, managerKey, null);
}

export function disposableShop(gate) {
  if (typeof gate !== 'function') throw new TypeError('Access check required');
  const store = openStore(':memory:');
  const server = shop(store, null, null, gate);
  server.once('close', () => store.close());
  return server;
}

function shop(store, stripe, managerKey, gate) {
  let attempts = [];
  const server = createServer(async (req, res) => {
    res.setHeader('content-security-policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'");
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-robots-tag', 'noindex');
    const send = (code, type, value) => {
      res.writeHead(code, { 'content-type': type });
      res.end(value);
    };
    const json = (value, code=200) => send(code, 'application/json; charset=utf-8', JSON.stringify(value));
    try {
      const host = (gate ? server.address().address : '127.0.0.1') + ':' + server.address().port;
      const origin = 'http://' + host;
      if (req.headers.host !== host) throw new ShopError('Hôte incorrect.', 403);
      const path = new URL(req.url, origin).pathname;
      if (gate && !gate(req,res)) return;
      if (req.method === 'POST') {
        if (path === '/api/stripe' && stripe) {
          webhook(store, stripe, await payload(req, 131072), req.headers['stripe-signature']);
          return json({ received:true });
        }
        if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json')
          throw new ShopError('Origine ou format incorrect.', 403);
        if (path === '/api/manage' && managerKey) {
          const key = Buffer.from('Bearer ' + managerKey);
          const auth = Buffer.from(req.headers.authorization ?? '');
          if (key.length !== auth.length || !timingSafeEqual(auth,key)) throw new ShopError('Lien de gestion invalide.',403);
          return json(manage(store,decode(await payload(req,1024))));
        }
        if (path === '/api/history') return json(store.history(decode(await payload(req,1024)).tokens));
        if (!['/api/checkout','/api/status','/api/resume','/api/cancel'].includes(path)) throw new ShopError('Page introuvable.',404);
        const body = decode(await payload(req, 8192));
        if (!validToken(body.token)) throw new ShopError('Requête invalide.');
        if (path === '/api/checkout') {
          if (gate) {
            if ('contact' in body) throw new ShopError('Coordonnées désactivées pour cet essai.');
            body.contact = sampleContact;
          }
          attempts = attempts.filter(time => time > Date.now() - 60000);
          if (attempts.length >= 25) throw new ShopError('Patientez une minute avant de réessayer.', 429);
          attempts.push(Date.now());
          const order = store.reserve(body, stripe ? 'stripe' : 'local');
          return json(await payment(store, stripe, order, origin, true));
        }
        const order = store.lookup(body.token);
        if (!order) throw new ShopError('Commande introuvable.',404);
        if (path === '/api/cancel') return json(await cancelPayment(store,stripe,order));
        return json(await payment(store, stripe, order, origin, path === '/api/resume'));
      }
      if (!['GET','HEAD'].includes(req.method)) throw new ShopError('Méthode refusée.',405);
      if (path === '/api/store') return json({ stock:store.stock(), stripe:Boolean(stripe),
        previewToken:gate ? randomUUID() : undefined });
      if (path === '/gestion' && managerKey)
        return send(200,'text/html; charset=utf-8',await readFile(new URL('./manage.html',import.meta.url)));
      if (path === '/lettre.html') {
        return send(200, 'text/html; charset=utf-8', await readFile(new URL('../lettre.html', import.meta.url)));
      }
      if (path === '/robots.txt' || path === '/favicon.ico' ||
          /^\/assets\/(css|js|fonts|img|shop)\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(path)) {
        const mime = types[path.split('.').at(-1)];
        if (mime) {
          const file = await open(new URL('..' + path, import.meta.url),'r');
          try {
            const info = await file.stat({bigint:true});
            const tag = `W/"${info.ino}-${info.size}-${info.mtimeNs}-${info.ctimeNs}"`;
            res.setHeader('cache-control', 'private, max-age=0, must-revalidate');
            res.setHeader('etag',tag);
            const tags = req.headers['if-none-match']?.split(',').map(s=>s.trim().replace(/^W\//,'')) ?? [];
            if (tags.includes('*') || tags.includes(tag.slice(2))) return send(304,mime);
            const data = req.method === 'HEAD' ? undefined : await file.readFile();
            res.setHeader('content-length',String(data?.length ?? info.size));
            return send(200,mime,data);
          } finally { await file.close(); }
        }
      }
      const page = render(path, store.stock(), Boolean(stripe));
      if (page) return send(200, 'text/html; charset=utf-8', gate ? page.replace('<body>', '<body data-preview>') : page);
      return send(404, 'text/html; charset=utf-8','<!doctype html><html lang="fr"><title>Introuvable · Naya</title><h1>Page introuvable</h1><a href="/">Retour à la boutique</a></html>');
    } catch (e) {
      res.removeHeader('etag');
      res.setHeader('cache-control', 'no-store');
      if (e instanceof ShopError) return json({ error:e.message }, e.status);
      if (e.code === 'ENOENT') return json({ error:'Fichier introuvable.' },404);
      json({ error:'Service indisponible. Vérifiez le suivi avant de réessayer.' },500);
    }
  });
  return server;
}
