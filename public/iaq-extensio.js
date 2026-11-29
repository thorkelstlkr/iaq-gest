// Ajuda per a les pàgines de les extensions d'IAQ Gest (vegeu server/extensions.ts).
// Inclou-la a la pàgina amb <script src="/iaq-extensio.js"></script>. Dins el programa:
//   · copia els estils del programa, perquè la pàgina tingui el mateix aspecte;
//   · ajusta l'alçada del marc al contingut;
//   · window.IAQ.api(mètode, camí, cos) crida l'API de l'extensió (/api/ext/<id>/<camí>);
//   · window.IAQ.idioma ('ca', 'es' o 'en') i IAQ.t({ca, es, en}) per als textos;
//   · IAQ.avisa(text, 'ok'|'error') mostra un avís com els del programa.
(function () {
  const parts = location.pathname.split('/');
  const id = decodeURIComponent(parts[2] || '');
  const params = new URLSearchParams(location.search);
  const idioma = params.get('idioma') || document.documentElement.lang || 'ca';
  document.documentElement.lang = idioma;
  let pare = null;
  try {
    pare = window.parent !== window && window.parent.document ? window.parent : null;
  } catch {
    pare = null;
  }

  if (pare) {
    // Estils del programa (els fitxers compilats i els <style> que hi hagi).
    for (const el of pare.document.querySelectorAll('link[rel="stylesheet"], style')) {
      document.head.prepend(el.cloneNode(true));
    }
    document.documentElement.classList.add('dins-iaq');
    const marc = window.frameElement;
    if (marc) {
      const ajusta = () => {
        marc.style.height = Math.max(document.documentElement.scrollHeight, 200) + 'px';
      };
      new ResizeObserver(ajusta).observe(document.documentElement);
      window.addEventListener('load', ajusta);
    }
  }

  async function api(metode, cami, cos) {
    const res = await fetch('/api/ext/' + encodeURIComponent(id) + (cami.startsWith('/') ? cami : '/' + cami), {
      method: metode,
      headers: Object.assign({ 'X-Idioma': idioma }, cos === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: cos === undefined ? undefined : JSON.stringify(cos),
    });
    if (res.status === 401 && pare) pare.dispatchEvent(new Event('sessio-caducada'));
    if (res.status === 204) return undefined;
    const dades = await res.json().catch(() => null);
    if (!res.ok) throw new Error((dades && dades.error) || 'Error ' + res.status);
    return dades;
  }

  function avisa(text, tipus) {
    if (pare && typeof pare.__iaqAvisa === 'function') pare.__iaqAvisa(String(text), tipus || 'ok');
    else if (tipus === 'error') alert(text);
  }

  window.IAQ = {
    id,
    idioma,
    dinsPrograma: Boolean(pare),
    t: (t3) => (t3 && (t3[idioma] || t3.ca)) || '',
    api,
    get: (cami) => api('GET', cami),
    post: (cami, cos) => api('POST', cami, cos === undefined ? {} : cos),
    put: (cami, cos) => api('PUT', cami, cos),
    del: (cami) => api('DELETE', cami),
    avisa,
    confirma: (text) => (pare && typeof pare.__iaqConfirma === 'function' ? pare.__iaqConfirma(String(text)) : Promise.resolve(confirm(text))),
    /** Obre una pàgina del programa (p. ex. '/socis'). */
    navega: (cami) => (pare ? pare.dispatchEvent(new CustomEvent('iaq-navega', { detail: cami })) : location.assign(cami)),
  };
})();
