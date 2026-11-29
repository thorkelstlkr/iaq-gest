// Configuració → Extensions: instal·lar, activar i desinstal·lar mòduls opcionals (server/extensions.ts).
import { useRef, useState } from 'react';
import { api } from '../../api';
import { avisa, avisaError, confirma } from '../ui';
import { t } from '../../i18n';
import { avisExtensions, textDe, useExtensions } from '../../extensions';
import type { Extensio } from '../../extensions';

export function Extensions() {
  const { extensions, torna } = useExtensions();
  const fitxer = useRef<HTMLInputElement>(null);
  const [fent, setFent] = useState(false);

  async function installa(f: File) {
    setFent(true);
    try {
      let paquet: unknown;
      try {
        paquet = JSON.parse(await f.text());
      } catch {
        throw new Error(t("Aquest fitxer no és una extensió del programa (.iaqext)."));
      }
      const nom = (paquet as { manifest?: { nom?: { ca?: string } } })?.manifest?.nom;
      if (!(await confirma(t("Vols instal·lar l'extensió «{0}»? {1}", textDe(nom as Extensio['nom']) || f.name, avisExtensions())))) return;
      const e = await api.post<Extensio>('/extensions', paquet);
      if (e.error) avisa(t("L'extensió s'ha instal·lat però no s'ha pogut engegar: {0}", e.error), 'error');
      else avisa(t("Extensió instal·lada: {0} {1}", textDe(e.nom), e.versio));
      torna();
    } catch (e) {
      avisaError(e);
    } finally {
      setFent(false);
      if (fitxer.current) fitxer.current.value = '';
    }
  }

  async function canviaActiva(e: Extensio) {
    try {
      await api.put(`/extensions/${e.id}/activa`, { activa: !e.activa });
      torna();
    } catch (err) {
      avisaError(err);
    }
  }

  async function desinstalla(e: Extensio) {
    if (!(await confirma(t("Vols desinstal·lar «{0}»? Se n'esborren els fitxers, però les dades que hagi desat es conserven i es recuperen si la tornes a instal·lar.", textDe(e.nom))))) return;
    try {
      await api.del(`/extensions/${e.id}`);
      avisa(t("Extensió desinstal·lada."));
      torna();
    } catch (err) {
      avisaError(err);
    }
  }

  return (
    <section className="targeta">
      <h2>{t("Extensions")}</h2>
      <p>
        {t("Les extensions són mòduls opcionals que no formen part del programa: cada entitat instal·la només els que li calen (per exemple, un arxiu o un catàleg propi). S'instal·len des d'un fitxer «.iaqext» i afegeixen les seves pàgines al menú.")}
      </p>
      <p className="apagat petit">{avisExtensions()}</p>
      {extensions.length === 0 ? (
        <p className="apagat">{t("No hi ha cap extensió instal·lada.")}</p>
      ) : (
        <ul className="llista-extensions">
          {extensions.map((e) => (
            <li key={e.id}>
              <div>
                <strong>{textDe(e.nom)}</strong> <span className="apagat petit">{e.versio}</span>
                {e.autor && <span className="apagat petit"> · {e.autor}</span>}
                {e.descripcio && <div className="petit">{textDe(e.descripcio)}</div>}
                {!e.activa && <div className="apagat petit">{t("Desactivada")}</div>}
                {e.error && <div className="error petit">{e.error}</div>}
              </div>
              <div className="accions-fila">
                <button type="button" className="boto boto-secundari" onClick={() => canviaActiva(e)}>
                  {e.activa ? t("Desactiva") : t("Activa")}
                </button>
                <button type="button" className="boto boto-perill" onClick={() => desinstalla(e)}>
                  {t("Desinstal·la")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="accions-fila">
        <button type="button" className="boto" disabled={fent} onClick={() => fitxer.current?.click()}>
          {fent ? t("Instal·lant…") : t("Instal·la una extensió…")}
        </button>
        <input
          ref={fitxer}
          type="file"
          accept=".iaqext,application/json"
          hidden
          onChange={(ev) => ev.target.files?.[0] && installa(ev.target.files[0])}
        />
      </div>
    </section>
  );
}
