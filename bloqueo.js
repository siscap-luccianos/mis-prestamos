// Traba de pantalla con PIN o huella. Es de este dispositivo y no cifra los datos:
// frena a quien agarre el teléfono desbloqueado.
const Bloqueo = (() => {
  const LLAVE = 'misPrestamos.bloqueo', ESPERA = 2 * 60000;
  const leer = () => JSON.parse(localStorage.getItem(LLAVE) || 'null');
  const guardar = v => v ? localStorage.setItem(LLAVE, JSON.stringify(v)) : localStorage.removeItem(LLAVE);
  const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
  const azar = n => crypto.getRandomValues(new Uint8Array(n));
  const huellaDe = async (sal, texto) => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sal + ':' + texto)));
  let pin = '', ultimoUso = Date.now(), dlg = null;

  // Tras 5 intentos fallidos hay que esperar 30 segundos (recargar no lo saltea).
  async function probar(texto, campo = 'hash') {
    const c = leer();
    if (Date.now() < (c.hasta || 0)) return 'Demasiados intentos. Esperá 30 segundos.';
    if (await huellaDe(c.sal, texto) === c[campo]) { guardar({ ...c, fallos: 0, hasta: 0 }); return ''; }
    const fallos = (c.fallos || 0) + 1;
    guardar({ ...c, fallos: fallos % 5, hasta: fallos >= 5 ? Date.now() + 30000 : 0 });
    return campo === 'hash' ? 'PIN incorrecto.' : 'Clave incorrecta.';
  }

  // La clave de Sheets se guarda resumida para poder recuperar el PIN aunque después te desconectes.
  async function crear(nuevo, clave) {
    const sal = b64(azar(16));
    guardar({ sal, hash: await huellaDe(sal, nuevo), recuperar: await huellaDe(sal, clave), credencial: leer()?.credencial });
  }

  const hayHuella = async () => !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  async function sumarHuella() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: azar(32), rp: { name: 'Mis Préstamos' }, user: { id: azar(16), name: 'prestamista', displayName: 'Mis Préstamos' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000,
    } });
    guardar({ ...leer(), credencial: b64(cred.rawId) });
  }
  async function conHuella() {
    const id = Uint8Array.from(atob(leer().credencial), x => x.charCodeAt(0));
    try {
      await navigator.credentials.get({ publicKey: { challenge: azar(32), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', timeout: 60000 } });
      abrir();
    } catch { /* la persona canceló: queda el PIN */ }
  }

  function abrir() {
    pin = ''; ultimoUso = Date.now();
    document.documentElement.classList.remove('trabado');
    const d = dlg; dlg = null;
    d?.close(); d?.remove();
  }

  const teclado = () => {
    const c = leer();
    dlg.innerHTML = `<h2>Ingresá tu PIN</h2><p class="puntos" aria-label="${pin.length} de 4 números">${[0, 1, 2, 3].map(i => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join('')}</p>
      <p class="aviso-pin" aria-live="polite"></p>
      <div class="teclas">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-n="${n}">${n}</button>`).join('')}
      ${c.credencial ? '<button data-huella aria-label="Usar huella o rostro">Huella</button>' : '<span></span>'}<button data-n="0">0</button><button data-borrar aria-label="Borrar">⌫</button></div>
      <button class="olvide" data-olvide>Olvidé mi PIN</button>`;
  };

  async function tecla(n) {
    if (pin.length >= 4) return;
    pin += n; teclado();
    if (pin.length < 4) return;
    const error = await probar(pin);
    if (!error) return abrir();
    pin = ''; teclado(); dlg.querySelector('.aviso-pin').textContent = error;
  }

  function olvide() {
    dlg.innerHTML = `<h2>Olvidé mi PIN</h2><p>Ingresá la clave de tu Google Sheets para crear otro.</p>
      <form><label>Clave<input type="password" name="clave" autocomplete="off" required></label><p class="aviso-pin" aria-live="polite"></p><button>Entrar</button></form>
      <button class="olvide" data-volver>Volver al PIN</button>`;
    dlg.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      const error = await probar(e.target.clave.value.trim(), 'recuperar');
      if (error) return dlg.querySelector('.aviso-pin').textContent = error;
      guardar(null); abrir();
      location.hash = '#datos';
    };
  }

  function trabar() {
    if (!leer() || dlg) return;
    pin = '';
    document.documentElement.classList.add('trabado');
    dlg = document.createElement('dialog');
    dlg.id = 'traba';
    dlg.oncancel = e => e.preventDefault();
    dlg.onclose = () => dlg?.showModal();
    dlg.onclick = e => {
      const x = e.target.closest('button');
      if (!x) return;
      if (x.dataset.n) tecla(x.dataset.n);
      else if ('borrar' in x.dataset) { pin = pin.slice(0, -1); teclado(); }
      else if ('huella' in x.dataset) conHuella();
      else if ('olvide' in x.dataset) olvide();
      else if ('volver' in x.dataset) teclado();
    };
    document.body.append(dlg);
    teclado();
    dlg.showModal();
    if (leer().credencial) conHuella();
  }

  document.addEventListener('keydown', e => {
    if (!dlg || dlg.querySelector('form')) return;
    if (/^\d$/.test(e.key)) tecla(e.key);
    else if (e.key === 'Backspace') { pin = pin.slice(0, -1); teclado(); }
  });
  const revisar = () => { if (Date.now() - ultimoUso > ESPERA) trabar(); };
  // Antes de anotar un toque se revisa cuánto pasó: al volver al teléfono, primero se traba.
  for (const tipo of ['pointerdown', 'keydown', 'scroll']) addEventListener(tipo, () => { revisar(); ultimoUso = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });
  setInterval(revisar, 10000);
  trabar();

  return { get activo() { return !!leer(); }, get conHuella() { return !!leer()?.credencial; }, crear, probar, hayHuella, sumarHuella,
    quitar: () => guardar(null), trabar };
})();
