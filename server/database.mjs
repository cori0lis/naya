import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {
  chmodSync, closeSync, copyFileSync, createReadStream, constants, fsyncSync, lstatSync, linkSync, mkdirSync, openSync,
  readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultFile } from './store.mjs';

const project = realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const database = 'shop.sqlite', manifest = 'shop.sqlite.sha256';

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function regular(file) {
  if (!lstatSync(file).isFile()) throw Error('Fichier ordinaire requis.');
  return file;
}
function inspect(file) {
  const db = new DatabaseSync(regular(file), {readOnly:true});
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get()) throw Error('Base incorrecte.');
    // Accept existing installations before their first outbox migration.
    db.prepare('SELECT id,stock FROM inventory LIMIT 0').all();
    db.prepare('SELECT token,ref,created,provider,items,totals,destination,state,session FROM orders LIMIT 0').all();
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='outbox'").get()) {
      db.prepare('SELECT parcel FROM orders LIMIT 0').all();
      db.prepare('SELECT id,ref,kind,created,due,lease,attempts,completed FROM outbox LIMIT 0').all();
    }
  } finally {
    db.close();
  }
}
function snapshot(file, temp) {
  const db = new DatabaseSync(regular(file), {readOnly:true});
  try {
    // SQLite takes a consistent snapshot including committed WAL pages.
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000');
    db.prepare('VACUUM INTO ?').run(temp);
  } finally {
    db.close();
  }
}

async function main([action,source,destination,...rest]) {
  const backup = action === 'backup' && source && destination === undefined;
  const restore = action === 'restore' && source && destination;
  if ((!backup && !restore) || rest.length) throw Error('Commande incorrecte.');
  const directory = resolve(backup ? source : destination);
  const parent = relative(project,realpathSync(dirname(directory)));
  if (parent !== '..' && !parent.startsWith('..' + sep)) throw Error('Choisissez un dossier hors du dépôt.');
  // Never reuse a directory. This also prevents a stale SQLite journal being replayed.
  mkdirSync(directory,{mode:0o700});
  const temp = join(directory,'.snapshot');
  const checksum = join(directory,manifest);
  try {
    if (backup) {
      closeSync(openSync(temp,'wx',0o600));
      snapshot(defaultFile(),temp);
      inspect(temp);
      writeFileSync(checksum,await digest(temp)+'\n',{flag:'wx',mode:0o600,flush:true});
    } else {
      const expected = readFileSync(regular(join(source,manifest)),'utf8').trim();
      copyFileSync(regular(join(source,database)),temp,constants.COPYFILE_EXCL);
      chmodSync(temp,0o600);
      if (!/^[0-9a-f]{64}$/.test(expected) || await digest(temp) !== expected)
        throw Error('Sauvegarde altérée.');
      inspect(temp);
    }
    const descriptor = openSync(temp,'r+');
    try { fsyncSync(descriptor); }
    finally { closeSync(descriptor); }
    linkSync(temp,join(directory,database));
    unlinkSync(temp);
  } catch (error) {
    for (const file of [temp,checksum]) {
      try { unlinkSync(file); } catch {}
    }
    try { rmdirSync(directory); } catch {}
    throw error;
  }
  console.log(backup ? 'Sauvegarde vérifiée.' : 'Restauration vérifiée.');
}

process.umask(0o077);
try { await main(process.argv.slice(2)); }
catch {
  console.error('Opération impossible. Vérifiez la source, la somme de contrôle et le nouveau dossier hors du dépôt.');
  process.exitCode = 1;
}
