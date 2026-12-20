import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { BlockList } from 'node:net';
import { pathToFileURL } from 'node:url';
import { disposableShop } from './http.mjs';

const lifetime = 30 * 60 * 1000;
const privateRanges = [['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16]];

function subnet(address) {
  const block = new BlockList();
  if (address === '127.0.0.1') {
    block.addAddress(address);
    return block;
  }
  const adapter = Object.values(networkInterfaces()).flat()
    .find(i => i.family === 'IPv4' && !i.internal && i.address === address);
  const prefix = Number(adapter?.cidr?.split('/')[1]);
  for (const [ip,bits] of privateRanges) {
    const range = new BlockList();
    range.addSubnet(ip,bits);
    if (prefix >= bits && range.check(address)) {
      block.addSubnet(address,prefix);
      return block;
    }
  }
  throw new Error('Choisissez l’adresse IPv4 privée de votre réseau Wi-Fi.');
}

// One invitation, one browser, one short-lived in-memory shop.
export async function preview(address, duration = lifetime) {
  const network = subnet(address);
  if (!Number.isInteger(duration) || duration <= 0 || duration > lifetime)
    throw new Error('Durée incorrecte.');
  const invitation = '/invite/' + randomBytes(24).toString('hex');
  const cookie = 'naya_preview=' + randomBytes(32).toString('hex');
  const until = Date.now() + duration;
  let client;
  const server = disposableShop((req,res) => {
    const ip = req.socket.remoteAddress;
    if (Date.now() < until && network.check(ip)) {
      if (!client && req.method === 'GET' && req.url === invitation) {
        client = ip;
        res.writeHead(303, {location:'/', 'set-cookie':cookie +
          '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + Math.ceil(duration/1000)});
        res.end();
        return false;
      }
      if (client === ip && req.headers.cookie?.split(/;\s*/).includes(cookie)) return true;
    }
    res.writeHead(403,{'content-type':'text/plain; charset=utf-8'});
    res.end('Invitation indisponible. Relancez l’essai sur le Mac.');
    return false;
  });
  const stop = () => {
    server.close();
    server.closeAllConnections();
  };
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,address,resolve);
  });
  const timer = setTimeout(stop,duration);
  server.once('close',()=>clearTimeout(timer));
  return {server,stop,url:'http://' + address + ':' + server.address().port + invitation};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {url,stop} = await preview(process.argv[2]);
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  console.log(url);
}
