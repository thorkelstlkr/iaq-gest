// Extensions: mòduls opcionals que no formen part del programa i s'instal·len a part.
//
// Una extensió és un paquet «.iaqext» (un JSON amb el manifest i els fitxers en base64) que s'instal·la
// des de Configuració → Extensions i es desa a <carpeta de dades>/extensions/<id>/:
//
//   manifest.json   id, nom, versió, descripció, mòdul de permisos i entrades del menú
//   servidor.mjs    (opcional) export function registra(ctx): hi afegeix les seves taules i rutes
//   ui/…            (opcional) pàgines que el programa mostra dins la seva finestra
//
// L'API de cada extensió viu a /api/ext/<id>/… (amb la sessió i els permisos del mòdul que declara)
// i la interfície a /ext/<id>/…. Desinstal·lar-la n'esborra els fitxers però no les dades de la base
// de dades, de manera que si es torna a instal·lar es recupera tot.

import express from 'express';
import type { NextFunction, Request, Response, Router } from 'express';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pot } from '../shared/permisos.ts';
import type { Modul } from '../shared/permisos.ts';
import { afegeixColumna, all, db, get, getConfig, run, setConfig, tx } from './db.ts';
import { HttpError } from './util.ts';
import { autor, permet, usuariDe } from './routes/auth.ts';
import { versioApp } from './copies.ts';

export type Text3 = { ca: string; es?: string; en?: string };

export interface EntradaMenu {
  /** Grup del menú lateral on va (persones, activitats, economia, govern, sistema); si no, «Extensions». */
  grup?: string;
  text: Text3;
  /** Pàgina de la carpeta ui/ que s'obre (per defecte index.html). */
  pagina?: string;
}

export interface Manifest {
  id: string;
  nom: Text3;
  versio: string;
  descripcio?: Text3;
  autor?: string;
  web?: string;
  /** Versió mínima del programa. */
  iaq_min?: string;
  /** Mòdul de permisos que cal tenir per fer-la servir (shared/permisos.ts). */
  modul: Modul;
  /** Mòduls que, a més, la poden consultar (només lectura). */
  lectura?: Modul[];
  servidor?: string;
  menu?: EntradaMenu[];
}

export interface Paquet {
  format: 'iaq-extensio';
  manifest: Manifest;
  fitxers: Record<string, string>;
}

/** El que rep la funció registra() del servidor de cada extensió. */
export interface ContextExtensio {
  manifest: Manifest;
  router: Router;
  db: typeof db;
  all: typeof all;
  get: typeof get;
  run: typeof run;
  tx: typeof tx;
  afegeixColumna: typeof afegeixColumna;
  getConfig: (clau: string) => string | null;
  setConfig: (clau: string, valor: string) => void;
  express: typeof express;
  HttpError: typeof HttpError;
  autor: typeof autor;
  usuariDe: typeof usuariDe;
  /** Si l'usuari de la petició té accés a un mòdul (per amagar dades personals, per exemple). */
  pot: (req: Request, modul: Modul) => boolean;
  /** Carpeta de l'extensió (manifest, fitxers del paquet). */
  carpeta: string;
}

interface Carregada {
  manifest: Manifest;
  carpeta: string;
  activa: boolean;
  router: Router | null;
  error: string | null;
  estatica: ReturnType<typeof express.static> | null;
}

const MODULS: Modul[] = ['socis', 'economia', 'activitats', 'web', 'informes', 'config', 'usuaris'];
const ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
const MIDA_MAXIMA = 60 * 1024 * 1024;

const carregades = new Map<string, Carregada>();

/** Carpeta on es desen les extensions instal·lades (al costat de la base de dades). */
export const carpetaExtensions = () => process.env.IAQ_EXTENSIONS ?? join(dirDeDades(), 'extensions');
const dirDeDades = () => dirname(resolve(process.env.DB_PATH ?? 'data/iaraque.db'));

const clauActiva = (id: string) => `extensio_${id}_desactivada`;

// ---------- Validació ----------

/** Compara versions «x.y.z». */
export function comparaVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

const esText3 = (v: unknown): v is Text3 => Boolean(v && typeof v === 'object' && typeof (v as Text3).ca === 'string' && (v as Text3).ca.trim());

/** Comprova el manifest i torna l'error, o null si és correcte. */
export function errorManifest(m: unknown, versio: string | null = versioApp()): string | null {
  if (!m || typeof m !== 'object') return "El paquet no té manifest.";
  const x = m as Manifest;
  if (typeof x.id !== 'string' || !ID.test(x.id)) return "L'identificador de l'extensió no és vàlid.";
  if (!esText3(x.nom)) return "L'extensió no té nom.";
  if (typeof x.versio !== 'string' || !/^\d+(\.\d+){0,3}$/.test(x.versio)) return "La versió de l'extensió no és vàlida.";
  if (!MODULS.includes(x.modul)) return "El mòdul de permisos de l'extensió no és vàlid.";
  if (x.lectura !== undefined && (!Array.isArray(x.lectura) || x.lectura.some((l) => !MODULS.includes(l)))) return "Els mòduls de lectura de l'extensió no són vàlids.";
  if (x.servidor !== undefined && (typeof x.servidor !== 'string' || !camiSegur(x.servidor) || !/\.m?js$/.test(x.servidor)))
    return "El fitxer del servidor de l'extensió no és vàlid.";
  if (x.menu !== undefined && (!Array.isArray(x.menu) || x.menu.some((e) => !esText3(e?.text) || (e.pagina !== undefined && !camiSegur(e.pagina)))))
    return "Les entrades de menú de l'extensió no són vàlides.";
  if (x.iaq_min && versio && comparaVersions(versio, x.iaq_min) < 0) return `Aquesta extensió necessita la versió ${x.iaq_min} del programa o una de posterior.`;
  return null;
}

/** Camí relatiu sense «..», ni arrels, ni caràcters estranys. */
export function camiSegur(cami: string): boolean {
  if (!cami || cami.length > 200 || cami.startsWith('/') || cami.includes('\\') || cami.includes('\0')) return false;
  return cami.split('/').every((p) => p !== '' && p !== '.' && p !== '..' && !/[:*?"<>|]/.test(p));
}

/** Comprova un paquet sencer i en torna el manifest. */
export function validaPaquet(p: unknown): Manifest {
  const paquet = p as Paquet;
  if (!paquet || paquet.format !== 'iaq-extensio' || typeof paquet.fitxers !== 'object' || !paquet.fitxers)
    throw new HttpError(400, "Aquest fitxer no és una extensió del programa (.iaqext).");
  const error = errorManifest(paquet.manifest);
  if (error) throw new HttpError(400, error);
  for (const [cami, contingut] of Object.entries(paquet.fitxers)) {
    if (!camiSegur(cami) || cami === 'manifest.json') throw new HttpError(400, `El paquet conté un fitxer no permès: ${cami}`);
    if (typeof contingut !== 'string') throw new HttpError(400, `El fitxer ${cami} del paquet no és vàlid.`);
  }
  const m = paquet.manifest;
  if (m.servidor && !(m.servidor in paquet.fitxers)) throw new HttpError(400, `Al paquet hi falta el fitxer ${m.servidor}.`);
  return m;
}

// ---------- Càrrega ----------

function llegeixManifest(carpeta: string): Manifest | null {
  try {
    return JSON.parse(readFileSync(join(carpeta, 'manifest.json'), 'utf8')) as Manifest;
  } catch {
    return null;
  }
}

async function carrega(carpeta: string): Promise<Carregada | null> {
  const manifest = llegeixManifest(carpeta);
  if (!manifest || !ID.test(String(manifest.id))) return null;
  const c: Carregada = { manifest, carpeta, activa: getConfig(clauActiva(manifest.id)) !== '1', router: null, error: null, estatica: null };
  const error = errorManifest(manifest);
  if (error) c.error = error;
  else if (c.activa) {
    if (existsSync(join(carpeta, 'ui'))) c.estatica = express.static(join(carpeta, 'ui'), { index: 'index.html', fallthrough: false });
    if (manifest.servidor) {
      try {
        const fitxer = join(carpeta, manifest.servidor);
        // La data al final de l'adreça fa que, en reinstal·lar-la, es carregui el codi nou.
        const mod = (await import(`${pathToFileURL(fitxer).href}?v=${statSync(fitxer).mtimeMs}`)) as { registra?: (ctx: ContextExtensio) => unknown };
        if (typeof mod.registra !== 'function') throw new Error(`${manifest.servidor} no exporta cap funció registra().`);
        const router = express.Router();
        await mod.registra({
          manifest, router, db, all, get, run, tx, afegeixColumna, express, HttpError, autor, usuariDe, carpeta,
          pot: (req, modul) => pot(usuariDe(req)?.rol, modul),
          getConfig: (clau) => getConfig(`ext_${manifest.id}_${clau}`),
          setConfig: (clau, valor) => setConfig(`ext_${manifest.id}_${clau}`, valor),
        });
        c.router = router;
      } catch (e) {
        c.error = e instanceof Error ? e.message : String(e);
        console.error(`Extensió ${manifest.id}:`, e);
      }
    }
  }
  carregades.set(manifest.id, c);
  return c;
}

/** Carrega totes les extensions instal·lades. Una que falla no impedeix que el programa s'obri. */
export async function carregaExtensions() {
  const dir = carpetaExtensions();
  if (!existsSync(dir)) return;
  for (const nom of readdirSync(dir)) {
    if (nom.startsWith('.')) continue;
    const carpeta = join(dir, nom);
    if (statSync(carpeta).isDirectory()) await carrega(carpeta);
  }
  if (carregades.size) console.log(`Extensions: ${[...carregades.keys()].join(', ')}`);
}

// ---------- Instal·lació ----------

export async function installa(p: unknown): Promise<Carregada> {
  const manifest = validaPaquet(p);
  const paquet = p as Paquet;
  const dir = carpetaExtensions();
  mkdirSync(dir, { recursive: true });
  const nova = join(dir, `.${manifest.id}-${Date.now()}`);
  mkdirSync(nova);
  try {
    writeFileSync(join(nova, 'manifest.json'), JSON.stringify(manifest, null, 2));
    for (const [cami, contingut] of Object.entries(paquet.fitxers)) {
      const desti = resolve(nova, ...cami.split('/'));
      if (!desti.startsWith(nova + sep)) throw new HttpError(400, `El paquet conté un fitxer no permès: ${cami}`);
      mkdirSync(dirname(desti), { recursive: true });
      writeFileSync(desti, Buffer.from(contingut, 'base64'));
    }
  } catch (e) {
    rmSync(nova, { recursive: true, force: true });
    throw e;
  }
  const carpeta = join(dir, manifest.id);
  rmSync(carpeta, { recursive: true, force: true });
  renameSync(nova, carpeta);
  carregades.delete(manifest.id);
  const c = await carrega(carpeta);
  return c!;
}

export function desinstalla(id: string) {
  const c = carregades.get(id);
  if (!c) throw new HttpError(404, "Aquesta extensió no està instal·lada.");
  rmSync(c.carpeta, { recursive: true, force: true });
  carregades.delete(id);
}

async function activa(id: string, si: boolean) {
  const c = carregades.get(id);
  if (!c) throw new HttpError(404, "Aquesta extensió no està instal·lada.");
  setConfig(clauActiva(id), si ? '0' : '1');
  carregades.delete(id);
  return carrega(c.carpeta);
}

// ---------- Rutes ----------

const resum = (c: Carregada) => ({
  id: c.manifest.id,
  nom: c.manifest.nom,
  versio: c.manifest.versio,
  descripcio: c.manifest.descripcio ?? null,
  autor: c.manifest.autor ?? null,
  web: c.manifest.web ?? null,
  modul: c.manifest.modul,
  lectura: c.manifest.lectura ?? [],
  menu: c.activa && !c.error ? (c.manifest.menu ?? []) : [],
  activa: c.activa,
  error: c.error,
});

/** /api/extensions: llista (tothom, per muntar el menú) i gestió (només configuració). */
export const extensionsRouter = express.Router();

extensionsRouter.get('/', (_req, res) => {
  res.json([...carregades.values()].map(resum).sort((a, b) => a.nom.ca.localeCompare(b.nom.ca)));
});

const nomesConfig = permet('config');

extensionsRouter.post('/', nomesConfig, async (req, res) => {
  const c = await installa(req.body);
  res.status(201).json(resum(c));
});

extensionsRouter.put('/:id/activa', nomesConfig, async (req, res) => {
  const c = await activa(String(req.params.id), Boolean(req.body?.activa));
  res.json(c ? resum(c) : null);
});

extensionsRouter.delete('/:id', nomesConfig, (req, res) => {
  desinstalla(String(req.params.id));
  res.status(204).end();
});

/** El paquet pot fer uns quants MB: es llegeix abans del límit general de 2 MB. */
export const llegeixPaquet = express.json({ limit: MIDA_MAXIMA });

/** /api/ext/:id/… → l'API de l'extensió, amb els permisos del mòdul que declara. */
export function apiExtensions(req: Request, res: Response, next: NextFunction) {
  const c = carregades.get(String(req.params.id));
  if (!c?.router) {
    res.status(404).json({ error: "Aquesta extensió no està instal·lada o està desactivada." });
    return;
  }
  permet(c.manifest.modul, c.manifest.lectura ?? [])(req, res, () => c.router!(req, res, next));
}

/** /ext/:id/… → els fitxers de la interfície de l'extensió (les dades sempre passen per l'API). */
export function uiExtensions(req: Request, res: Response, next: NextFunction) {
  const c = carregades.get(String(req.params.id));
  if (!c?.estatica) {
    next();
    return;
  }
  c.estatica(req, res, next);
}
