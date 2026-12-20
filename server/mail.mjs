import {
  lstatSync, mkdirSync, writeFileSync, readFileSync, linkSync, unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultFile, openStore } from './store.mjs';

function requirePrivate(path, folder=false) {
  const stat = lstatSync(path);
  if (!(folder ? stat.isDirectory() : stat.isFile()) || (stat.mode & 0o077)
      || (process.getuid && stat.uid !== process.getuid())) throw Error('Accès privé requis.');
}

function render({key, created, subject, text}) {
  const word = s => '=?UTF-8?B?' + Buffer.from(s).toString('base64') + '?=';
  const split = subject.indexOf('· ') + 2;
  const lines = [
    'From: Naya <noreply@naya.invalid>',
    'To: acheteur@example.invalid',
    'Date: ' + new Date(created).toUTCString().replace('GMT','+0000'),
    'Message-ID: <' + key + '@naya.invalid>',
    'Subject: ' + word(subject.slice(0,split)),
    ' ' + word(subject.slice(split)),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    ...Buffer.from(text).toString('base64').match(/.{1,76}/g),
    '',
  ];
  return lines.join('\r\n');
}

function preview(directory, message) {
  const target = join(directory, message.key + '.eml');
  const temp = join(directory, '.' + randomUUID());
  const content = render(message);
  try {
    writeFileSync(temp, content, {flag:'wx', mode:0o600, flush:true});
    try {
      // Publish without overwriting. A retry after a crash can see a complete prior file.
      linkSync(temp,target);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      requirePrivate(target);
      if (readFileSync(target,'utf8') !== content) throw Error('Aperçu différent.');
    }
  } finally {
    try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

async function main() {
  const [action='status',extra] = process.argv.slice(2);
  if (!['status','preview'].includes(action) || extra !== undefined)
    throw Error('Utilisez status ou preview.');
  const file = defaultFile();
  requirePrivate(dirname(file),true);
  requirePrivate(file);
  const store = openStore(file);
  try {
    if (action === 'preview') {
      const directory = join(dirname(file),'mail');
      mkdirSync(directory,{recursive:true, mode:0o700});
      requirePrivate(directory,true);
      const result = await store.mail.processBatch(message => preview(directory,message));
      console.log(JSON.stringify(result));
      if (result.failed) process.exitCode = 1;
    }
    console.log(JSON.stringify(store.mail.status()));
  } finally {
    store.close();
  }
}

process.umask(0o077);
try { await main(); }
catch {
  console.error('Aperçus indisponibles. Vérifiez la base privée et la commande status ou preview.');
  process.exitCode = 1;
}
