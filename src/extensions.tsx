// Extensions: mòduls opcionals instal·lats a part (vegeu server/extensions.ts).
// El menú n'afegeix les entrades i cada pàgina s'obre dins un marc amb l'aspecte del programa.
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Modul } from '../shared/permisos';
import { api } from './api';
import { DEMO } from './mode';
import { idioma, t } from './i18n';
import { Carregant } from './components/ui';

export type Text3 = { ca: string; es?: string; en?: string };

export interface Extensio {
  id: string;
  nom: Text3;
  versio: string;
  descripcio: Text3 | null;
  autor: string | null;
  web: string | null;
  modul: Modul;
  lectura: Modul[];
  menu: { grup?: string; text: Text3; pagina?: string }[];
  activa: boolean;
  error: string | null;
}

/** Text en l'idioma de la interfície (o en català si no hi és). */
export const textDe = (t3: Text3 | null | undefined) => (t3 ? (t3[idioma()] ?? t3.ca) : '');

/** Adreça de la pàgina del programa que mostra una entrada del menú d'una extensió. */
export const camiExtensio = (id: string, pagina?: string) => `/extensions/${id}${pagina && pagina !== 'index.html' ? `/${pagina}` : ''}`;

let memoria: Promise<Extensio[]> | null = null;

/** Extensions instal·lades. Es demanen una vegada; `torna()` les torna a llegir (després d'instal·lar-ne). */
export function useExtensions() {
  const [llista, setLlista] = useState<Extensio[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (DEMO) return;
    let viu = true;
    memoria ??= api.get<Extensio[]>('/extensions').catch(() => []);
    void memoria.then((l) => viu && setLlista(l));
    return () => {
      viu = false;
    };
  }, [tick]);
  const torna = () => {
    memoria = null;
    setTick((x) => x + 1);
    window.dispatchEvent(new Event('extensions-canviades'));
  };
  useEffect(() => {
    const f = () => {
      memoria = null;
      setTick((x) => x + 1);
    };
    window.addEventListener('extensions-canviades', f);
    return () => window.removeEventListener('extensions-canviades', f);
  }, []);
  return { extensions: llista, torna };
}

/**
 * Pàgina d'una extensió: un marc del mateix origen que carrega /ext/<id>/<pàgina>. La pàgina pot
 * incloure /iaq-extensio.js, que hi copia els estils del programa, ajusta l'alçada del marc i dona
 * una petita API (IAQ.api, IAQ.idioma…).
 */
export function PaginaExtensio({ extensions }: { extensions: Extensio[] }) {
  const { id = '', '*': resta = '' } = useParams();
  const marc = useRef<HTMLIFrameElement>(null);
  const ext = extensions.find((e) => e.id === id);
  if (!ext) return <Carregant />;
  const pagina = resta || ext.menu[0]?.pagina || 'index.html';
  return (
    <iframe
      ref={marc}
      key={`${id}/${pagina}`}
      className="marc-extensio"
      title={textDe(ext.nom)}
      src={`/ext/${encodeURIComponent(id)}/${pagina.split('/').map(encodeURIComponent).join('/')}?idioma=${idioma()}`}
    />
  );
}

export const avisExtensions = () =>
  t("Una extensió és un programa que s'executa amb accés a totes les dades. Instal·leu-ne només de fonts de confiança.");
