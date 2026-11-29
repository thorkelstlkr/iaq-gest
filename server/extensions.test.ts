// Extensions: validació dels paquets, instal·lació, API pròpia amb permisos, desactivació i desinstal·lació.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';

const dir = mkdtempSync(join(tmpdir(), 'extensions-'));
process.env.DB_PATH = join(dir, 'prova.db');
process.env.IAQ_EXTENSIONS = join(dir, 'extensions');

type Ext = typeof import('./extensions.ts');
let E: Ext;
let server: Server;
let base = '';
let rol = 'admin';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

const SERVIDOR = `
export function registra({ router, db, run, all }) {
  db.exec('CREATE TABLE IF NOT EXISTS ext_prova (id INTEGER PRIMARY KEY, nom TEXT)');
  router.get('/elements', (_req, res) => res.json(all('SELECT * FROM ext_prova')));
  router.post('/elements', (req, res) => { run('INSERT INTO ext_prova (nom) VALUES (?)', req.body.nom); res.status(201).json({ ok: true }); });
}`;

const paquet = (extra: Record<string, unknown> = {}) => ({
  format: 'iaq-extensio',
  manifest: {
    id: 'prova',
    nom: { ca: 'Prova', es: 'Prueba' },
    versio: '1.0.0',
    modul: 'activitats',
    servidor: 'servidor.mjs',
    menu: [{ grup: 'activitats', text: { ca: 'Prova' } }],
    ...extra,
  },
  fitxers: { 'servidor.mjs': b64(SERVIDOR), 'ui/index.html': b64('<!doctype html><p>Hola</p>') },
});

async function crida(metode: string, cami: string, cos?: unknown) {
  const r = await fetch(base + cami, {
    method: metode,
    headers: cos === undefined ? {} : { 'Content-Type': 'application/json' },
    body: cos === undefined ? undefined : JSON.stringify(cos),
  });
  const text = await r.text();
  let dades: unknown = text;
  try {
    dades = JSON.parse(text);
  } catch {
    /* text */
  }
  return { status: r.status, dades: dades as any };
}

before(async () => {
  E = await import('./extensions.ts');
  const express = (await import('express')).default;
  const { errorHandler } = await import('./util.ts');
  const app = express();
  app.post('/api/extensions', E.llegeixPaquet);
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { usuari: unknown }).usuari = { id: 1, nom: 'Prova', rol };
    next();
  });
  app.use('/api/extensions', E.extensionsRouter);
  app.use('/api/ext/:id', E.apiExtensions);
  app.use('/ext/:id', E.uiExtensions);
  app.use(errorHandler);
  await new Promise<void>((resol) => {
    server = app.listen(0, () => resol());
  });
  const adr = server.address();
  base = `http://127.0.0.1:${typeof adr === 'object' && adr ? adr.port : 0}`;
});

after(async () => {
  server?.close();
  (await import('./db.ts')).db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('valida camins i manifests', () => {
  assert.equal(E.camiSegur('ui/index.html'), true);
  assert.equal(E.camiSegur('../fora.js'), false);
  assert.equal(E.camiSegur('/arrel.js'), false);
  assert.equal(E.camiSegur('ui\\x.js'), false);
  assert.equal(E.camiSegur('C:/x.js'), false);
  assert.equal(E.errorManifest(paquet().manifest, '1.1.0'), null);
  assert.match(E.errorManifest({ ...paquet().manifest, id: 'Mal ID' }, '1.1.0')!, /identificador/);
  assert.match(E.errorManifest({ ...paquet().manifest, modul: 'tot' }, '1.1.0')!, /permisos/);
  assert.match(E.errorManifest({ ...paquet().manifest, iaq_min: '2.0.0' }, '1.1.0')!, /2\.0\.0/);
  assert.equal(E.comparaVersions('1.10.0', '1.9.3'), 1);
  assert.throws(() => E.validaPaquet({ ...paquet(), fitxers: { '../x.mjs': '' } }), /no permès/);
});

test('instal·la, fa servir, desactiva i desinstal·la una extensió', async () => {
  const ins = await crida('POST', '/api/extensions', paquet());
  assert.equal(ins.status, 201, JSON.stringify(ins.dades));
  assert.equal(ins.dades.error, null);
  assert.equal(ins.dades.menu.length, 1);

  assert.equal((await crida('POST', '/api/ext/prova/elements', { nom: 'disc' })).status, 201);
  assert.deepEqual((await crida('GET', '/api/ext/prova/elements')).dades, [{ id: 1, nom: 'disc' }]);
  assert.match((await crida('GET', '/ext/prova/')).dades, /Hola/);

  // Un perfil sense el mòdul de l'extensió no hi pot entrar.
  rol = 'tresoreria';
  assert.equal((await crida('GET', '/api/ext/prova/elements')).status, 403);
  assert.equal((await crida('POST', '/api/extensions', paquet())).status, 403);
  rol = 'admin';

  const des = await crida('PUT', '/api/extensions/prova/activa', { activa: false });
  assert.equal(des.dades.activa, false);
  assert.equal((await crida('GET', '/api/ext/prova/elements')).status, 404);
  await crida('PUT', '/api/extensions/prova/activa', { activa: true });

  // Reinstal·lar (una versió nova) conserva les dades.
  await crida('POST', '/api/extensions', paquet({ versio: '1.0.1' }));
  assert.equal((await crida('GET', '/api/ext/prova/elements')).dades.length, 1);

  assert.equal((await crida('DELETE', '/api/extensions/prova')).status, 204);
  assert.equal(existsSync(join(process.env.IAQ_EXTENSIONS!, 'prova')), false);
  assert.deepEqual((await crida('GET', '/api/extensions')).dades, []);
});

test('rebutja paquets que no són extensions', async () => {
  assert.equal((await crida('POST', '/api/extensions', { hola: 1 })).status, 400);
  assert.equal((await crida('POST', '/api/extensions', paquet({ servidor: 'falta.mjs' }))).status, 400);
});
