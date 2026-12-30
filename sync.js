// Conexión con Google Sheets. La clave queda solo en este dispositivo, nunca en el código ni en el respaldo.
const Hoja = (() => {
  const K = 'misPrestamos.sheet';
  let cfg = null;
  try { cfg = JSON.parse(localStorage.getItem(K)); } catch { cfg = null; }
  let ocupado = null, cambios = 0, reloj, mensaje = '';
  const guardarCfg = () => cfg ? localStorage.setItem(K, JSON.stringify(cfg)) : localStorage.removeItem(K);
  const urlValida = u => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)
    || (['localhost', '127.0.0.1'].includes(location.hostname) && /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(u));

  async function api(accion, datos = {}, config = cfg) {
    // Cuerpo como texto: así Apps Script lo acepta sin permisos previos del navegador.
    const r = await fetch(config.url, { method: 'POST', body: JSON.stringify({ accion, clave: config.clave, ...datos }) });
    const j = await r.json();
    if (!j.ok && !j.conflicto) throw new Error(j.error || 'No se pudo conectar.');
    return j;
  }
  const hayDatos = () => db.clientes.length || db.prestamos.length || db.movimientos.length;

  async function correr() {
    for (let intento = 0; intento < 4; intento++) {
      const r = await api('leer', { version: cfg.version });
      let subir = cfg.pendiente;
      if (!r.igual) {
        if (!r.db) subir = true;
        else if (cfg.reemplazar) subir = true;
        else {
          // Sin cambios propios se toma lo de la hoja; con cambios (o la primera vez) se juntan.
          const primera = cfg.version === null && hayDatos();
          db = cfg.pendiente || primera ? Core.fusionar({ ...VACIA(), ...r.db }, db) : { ...VACIA(), ...r.db };
          subir = cfg.pendiente || primera;
          guardarLocal();
        }
      }
      if (!subir) { cfg.version = r.version; break; }
      const marca = cambios;
      const g = await api('guardar', { base: r.version, db, caja: Core.caja(db) });
      if (g.conflicto) { cfg.version = -1; continue; }
      cfg.version = g.version;
      cfg.reemplazar = false;
      cfg.pendiente = cambios !== marca;
      if (!cfg.pendiente) break;
    }
    cfg.ultima = new Date().toLocaleString('es-AR');
    guardarCfg();
  }

  function sincronizar() {
    if (!cfg) return Promise.resolve();
    ocupado ||= correr().then(() => { mensaje = ''; }, e => { mensaje = e.message; })
      .finally(() => { ocupado = null; guardarCfg(); if (!dlg.open && !document.activeElement?.matches('input,textarea,select')) pintar(); });
    return ocupado;
  }

  return {
    api, sincronizar, urlValida,
    get config() { return cfg; },
    get mensaje() { return mensaje; },
    marcar() {
      if (!cfg) return;
      cambios++; cfg.pendiente = true; guardarCfg();
      clearTimeout(reloj); reloj = setTimeout(sincronizar, 1200);
    },
    reemplazar() { if (cfg) { cfg.reemplazar = true; cfg.version = -1; this.marcar(); } },
    async conectar(url, clave) {
      if (!urlValida(url)) throw new Error('La dirección tiene que empezar con https://script.google.com y terminar en /exec.');
      await api('leer', { version: -1 }, { url, clave });
      cfg = { url, clave, version: null, pendiente: false };
      guardarCfg();
      await sincronizar();
    },
    desconectar() { cfg = null; guardarCfg(); },
  };
})();
