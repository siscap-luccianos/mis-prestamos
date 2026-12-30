const CLAVE = 'misPrestamos.v1';
// Total a devolver sobre una base de $400.000, según cantidad de cuotas. Se escala al capital.
const BASE = 40000000;
const TABLAS = () => ({
  general: { nombre: 'Tabla general', totales: {} },
  especial: { nombre: 'Tabla especial', totales: {} },
});
const VACIA = () => ({ clientes: [], prestamos: [], pagos: [], movimientos: [], respaldo: null, tablas: TABLAS() });
let db = VACIA(), datosRotos = false;
try {
  const guardado = localStorage.getItem(CLAVE);
  if (guardado) db = { ...VACIA(), ...JSON.parse(guardado) };
} catch { datosRotos = true; }

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), dlg = $('#dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plata = c => (c / 100).toLocaleString('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: c % 100 ? 2 : 0 });
const dia = s => s.split('-').reverse().join('/');
const hoy = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const centavos = v => Math.round(Number(v) * 100);
const etiqueta = c => [c.nombre, c.documento].filter(Boolean).join(' · ') + ' (' + c.id.slice(-4) + ')';
const formaDe = p => db.tablas[p.metodo]?.nombre || ({ manual: 'cuota acordada', frances: `francés ${p.tasa} % mensual`, fijo: `interés fijo ${p.tasa} % ${p.porCuota ? 'por cuota' : 'mensual'}` })[p.metodo];
const siguiente = lista => lista.reduce((a, x) => Math.max(a, x.numero), 0) + 1;
const cliente = i => db.clientes.find(c => c.id === i);
const est = p => Core.estado(p, db.pagos, hoy());
const correr = (fecha, dias) => new Date(Date.parse(fecha) + dias * 864e5).toISOString().slice(0, 10);
const saldoCaja = () => Core.caja(db).reduce((a, m) => a + m.importe, 0);

function guardarLocal() {
  try { localStorage.setItem(CLAVE, JSON.stringify(db)); return true; }
  catch { avisar('No se pudo guardar en este navegador.'); return false; }
}
function guardar() {
  if (datosRotos) return avisar('No se guardó: hay datos dañados. Restaurá un respaldo.'), false;
  const ok = guardarLocal();
  if (ok) Hoja.marcar();
  return ok;
}
const enlaceWa = (tel, texto) => `https://wa.me/${Core.waNumero(tel) || ''}?text=${encodeURIComponent(texto)}`;
function abrirEnlace(href) {
  const a = document.createElement('a');
  a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  a.click();
}
// Descarga directa, sin pasar por la impresora. En el celular además se puede compartir el archivo.
function botonesPdf(nombre, datos, que = 'PDF') {
  const archivo = new File([Core.pdf(datos)], nombre, { type: 'application/pdf' });
  const bajar = document.createElement('a');
  bajar.className = 'boton'; bajar.textContent = 'Descargar ' + que; bajar.download = nombre;
  bajar.href = URL.createObjectURL(archivo);
  $('#botones-pdf', dlg).append(bajar);
  if (navigator.canShare?.({ files: [archivo] })) {
    const compartir = document.createElement('button');
    compartir.textContent = 'Compartir ' + que;
    compartir.onclick = () => navigator.share({ files: [archivo] }).catch(e => { if (e.name !== 'AbortError') avisar('No se pudo compartir. Usá Descargar PDF.'); });
    $('#botones-pdf', dlg).append(compartir);
  }
}
let reloj;
function avisar(t) {
  const caja = $('#aviso');
  caja.popover = 'manual';
  caja.hidePopover?.();
  caja.textContent = t;
  caja.showPopover?.();
  clearTimeout(reloj); reloj = setTimeout(() => caja.textContent = '', 3500);
}

const tabla = (cabeza, filas, vacio) => `<div class="tabla">${filas.length
  ? `<table><thead><tr>${cabeza.map(h => `<th class="${/Importe|Saldo|Cuota$|Capital/.test(h) ? 'num' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${filas.join('')}</tbody></table>`
  : `<p class="vacio">${vacio}</p>`}</div>`;
const tarjeta = (t, v) => `<div class="tarjeta"><span>${t}</span><b>${v}</b></div>`;
const chip = e => {
  if (e.situacion === 'al-dia' && e.proxima.vto === hoy()) return '<span class="chip hoy">Vence hoy</span>';
  const t = { 'al-dia': 'Al día', mora: `${e.atraso} ${e.atraso === 1 ? 'día' : 'días'} de atraso`, cancelado: 'Cancelado', anulado: 'Anulado' }[e.situacion];
  return `<span class="chip ${e.situacion}">${t}</span>`;
};
const titulo = (t, extra = '') => `<div class="titulo"><h1>${t}</h1><div class="acciones">${extra}</div></div>`;
const buscador = texto => `<input class="buscar" type="search" id="buscar" placeholder="${texto}" aria-label="${texto}">`;
function filtrar() {
  const b = $('#buscar'), mes = $('#mes');
  // En Caja se suma lo que queda a la vista.
  const sumar = () => {
    const total = $('#total');
    if (!total) return;
    const vistas = [...app.querySelectorAll('tbody tr:not([hidden])')];
    const { uno = 'movimiento', varios = 'movimientos', suma = 'suma' } = total.dataset;
    total.textContent = `${vistas.length} ${vistas.length === 1 ? uno : varios} · ${suma} ${plata(vistas.reduce((s, tr) => s + Number(tr.dataset.importe), 0))}`;
  };
  if (b) b.oninput = () => {
    const q = normal(b.value), coincide = x => normal(x.textContent).includes(q);
    app.querySelectorAll('tbody tr, .unidad').forEach(x => x.hidden = !coincide(x));
    // Al buscar se abren los grupos con coincidencias y se esconden los demás.
    app.querySelectorAll('.grupo').forEach(g => {
      g.dataset.antes ??= g.open ? '1' : '';
      const hay = g.querySelectorAll('.unidad:not([hidden])').length;
      g.hidden = !hay; g.open = q ? !!hay : !!g.dataset.antes;
      g.querySelector('.cuantos').textContent = hay;
    });
    sumar();
  };
  if (mes) mes.onchange = () => { verCaja.mes = mes.value; pintar(); };
  const elegido = $('#dia-caja');
  if (elegido) elegido.onchange = () => { verCaja.dia = elegido.value; pintar(); };
  for (const k of ['desde', 'hasta']) { const f = $('#' + k); if (f) f.onchange = () => { verPrestamos[k] = f.value; pintar(); }; }
  sumar();
}
const normal = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Primero lo que vence antes (lo atrasado queda arriba); lo ya cerrado, al final.
const porVencer = (a, b) => (a.e.saldo > 0 && !a.p.anulado ? a.e.proxima.vto : '9999').localeCompare(b.e.saldo > 0 && !b.p.anulado ? b.e.proxima.vto : '9999');
const activos = () => db.prestamos.filter(p => !p.anulado).map(p => ({ p, e: est(p) })).filter(x => x.e.saldo > 0);

// En el celular cada fila se ve como tarjeta: cada dato necesita su rótulo.
const rotular = raiz => raiz.querySelectorAll('table').forEach(t => {
  const titulos = [...t.querySelectorAll('th')].map(th => th.textContent);
  t.querySelectorAll('tbody tr').forEach(tr => [...tr.cells].forEach((td, i) => td.dataset.l = titulos[i]));
});

/* ---------- Pantallas ---------- */
const vistas = {
  panel() {
    const a = activos(), h = hoy();
    const cobradoHoy = db.pagos.filter(p => !p.anulado && p.fecha === h).reduce((s, p) => s + p.importe + (p.recargo || 0), 0);
    const urgentes = a.filter(x => x.e.situacion === 'mora' || x.e.proxima.vto === h).sort((x, y) => y.e.atraso - x.e.atraso);
    const saldo = a.reduce((s, x) => s + x.e.saldo, 0), vencido = a.reduce((s, x) => s + x.e.vencido, 0);
    const pendiente = db.respaldo !== h && db.prestamos.length;
    const porcentaje = saldo ? Math.round(vencido * 100 / saldo) : 0;
    const proximos = a.filter(x => !urgentes.includes(x)).sort(porVencer).slice(0, 5);
    const dato = (t, v) => `<span><small>${t}</small><b>${plata(v)}</b></span>`;
    return `<div id="nuevas" aria-live="polite"></div><section class="hero" aria-label="Resumen"><small>Total por cobrar</small><b>${plata(saldo)}</b>
      <div class="barra"><i style="width:${porcentaje}%"></i></div><small>${porcentaje} % está vencido</small>
      <div class="datos">${dato('En la calle', a.reduce((s, x) => s + x.e.capitalPendiente, 0))}${dato('Vencido', vencido)}${dato('Cobrado hoy', cobradoHoy)}${dato('Caja', saldoCaja())}</div></section>
      <div class="cta"><a class="boton oro" href="#cobros">Registrar cobro</a><button data-accion="nuevo-prestamo">Nuevo préstamo</button></div>
      <h2>Para atender hoy</h2>` +
      (urgentes.length ? `<div class="lista-panel">${urgentes.map(({ p, e }) => {
        const c = cliente(p.clienteId);
        const debe = e.cuotas.filter(q => q.vto <= h).reduce((s, q) => s + q.saldo, 0);
        const iniciales = c.nombre.split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();
        return `<div class="item"><button class="fila" data-accion="cobrar" data-id="${p.id}"><span class="inicial" aria-hidden="true">${esc(iniciales)}</span>
          <span class="quien">${esc(c.nombre)}<small class="${e.atraso ? 'mal' : ''}">${e.atraso ? `${e.atraso} ${e.atraso === 1 ? 'día' : 'días'} de atraso` : 'Vence hoy'} · cuota ${e.proxima.n}/${p.cuotas.length}</small></span>
          <span class="monto">${plata(debe)}</span></button><button class="avisar" data-accion="aviso" data-id="${p.id}">${p.ultimoAviso === h ? 'Avisado hoy' : 'Avisar'}</button></div>`;
      }).join('')}</div>` : '<p class="vacio">No hay cuotas vencidas ni que venzan hoy.</p>') +
      (proximos.length ? `<h2>Próximos a vencer</h2><div class="lista-panel">${proximos.map(({ p, e }) => {
        const c = cliente(p.clienteId), dias = Math.round((new Date(e.proxima.vto) - new Date(h)) / 864e5);
        return `<div class="item"><button class="fila" data-accion="detalle" data-id="${p.id}"><span class="inicial" aria-hidden="true">${esc(c.nombre.split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase())}</span>
          <span class="quien">${esc(c.nombre)}<small>Vence ${dia(e.proxima.vto)} · ${dias === 1 ? 'mañana' : 'en ' + dias + ' días'} · cuota ${e.proxima.n}/${p.cuotas.length}</small></span>
          <span class="monto">${plata(e.proxima.saldo)}</span></button></div>`;
      }).join('')}</div>` : '') +
      (pendiente ? '<p class="nota">Todavía no descargaste el respaldo de hoy. <a href="#datos">Ir a Respaldo</a></p>' : '');
  },
  mas() {
    const item = (h, t, d) => `<a class="fila" href="#${h}"><span class="quien">${t}<small>${d}</small></span><span aria-hidden="true">›</span></a>`;
    return titulo('Más') + `<div class="lista-panel">${item('cobros', 'Cobros y recibos', 'Registrar, ver y anular')}${item('solicitudes', 'Solicitudes', 'Datos que llegaron del formulario')}${item('datos', 'Google Sheets y respaldo', 'Conexión, descarga y restauración')}</div>`;
  },
  clientes() {
    const debe = activos();
    const filtro = [['', 'Todos'], ['mora', 'En mora'], ['negra', 'Lista negra']];
    const filas = [...db.clientes].sort((a, b) => a.nombre.localeCompare(b.nombre)).map(c => {
      const suyos = debe.filter(x => x.p.clienteId === c.id), saldo = suyos.reduce((s, x) => s + x.e.saldo, 0);
      const estado = c.negra ? 'negra' : suyos.some(x => x.e.situacion === 'mora') ? 'mora' : '';
      return { estado, html: `<tr><td>${esc(c.nombre)}</td><td><span class="chip ${estado}">${{ negra: 'Lista negra', mora: 'Mora', '': 'Sin mora' }[estado]}</span></td><td>${esc(c.documento)}</td><td>${esc(c.telefono)}</td><td>${esc(c.garante?.nombre || 'Sin garante')}</td>
        <td class="num">${plata(saldo)}</td><td><button data-accion="cliente" data-id="${c.id}">Ver o editar</button></td></tr>` };
    }).filter(x => !soloClientes || x.estado === soloClientes);
    return titulo('Clientes', '<a class="boton" href="#solicitudes">Solicitudes</a><button data-accion="link">Enviar link</button><button class="principal" data-accion="cliente">Nuevo cliente</button>') +
      `<div class="filtros">${filtro.map(([k, n]) => `<button data-accion="filtro" data-id="${k}" aria-pressed="${soloClientes === k}">${n}</button>`).join('')}</div>` +
      buscador('Buscar por nombre, documento o teléfono') +
      tabla(['Nombre', 'Estado', 'Documento', 'Teléfono', 'Garante', 'Saldo', ''], filas.map(x => x.html), soloClientes ? 'No hay clientes en este filtro.' : 'Todavía no hay clientes.');
  },
  prestamos() {
    const { tipo, desde, hasta } = verPrestamos;
    const lista = [...db.prestamos].reverse().map(p => ({ p, e: est(p), c: cliente(p.clienteId) }))
      .filter(({ p, c }) => (tipo !== 'negra' || c.negra) && (!desde || p.fecha >= desde) && (!hasta || p.fecha <= hasta)).sort(porVencer);
    const enCurso = x => x.e.situacion === 'mora' || x.e.situacion === 'al-dia';
    // Lo que está en curso se junta por persona: si debe algo atrasado, toda su tarjeta va a mora.
    const conMora = new Set(lista.filter(x => x.e.situacion === 'mora').map(x => x.c.id));
    const marca = c => c.negra ? ' <span class="chip negra">Lista negra</span>' : '';
    const saldoDe = x => enCurso(x) ? x.e.saldo : x.p.capital;
    const fila = ({ p, e, c }, deVarios) => {
      const pagos = db.pagos.filter(g => g.prestamoId === p.id && !g.anulado).map(g => g.fecha).sort();
      const detalle = e.situacion === 'cancelado' ? (pagos.length ? 'Terminó de pagar ' + dia(pagos.at(-1)) : 'Pagado')
        : e.situacion === 'anulado' ? 'Anulado' : `${e.situacion === 'mora' ? 'Venció' : 'Vence'} ${dia(e.proxima.vto)}`;
      return `<button class="fila ${deVarios ? 'sub' : 'unidad'}" data-accion="detalle" data-id="${p.id}"><span class="quien">${deVarios ? 'Préstamo de ' + plata(p.capital) : esc(c.nombre) + marca(c)}
        <small class="${e.situacion === 'mora' ? 'mal' : ''}">${detalle}</small></span><span class="monto">${plata(saldoDe({ p, e }))}</span></button>`;
    };
    const persona = suyos => suyos.length === 1 ? fila(suyos[0]) : `<div class="unidad persona"><div class="fila cabeza"><span class="quien">${esc(suyos[0].c.nombre)} <span class="chip">${suyos.length} préstamos</span>${marca(suyos[0].c)}</span>
      <span class="monto">${plata(suyos.reduce((s, x) => s + x.e.saldo, 0))}</span></div>${suyos.map(x => fila(x, true)).join('')}</div>`;
    // Cada grupo con su total; los terminados arrancan plegados para que no ocupen lugar.
    const grupo = ([clave, nombre, situacion]) => {
      const cerrado = situacion === 'cancelado' || situacion === 'anulado';
      const suyos = lista.filter(x => cerrado ? x.e.situacion === situacion : enCurso(x) && conMora.has(x.c.id) === (situacion === 'mora'));
      if (!suyos.length || (tipo && tipo !== 'negra' && tipo !== clave)) return '';
      const unidades = cerrado ? suyos.map(x => fila(x)) : [...new Set(suyos.map(x => x.c.id))].map(id => persona(suyos.filter(x => x.c.id === id)));
      return `<details class="grupo ${clave}" ${!cerrado || tipo === clave ? 'open' : ''}><summary><span>${nombre} · <b class="cuantos">${unidades.length}</b></span>
        <small>${cerrado ? 'prestado ' : ''}${plata(suyos.reduce((s, x) => s + saldoDe(x), 0))}</small></summary><div class="lista-panel">${unidades.join('')}</div></details>`;
    };
    const grupos = [['mora', 'En mora', 'mora'], ['aldia', 'Al día', 'al-dia'], ['pagado', 'Pagados', 'cancelado'], ['anulado', 'Anulados', 'anulado']].map(grupo).join('');
    return titulo('Préstamos', '<button class="principal" data-accion="nuevo-prestamo">Nuevo préstamo</button>') +
      `<div class="filtros">${[['', 'Todos'], ['mora', 'En mora'], ['aldia', 'Al día'], ['pagado', 'Pagados'], ['negra', 'Lista negra']].map(([k, n]) => `<button data-accion="ver-prestamos" data-id="${k}" aria-pressed="${tipo === k}">${n}</button>`).join('')}</div>
      <div class="fechas"><label>Entregado desde<input type="date" id="desde" value="${desde}"></label><label>Hasta<input type="date" id="hasta" value="${hasta}"></label>
      ${desde || hasta ? '<button data-accion="sin-fechas">Quitar fechas</button>' : ''}</div>` +
      buscador('Buscar por cliente') + (grupos || `<p class="vacio">${db.prestamos.length ? 'No hay préstamos con ese filtro.' : 'Todavía no hay préstamos.'}</p>`);
  },
  cobros() {
    return titulo('Cobros') + buscador('Buscar por cliente o recibo') + '<h2>Préstamos con saldo</h2>' +
      tabla(['Cliente', 'Préstamo', 'Próximo vencimiento', 'Saldo', 'Situación', ''], activos().sort(porVencer).map(({ p, e }) =>
        `<tr><td>${esc(cliente(p.clienteId).nombre)}</td><td>${plata(p.capital)}</td><td>${dia(e.proxima.vto)}</td><td class="num">${plata(e.saldo)}</td><td>${chip(e)}</td>
        <td><button class="principal" data-accion="cobrar" data-id="${p.id}">Cobrar</button></td></tr>`), 'No hay saldos pendientes.') +
      '<h2>Recibos</h2>' +
      tabla(['Recibo', 'Fecha', 'Cliente', 'Medio', 'Importe', ''], [...db.pagos].reverse().map(g => {
        const p = db.prestamos.find(x => x.id === g.prestamoId);
        return `<tr><td>${g.numero}</td><td>${dia(g.fecha)}</td><td>${esc(cliente(p.clienteId).nombre)}</td><td>${esc(g.medio)}</td><td class="num">${plata(g.importe + (g.recargo || 0))}</td>
        <td>${g.anulado ? '<span class="chip anulado">Anulado</span>' : `<button data-accion="recibo" data-id="${g.id}">Ver</button> <button class="peligro" data-accion="anular-pago" data-id="${g.id}">Anular</button>`}</td></tr>`;
      }), 'Todavía no hay cobros.');
  },
  caja() {
    const todos = Core.caja(db);
    const meses = [...new Set(todos.map(m => m.fecha.slice(0, 7)))].sort().reverse();
    const filas = todos.filter(m => (!verCaja.tipo || Math.sign(m.importe) === Number(verCaja.tipo)) && (!verCaja.mes || m.fecha.startsWith(verCaja.mes)));
    const nombreMes = k => { const t = new Date(k + '-15T12:00').toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); };
    // Ingreso = lo que te pagaron. La plata que cargás a mano solo cuenta en el saldo.
    const fecha = verCaja.dia || hoy(), mesVisto = fecha.slice(0, 7), sumar = l => l.reduce((s, g) => s + g.importe + (g.recargo || 0), 0);
    const cobros = db.pagos.filter(g => !g.anulado && g.fecha.startsWith(mesVisto)), delDia = cobros.filter(g => g.fecha === fecha);
    const quien = g => { const p = db.prestamos.find(x => x.id === g.prestamoId); return (p && cliente(p.clienteId)?.nombre) || 'Cliente'; };
    return titulo('Caja', '<button class="principal" data-accion="movimiento">Nuevo movimiento</button>') +
      `<div class="ingreso"><span>${mesVisto === hoy().slice(0, 7) ? 'Ingresó en el mes' : 'Ingresó en ' + nombreMes(mesVisto).toLowerCase()}</span><b>${plata(sumar(cobros))}</b></div>
      <div class="selector-dia"><button data-accion="mover-dia" data-id="-1" aria-label="Día anterior">‹</button><input type="date" id="dia-caja" value="${fecha}" aria-label="Día"><button data-accion="mover-dia" data-id="1" aria-label="Día siguiente">›</button></div>
      <div class="filtros">${[['0', 'Hoy'], ['-1', 'Ayer']].map(([k, n]) => `<button data-accion="ir-dia" data-id="${k}" aria-pressed="${fecha === correr(hoy(), Number(k))}">${n}</button>`).join('')}</div>
      <p class="del-dia"><span>Ingresó ese día</span><b>${plata(sumar(delDia))}</b></p>
      ${delDia.length ? `<div class="lista-panel">${delDia.map(g => `<button class="fila" data-accion="recibo" data-id="${g.id}"><span class="quien">${esc(quien(g))}<small>Cuota · ${esc(g.medio || '')}</small></span><span class="monto">${plata(g.importe + (g.recargo || 0))}</span></button>`).join('')}</div>` : '<p class="vacio">Ese día no hubo cobros.</p>'}
      <h2>Saldo y movimientos</h2>
      <div class="tarjetas">${tarjeta('Saldo actual', plata(saldoCaja()))}</div>
      <p class="nota">Cargá primero tu dinero inicial como un ingreso. Los préstamos y cobros se anotan solos.</p>
      <div class="filtros">${[['', 'Todos'], ['1', 'Ingresos'], ['-1', 'Egresos']].map(([k, n]) => `<button data-accion="ver-caja" data-id="${k}" aria-pressed="${verCaja.tipo === k}">${n}</button>`).join('')}
        <select id="mes" aria-label="Mes"><option value="">Todos los meses</option>${meses.map(k => `<option value="${k}" ${verCaja.mes === k ? 'selected' : ''}>${nombreMes(k)}</option>`).join('')}</select></div>` +
      buscador('Buscar por nombre, concepto o fecha') +
      `<p class="nota" id="total" aria-live="polite"></p>` +
      tabla(['Fecha', 'Concepto', 'Importe'], filas.map(m => `<tr data-importe="${m.importe}"><td>${dia(m.fecha)}</td><td>${esc(m.concepto)}</td><td class="num">${plata(m.importe)}</td></tr>`), todos.length ? 'No hay movimientos con ese filtro.' : 'Sin movimientos.');
  },
  solicitudes() {
    return titulo('Solicitudes', '<button data-accion="link">Enviar link</button>') +
      (Hoja.config ? '<div id="solicitudes"><p class="vacio">Buscando solicitudes…</p></div>' : '<p class="vacio">Primero <a href="#datos">conectá Google Sheets</a>.</p>');
  },
  datos() {
    const c = Hoja.config;
    return titulo('Google Sheets y respaldo') + `<div class="bloque-caja">${c
      ? `<p><b>Conectado a Google Sheets.</b></p><p class="nota">Última sincronización: ${c.ultima || 'todavía no'}.${c.pendiente ? ' Hay cambios sin subir.' : ''}</p>
         ${Hoja.mensaje ? `<p class="error">${esc(Hoja.mensaje)}</p>` : ''}<div class="acciones"><button data-accion="desconectar">Desconectar</button><button class="principal" data-accion="sincronizar">Sincronizar ahora</button></div>`
      : `<form id="conexion"><p>Pegá los dos datos que te da Apps Script.</p><div class="campos">${campo('Dirección de la aplicación web', 'url', '', 'type="url" required')}${campo('Clave', 'clave', '', 'type="password" autocomplete="off" required')}</div>
         <p class="error" id="error-conexion" aria-live="polite"></p><button class="principal">Conectar</button></form>`}</div>
      <h2>Bloqueo de la app</h2><div class="bloque-caja"><p class="nota">${Bloqueo.activo ? '<b>Activado.</b> ' : ''}Pide PIN al abrir y después de 2 minutos sin usarla.</p>
      <div class="acciones">${Bloqueo.activo
        ? `<button data-accion="quitar-pin">Quitar bloqueo</button><button data-accion="huella">${Bloqueo.conHuella ? 'Volver a registrar huella' : 'Sumar huella o rostro'}</button><button class="principal" data-accion="pin">Cambiar PIN</button>`
        : '<button class="principal" data-accion="pin">Crear PIN de 4 números</button>'}</div></div>
      <h2>Respaldo</h2><form class="bloque"><p>Sin conexión a Google Sheets, tus datos quedan <b>solo en este navegador</b>.</p>
      <p class="nota">Último respaldo: ${db.respaldo ? dia(db.respaldo) : 'nunca'}. El archivo contiene datos personales de tus clientes: guardalo en un lugar privado.</p>
      <button type="button" class="principal" data-accion="exportar">Descargar respaldo</button>
      <h2>Restaurar</h2><label>Archivo de respaldo<input type="file" id="archivo" accept=".json"></label></form>`;
  },
};

function pintar() {
  const v = vistas[location.hash.slice(1)] ? location.hash.slice(1) : 'panel';
  app.innerHTML = (datosRotos ? '<p class="error">Los datos guardados no se pudieron leer. No se sobrescribirán; restaurá un respaldo desde Respaldo.</p>' : '') + vistas[v]();
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('activo', a.hash === '#' + v));
  filtrar();
  rotular(app);
  const f = $('#archivo');
  if (f) f.onchange = () => restaurar(f.files[0]);
  const conexion = $('#conexion');
  if (conexion) conexion.onsubmit = async ev => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(conexion)), boton = $('button', conexion);
    boton.disabled = true;
    try { await Hoja.conectar(d.url.trim(), d.clave.trim()); avisar('Conectado.'); pintar(); }
    catch (e) { $('#error-conexion').textContent = e instanceof TypeError ? 'No se pudo conectar. Revisá la dirección.' : e.message; boton.disabled = false; }
  };
  dibujarSolicitudes();
  // En Inicio se repinta seguido: ahí se consulta como mucho una vez por minuto.
  if (v === 'solicitudes' || (v === 'panel' && Date.now() - traidas > 60000)) traerSolicitudes();
}

function abrir(html) {
  dlg.innerHTML = html;
  rotular(dlg);
  if (!dlg.open) dlg.showModal();
}
const cerrar = () => dlg.close();
const pie = texto => `<p class="error" id="error" aria-live="polite"></p><div class="acciones no-imprimir"><button type="button" data-accion="cerrar">Cancelar</button><button class="principal">${texto}</button></div>`;
const campo = (rotulo, nombre, valor = '', extra = '') => `<label>${rotulo}<input name="${nombre}" value="${esc(valor)}" ${extra}></label>`;
function alEnviar(fn) {
  const f = $('form', dlg);
  f.onsubmit = ev => {
    ev.preventDefault();
    const error = fn(Object.fromEntries(new FormData(f)));
    if (error) $('#error', dlg).textContent = error;
  };
}
const CAMPO_PIN = 'type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required';
function pedirPin(encabezado, campos, fn) {
  abrir(`<h2>${encabezado}</h2><form><div class="campos">${campos}</div><p class="nota">Si te olvidás el PIN, entrás con la clave de tu Google Sheets.</p>${pie('Guardar')}</form>`);
  const f = $('form', dlg);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const error = await fn(Object.fromEntries(new FormData(f)));
    if (error) $('#error', dlg).textContent = error;
  };
}
// Borrado definitivo: muestra qué se va y pide escribir la palabra.
function pedirBorrado(encabezado, prestamos, clienteId) {
  const ids = new Set(prestamos.map(p => p.id)), pagos = db.pagos.filter(g => ids.has(g.prestamoId));
  const cuantos = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  abrir(`<h2>${esc(encabezado)}</h2><form><p>Se borra definitivamente:</p><ul>
    ${clienteId ? '<li>Su ficha</li>' : ''}<li>${cuantos(prestamos.length, 'préstamo', 'préstamos')}: ${prestamos.map(p => plata(p.capital)).join(', ')}</li>
    <li>${cuantos(pagos.length, 'cobro', 'cobros')}${pagos.length ? ': ' + plata(pagos.reduce((s, g) => s + g.importe + (g.recargo || 0), 0)) : ''}</li><li>Sus movimientos de caja</li></ul>
    <label>Escribí ELIMINAR para confirmar<input name="palabra" autocomplete="off" autocapitalize="characters" required></label>${pie('Eliminar todo')}</form>`);
  alEnviar(d => {
    if (d.palabra.trim().toUpperCase() !== 'ELIMINAR') return 'Escribí la palabra ELIMINAR.';
    const fuera = [...ids, ...pagos.map(g => g.id), ...(clienteId ? [clienteId] : [])];
    db.borrados = { ...db.borrados, ...Object.fromEntries(fuera.map(x => [x, true])) };
    db.pagos = db.pagos.filter(g => !ids.has(g.prestamoId));
    db.prestamos = db.prestamos.filter(p => !ids.has(p.id));
    if (clienteId) db.clientes = db.clientes.filter(x => x.id !== clienteId);
    terminar(clienteId ? 'Cliente eliminado.' : 'Préstamo eliminado.');
  });
}
// Las mismas cuatro cifras, con los mismos nombres, en todos los comprobantes.
const montos = (p, e) => {
  const total = p.cuotas.reduce((s, q) => s + q.importe, 0);
  return [['Monto entregado', plata(p.capital)], ['Total a devolver', plata(total)], ['Abonado', plata(e.pagado)], ['Saldo a pagar', plata(p.anulado ? 0 : e.saldo)]];
};
function terminar(texto) { if (guardar()) avisar(texto); cerrar(); pintar(); }

let pendientes = null;
let rechazadas = [], verRechazadas = false;
let soloClientes = '';
const verCaja = { tipo: '', mes: '', dia: '' };
const verPrestamos = { tipo: '', desde: '', hasta: '' };
const enLista = c => `${c.nombre} está en tu lista negra${c.negra.motivo ? ': ' + c.negra.motivo : ''}.`;
function textoPerfil(r) {
  if (r.tipo === 'nuevo') return 'Cliente nuevo, sin historial.';
  const ultimo = `Último préstamo: ${plata(r.ultimo)}.`;
  if (r.tipo === 'moras') return `Con incumplimientos: ${r.vencidas ? `${r.vencidas} cuota(s) vencida(s), ${r.atraso} días de atraso` : `pagó fuera de término ${r.tarde} vez/veces`}. ${ultimo}`;
  return r.tipo === 'cumple' ? `Cumple: sin atrasos. ${ultimo}` : `Todavía sin cuotas pagas. ${ultimo}`;
}
const limpio = v => String(v || '').replace(/[^a-z0-9]/gi, '');
// El cliente al que corresponde una solicitud: el del link o el que tiene ese documento.
const fichaDe = s => {
  const otros = db.clientes.filter(c => c.id !== 's' + s.id), tel = Core.waNumero(s.telefono);
  const coincide = [c => c.id === s.clienteId, c => limpio(s.documento) && limpio(c.documento) === limpio(s.documento), c => tel && Core.waNumero(c.telefono) === tel];
  // Primero la lista negra: no alcanza con cambiar un dato para volver a pedir.
  return otros.find(c => c.negra && coincide.some(f => f(c))) || coincide.map(f => otros.find(f)).find(Boolean);
};
const comoPaga = s => s.freq && s.cuotas ? `${Core.FREQ[s.freq]?.nombre.toLowerCase()}, ${s.cuotas} ${s.cuotas === '1' ? 'cuota' : 'cuotas'}` : '';
// Abre el préstamo ya completo con lo que pidió; el interés arranca en el último que usaste.
function armarPedido(clienteId, s) {
  acciones['nuevo-prestamo']();
  const f = $('form', dlg);
  $(`[data-cliente="${clienteId}"]`, dlg)?.click();
  f.capital.value = s.monto;
  f.n.value = s.cuotas;
  f.tasa.value = [...db.prestamos].reverse().find(p => p.metodo === 'fijo' && !p.porCuota && !p.anulado)?.tasa ?? '';
  $(`[data-periodo="${s.freq}"]`, dlg).click();
}
function pedido(s) {
  const c = fichaDe(s), r = c && Core.perfil(db, c.id, hoy());
  return (Number(s.monto) ? `<small class="nota">Pide</small><p style="font:28px var(--serif);margin:0">${plata(Number(s.monto) * 100)}</p><p class="nota">Tope del link: ${plata(Number(s.tope) * 100)}</p>` : '') +
    (comoPaga(s) ? `<p><b>Quiere pagar: ${comoPaga(s)}.</b></p>` : '') +
    (c?.negra ? `<p class="error">${esc(enLista(c))}</p>` : c ? `<p class="${r.tipo === 'moras' ? 'error' : 'nota'}">Ya es cliente: ${esc(c.nombre)}. ${esc(textoPerfil(r))}</p>` : '<p class="nota">Cliente nuevo.</p>');
}
// Un rechazo anterior de la misma persona: se reconoce por DNI o celular.
const rechazoPrevio = s => {
  const dni = limpio(s.documento), tel = Core.waNumero(s.telefono);
  for (const r of [...rechazadas].reverse()) {
    if (r.id === s.id) continue;
    const por = [dni && limpio(r.documento) === dni && 'el DNI', tel && Core.waNumero(r.telefono) === tel && 'el celular'].filter(Boolean);
    if (por.length) return { fecha: dia((r.resuelta || r.fecha).slice(0, 10)), por: por.join(' y ') };
  }
};
let errorSolicitudes = '', traidas = 0;
const esNueva = s => !db.vistas?.[s.id];
const cuando = s => s.fecha.slice(0, 10) === hoy() ? 'hoy' : dia(s.fecha.slice(0, 10));
// Pone el aviso de Inicio, el número del menú y la lista con lo último que se trajo de la hoja.
function dibujarSolicitudes() {
  const n = Hoja.config && pendientes ? pendientes.filter(esNueva).length : 0;
  const enlace = $('#nav a[href="#clientes"]');
  if (n) enlace.dataset.n = n; else delete enlace.dataset.n;
  const aviso = $('#nuevas');
  if (aviso) aviso.innerHTML = n ? `<a class="aviso-nuevas" href="#solicitudes"><span>${n === 1 ? '1 solicitud nueva' : n + ' solicitudes nuevas'}</span><span>Ver →</span></a>` : '';
  const caja = $('#solicitudes');
  if (!caja) return;
  if (errorSolicitudes) caja.innerHTML = `<p class="error">${esc(errorSolicitudes)}</p>`;
  else if (pendientes) {
    const lista = verRechazadas ? rechazadas : pendientes;
    const chip = s => verRechazadas ? '<span class="chip mora">Rechazado</span>' : rechazoPrevio(s) ? '<span class="chip mora">Ya rechazado</span>'
      : `<span class="chip ${esNueva(s) ? 'oro' : ''}">${esNueva(s) ? 'Nueva' : 'Vista'}</span>`;
    caja.innerHTML = `<div class="filtros">${[['', 'Pendientes', pendientes.length], ['si', 'Rechazados', rechazadas.length]].map(([k, t, n]) => `<button data-accion="ver-solicitudes" data-id="${k}" aria-pressed="${verRechazadas === !!k}">${t}${n ? ' · ' + n : ''}</button>`).join('')}</div>` +
      ([...lista].reverse().map(s => `<button class="solicitud ${!verRechazadas && esNueva(s) ? 'nueva' : ''}" data-accion="ver" data-id="${esc(s.id)}">
    <span><b>${esc(s.nombre)}</b><small>${Number(s.monto) ? 'Pide ' + plata(Number(s.monto) * 100) + ' · ' : ''}${cuando(s)}</small></span>${chip(s)}</button>`).join('') ||
      `<p class="vacio">${verRechazadas ? 'No rechazaste ninguna solicitud.' : 'No hay solicitudes pendientes.'}</p>`);
  }
}
async function traerSolicitudes() {
  if (!Hoja.config) return;
  traidas = Date.now();
  try { const r = await Hoja.api('solicitudes'); pendientes = r.lista; rechazadas = r.rechazadas || []; errorSolicitudes = ''; }
  catch (e) { errorSolicitudes = e.message; }
  dibujarSolicitudes();
}

/* ---------- Acciones ---------- */
const acciones = {
  cerrar,
  cliente(cid) {
    const c = cliente(cid) || { garante: {} };
    abrir(`<form><h2>${cid ? 'Editar cliente' : 'Nuevo cliente'}</h2><div class="campos">
      ${campo('Nombre y apellido', 'nombre', c.nombre, 'required')}${campo('Documento', 'documento', c.documento)}
      ${campo('Teléfono', 'telefono', c.telefono)}${campo('Dirección', 'direccion', c.direccion)}</div>
      <h2>Garante (opcional)</h2><div class="campos">${campo('Nombre', 'gnombre', c.garante?.nombre)}${campo('Documento', 'gdocumento', c.garante?.documento)}${campo('Teléfono', 'gtelefono', c.garante?.telefono)}</div>
      <label>Notas<textarea name="notas" rows="5">${esc(c.notas)}</textarea></label>
      ${cid ? `<label style="margin-top:12px">Si está repetido, pasar sus préstamos a este cliente y borrar esta ficha<input name="unir" list="otros" placeholder="Escribí para buscar" autocomplete="off"></label>
      <datalist id="otros">${db.clientes.filter(x => x.id !== cid).map(x => `<option value="${esc(etiqueta(x))}">`).join('')}</datalist>` : ''}
      ${cid ? `<div class="ficha-acciones">${c.negra ? `<p class="error">${esc(enLista(c))} Desde el ${dia(c.negra.fecha)}.</p>` : ''}
      <button type="button" data-accion="negra" data-id="${cid}">${c.negra ? 'Quitar de lista negra' : 'Poner en lista negra'}</button>
      <button type="button" class="peligro" data-accion="eliminar-cliente" data-id="${cid}">Eliminar</button></div>` : ''}
      ${pie('Guardar cliente')}</form>`);
    alEnviar(d => {
      if (d.unir) {
        const destino = db.clientes.find(x => x.id !== cid && etiqueta(x) === d.unir);
        if (!destino) return 'Elegí un cliente de la lista para unir.';
        if (!confirm(`¿Pasar los préstamos de ${c.nombre} a ${destino.nombre} y borrar la ficha de ${c.nombre}?`)) return;
        db.prestamos.forEach(p => { if (p.clienteId === cid) p.clienteId = destino.id; });
        db.clientes = db.clientes.filter(x => x.id !== cid);
        if (c.negra && !destino.negra) destino.negra = c.negra;
        db.unidos = { ...db.unidos, [cid]: destino.id };
        return terminar('Clientes unidos.');
      }
      if (!d.nombre.trim()) return 'Completá el nombre.';
      const limpio = s => normal(s).replace(/[^a-z0-9]/g, '');
      if (limpio(d.documento) && db.clientes.some(x => x.id !== cid && limpio(x.documento) === limpio(d.documento))) return 'Ya hay un cliente con ese documento.';
      const nuevo = { id: cid || id(), nombre: d.nombre.trim(), documento: d.documento.trim(), telefono: d.telefono, direccion: d.direccion, notas: d.notas,
        garante: { nombre: d.gnombre, documento: d.gdocumento, telefono: d.gtelefono } };
      const i = db.clientes.findIndex(x => x.id === cid);
      i < 0 ? db.clientes.push(nuevo) : db.clientes[i] = { ...db.clientes[i], ...nuevo };
      terminar('Cliente guardado.');
    });
  },

  negra(cid) {
    const c = cliente(cid);
    if (c.negra) {
      if (!confirm(`¿Quitar a ${c.nombre} de la lista negra?`)) return;
      c.negra = null;
      return terminar('Quitado de la lista negra.');
    }
    abrir(`<form><h2>Lista negra: ${esc(c.nombre)}</h2><p class="nota">Solo lo ves vos. No vas a poder enviarle link ni cargarle un préstamo mientras esté en la lista.</p>
      <label>Motivo<input name="motivo" required maxlength="120" autocomplete="off"></label>${pie('Poner en lista negra')}</form>`);
    alEnviar(d => {
      if (!d.motivo.trim()) return 'Escribí el motivo.';
      c.negra = { motivo: d.motivo.trim(), fecha: hoy() };
      terminar('En la lista negra.');
    });
  },
  'eliminar-cliente'(cid) {
    const c = cliente(cid);
    const suyos = db.prestamos.filter(p => p.clienteId === cid);
    if (suyos.length) return pedirBorrado(`Eliminar a ${c.nombre}`, suyos, cid);
    if (!confirm(`¿Eliminar a ${c.nombre}? No se puede deshacer.`)) return;
    db.clientes = db.clientes.filter(x => x.id !== cid);
    db.borrados = { ...db.borrados, [cid]: true };
    terminar('Cliente eliminado.');
  },
  filtro(k) { soloClientes = k; pintar(); },
  'mover-dia'(k) { verCaja.dia = correr(verCaja.dia || hoy(), Number(k)); pintar(); },
  'ir-dia'(k) { verCaja.dia = correr(hoy(), Number(k)); pintar(); },
  'ver-caja'(k) { verCaja.tipo = k; pintar(); },
  'ver-prestamos'(k) { verPrestamos.tipo = k; pintar(); },
  'sin-fechas'() { verPrestamos.desde = verPrestamos.hasta = ''; pintar(); },

  'nuevo-prestamo'() {
    if (!db.clientes.length) { avisar('Primero cargá un cliente.'); return acciones.cliente(); }
    const en30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    abrir(`<form><h2>Nuevo préstamo o venta</h2>
      <label>Cliente<input type="search" id="quien" placeholder="Escribí nombre o documento" autocomplete="off"></label><div class="lista" id="opciones"></div>
      <input type="hidden" name="clienteId"><input type="hidden" name="metodo" value="fijo">
      <div class="formas" role="group" aria-label="Forma de cálculo">${[['fijo', 'Interés %'], ['manual', 'Cuota fija']].map(([k, n]) => `<button type="button" data-forma="${k}" aria-pressed="${k === 'fijo'}">${n}</button>`).join('')}</div>
      <div class="campos">
      ${campo('Monto ($)', 'capital', '', 'type="number" min="1" step="0.01" inputmode="decimal" required')}</div>
      <p class="rotulo">Cada cuánto paga</p><input type="hidden" name="freq" value="m">
      <div class="formas" role="group" aria-label="Cada cuánto paga">${[['m', 'Mensual'], ['q', 'Quincenal'], ['s', 'Semanal'], ['d', 'Diaria'], ['libre', 'Libre']].map(([k, n]) => `<button type="button" data-periodo="${k}" aria-pressed="${k === 'm'}">${n}</button>`).join('')}</div>
      <div class="campos">
      <label id="cada" hidden>Paga cada (días)<input name="dias" type="number" min="1" max="365" step="1" value="10" inputmode="numeric"></label>
      <div data-solo="fijo" class="interes"><label for="tasa">Interés (%)</label>
        <div class="ajuste"><button type="button" data-paso="-1" aria-label="Bajar el interés">−</button><input id="tasa" name="tasa" type="number" min="0" step="0.01" inputmode="decimal"><button type="button" data-paso="1" aria-label="Subir el interés">+</button></div>
        <input type="hidden" name="por" value="mes">
        <div class="formas">${[['mes', 'Por mes'], ['cuota', 'Por cuota']].map(([k, n]) => `<button type="button" data-por="${k}" aria-pressed="${k === 'mes'}">${n}</button>`).join('')}</div></div>
      ${campo('Cantidad de cuotas', 'n', '1', 'type="number" min="1" max="360" step="1" required')}
      <label data-solo="manual">Importe de cada cuota ($)<input name="cuota" type="number" min="1" step="0.01" inputmode="decimal"></label></div>
      <div id="previa" aria-live="polite"></div>
      <div class="campos">
      ${campo('Fecha de entrega', 'fecha', hoy(), 'type="date" required')}
      ${campo('Primer vencimiento', 'primerVto', en30, 'type="date" required')}
      ${campo('Producto, si es una venta', 'producto')}
      ${campo('Recargo por día de atraso ($)', 'recargoDia', '0', 'type="number" min="0" step="1"')}</div>
      <label style="margin-bottom:12px"><input type="checkbox" name="historico" style="width:auto"> Ya estaba entregado antes de usar la app (no descontar de la caja)</label>
      ${pie('Revisar préstamo')}</form>`);
    const f = $('form', dlg), quien = $('#quien', dlg), opciones = $('#opciones', dlg);
    const lista = () => {
      const q = normal(quien.value);
      opciones.innerHTML = db.clientes.filter(c => normal(c.nombre + ' ' + c.documento).includes(q))
        .map(c => `<button type="button" data-cliente="${c.id}">${esc(c.nombre)} · ${esc(c.documento)}</button>`).join('') || '<p class="vacio">Sin coincidencias.</p>';
      opciones.hidden = false;
    };
    quien.oninput = () => { f.clienteId.value = ''; lista(); };
    opciones.onclick = ev => {
      const b = ev.target.closest('[data-cliente]');
      if (!b) return;
      f.clienteId.value = b.dataset.cliente; quien.value = cliente(b.dataset.cliente).nombre; opciones.hidden = true;
    };
    lista();
    const periodo = d => d.freq !== 'libre' ? d.freq : Number.isInteger(Number(d.dias)) && d.dias >= 1 && d.dias <= 365 ? 'c' + Number(d.dias) : '';
    // El primer vencimiento sigue al período, salvo que ya lo hayas elegido a mano.
    let vtoAMano = false;
    const primero = () => {
      const d = Object.fromEntries(new FormData(f)), freq = periodo(d);
      if (vtoAMano || !freq || !d.fecha) return;
      f.primerVto.value = freq === 'm' || freq === 'q' ? Core.vencimientos(d.fecha, 2, freq)[1]
        : new Date(Date.parse(d.fecha) + (freq === 'd' ? 1 : freq === 's' ? 7 : Number(freq.slice(1))) * 864e5).toISOString().slice(0, 10);
    };
    f.primerVto.addEventListener('input', () => vtoAMano = true);
    f.dias.addEventListener('input', () => { primero(); previa(); });
    f.fecha.addEventListener('change', () => { primero(); previa(); });
    const marcar = (atributo, k) => dlg.querySelectorAll(`[data-${atributo}]`).forEach(x => x.setAttribute('aria-pressed', x.dataset[atributo] === k));
    dlg.querySelectorAll('[data-periodo]').forEach(x => x.onclick = () => {
      f.freq.value = x.dataset.periodo; marcar('periodo', x.dataset.periodo);
      $('#cada', dlg).hidden = x.dataset.periodo !== 'libre';
      primero(); previa();
    });
    dlg.querySelectorAll('[data-por]').forEach(x => x.onclick = () => { f.por.value = x.dataset.por; marcar('por', x.dataset.por); previa(); });
    dlg.querySelectorAll('[data-paso]').forEach(x => x.onclick = () => {
      f.tasa.value = Math.max(0, Math.round((Number(f.tasa.value || 0) + Number(x.dataset.paso)) * 100) / 100);
      previa();
    });
    const armar = d => {
      const capital = centavos(d.capital), tasa = Number(d.tasa), n = Number(d.n), gastos = 0;
      const metodo = d.metodo;
      const freq = periodo(d), porCuota = metodo === 'fijo' && d.por === 'cuota';
      if (!freq) return null;
      if (!(capital > 0) || !Number.isInteger(n) || n < 1 || n > 360 || !d.fecha || !d.primerVto) return null;
      let totalFijo;
      if (metodo === 'manual') {
        totalFijo = centavos(d.cuota) * n;
        if (!(totalFijo > 0)) return null;
      } else if (d.tasa === '' || !(tasa >= 0)) return null;
      // El cálculo trabaja con tasa mensual: "por cuota" se convierte según cuántas cuotas entran en un mes.
      const cuotas = Core.plan({ capital, tasaMensual: porCuota ? tasa * Core.frecuencia(freq).porMes : tasa, n, freq, metodo: metodo, primerVto: d.primerVto, totalFijo });
      return { capital, freq, porCuota, tasa: metodo === 'fijo' ? tasa : 0, n, gastos, cuotas, total: cuotas.reduce((s, c) => s + c.importe, 0), costo: Core.costoAnual(capital - gastos, cuotas, freq) };
    };
    const previa = () => {
      const d = Object.fromEntries(new FormData(f)), x = armar(d);
      const caja = $('#previa', dlg);
      if (!x) {
        const falta = `Completá monto${d.metodo === 'fijo' ? ', interés' : ', importe de la cuota'} y cuotas para ver el cálculo.`;
        caja.innerHTML = `<p class="nota">${falta}</p>`;
        return;
      }
      const dato = (a, b) => `<p><span>${a}</span><b>${b}</b></p>`;
      caja.innerHTML = `<div class="calculo"><small>Cada cuota</small><strong>${plata(x.cuotas[0].importe)}</strong>
        ${dato('Total a devolver', plata(x.total))}${dato('Tu ganancia', plata(x.total - (x.capital - x.gastos)))}${dato('Última cuota', dia(x.cuotas.at(-1).vto))}
        ${dato('Costo efectivo anual, sin impuestos', x.costo.toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' %')}</div>`;
    };
    // Los botones de forma de cálculo muestran solo los datos que cada una usa.
    const elegir = k => {
      f.metodo.value = k;
      dlg.querySelectorAll('[data-forma]').forEach(x => x.setAttribute('aria-pressed', x.dataset.forma === k));
      dlg.querySelectorAll('[data-solo]').forEach(x => x.hidden = x.dataset.solo !== k);
      previa();
    };
    dlg.querySelectorAll('[data-forma]').forEach(x => x.onclick = () => elegir(x.dataset.forma));
    elegir('fijo');
    f.addEventListener('input', previa);
    f.addEventListener('change', previa);
    alEnviar(d => {
      if (!d.clienteId) return 'Elegí un cliente de la lista.';
      if (cliente(d.clienteId).negra) return enLista(cliente(d.clienteId)) + ' Quitalo de la lista para prestarle.';
      const x = armar(d);
      if (!x) return 'Revisá capital, interés o cuota, cantidad y fechas.';
      const historico = d.historico === 'on';
      if (!historico && d.primerVto < d.fecha) return 'El primer vencimiento no puede ser anterior a la entrega.';
      revisar(d, x, historico);
    });
    // Nada se guarda hasta aprobar: se ven las fechas y los importes, y cada fecha se puede cambiar.
    const revisar = (d, x, historico) => {
      const caja = document.createElement('div');
      caja.className = 'revision';
      caja.innerHTML = `<h2>Revisá el préstamo</h2><p class="nota">${esc(cliente(d.clienteId).nombre)} · ${esc(Core.frecuencia(x.freq).nombre)} · ${x.n} ${x.n === 1 ? 'cuota' : 'cuotas'}</p>
        <p class="linea"><span>Entrega</span><span>${dia(d.fecha)}</span></p>
        ${x.cuotas.map((c, i) => `<p class="linea"><label>Cuota ${i + 1}<input type="date" value="${c.vto}"></label><b>${plata(c.importe)}</b></p>`).join('')}
        <p class="linea"><b>Total a devolver</b><b>${plata(x.total)}</b></p><p class="nota">Tocá una fecha para cambiarla.</p>
        <p class="error" aria-live="polite"></p><div class="acciones"><button type="button" data-volver>Volver a corregir</button><button type="button" class="principal" data-aprobar>Aprobar préstamo</button></div>`;
      f.hidden = true; dlg.append(caja); dlg.scrollTop = 0;
      $('[data-volver]', caja).onclick = () => { caja.remove(); f.hidden = false; };
      $('[data-aprobar]', caja).onclick = () => {
        const fechas = [...caja.querySelectorAll('input')].map(i => i.value);
        if (fechas.some((v, i) => !v || (i && v <= fechas[i - 1]) || (!historico && v < d.fecha)))
          return $('.error', caja).textContent = 'Las fechas tienen que ir en orden y no pueden ser anteriores a la entrega.';
        x.cuotas.forEach((c, i) => c.vto = fechas[i]);
        aprobar(d, x, historico);
      };
    };
    const aprobar = (d, x, historico) => {
      const falta = x.capital - x.gastos - saldoCaja();
      if (!historico && falta > 0 && !confirm(`La caja no alcanza: faltan ${plata(falta)}. ¿Entregar igual?`)) return;
      db.prestamos.push({ id: id(), numero: siguiente(db.prestamos), clienteId: d.clienteId, fecha: d.fecha, capital: x.capital, gastos: x.gastos,
        tasa: x.tasa, porCuota: x.porCuota, freq: x.freq, metodo: d.metodo, costoAnual: x.costo, cuotas: x.cuotas,
        producto: d.producto.trim(), recargoDia: centavos(d.recargoDia || 0), cobradoAntes: 0, historico });
      terminar('Préstamo registrado.');
    };
  },

  // Corrige un préstamo ya aprobado; los pagos cargados se aplican sobre las cuotas nuevas.
  editar(pid) {
    const p = db.prestamos.find(x => x.id === pid);
    const numero = (name, v, rotulo) => `<input type="number" name="${name}" value="${v / 100}" min="1" step="0.01" inputmode="decimal" aria-label="${rotulo}" required>`;
    abrir(`<form><h2>Editar préstamo · ${esc(cliente(p.clienteId).nombre)}</h2><div class="campos">
      <label>Monto entregado ($)${numero('capital', p.capital, 'Monto entregado')}</label>
      ${campo('Fecha de entrega', 'fecha', p.fecha, 'type="date" required')}</div>
      ${p.cuotas.map((q, i) => `<div class="editar-cuota"><span>Cuota ${i + 1}</span><input type="date" name="vto${i}" value="${q.vto}" aria-label="Vencimiento de la cuota ${i + 1}" required>${numero('imp' + i, q.importe, 'Importe de la cuota ' + (i + 1))}</div>`).join('')}
      ${pie('Guardar y compartir')}</form>`);
    alEnviar(d => {
      const capital = centavos(d.capital), cuotas = p.cuotas.map((q, i) => ({ ...q, vto: d['vto' + i], importe: centavos(d['imp' + i]) }));
      const total = cuotas.reduce((s, q) => s + q.importe, 0);
      if (!(capital > 0) || !d.fecha || cuotas.some(q => !q.vto || !(q.importe > 0))) return 'Completá montos y fechas.';
      if (cuotas.some((q, i) => (i && q.vto <= cuotas[i - 1].vto) || (!p.historico && q.vto < d.fecha))) return 'Las fechas tienen que ir en orden y no pueden ser anteriores a la entrega.';
      if (total < capital) return 'El total a devolver no puede ser menor que lo entregado.';
      if (total < est(p).pagado) return `Ya te abonó ${plata(est(p).pagado)}: el total no puede ser menor.`;
      // Si cambian los montos, deja de ser "interés x %": pasa a cuota acordada.
      if (capital !== p.capital || cuotas.some((q, i) => q.importe !== p.cuotas[i].importe)) Object.assign(p, { metodo: 'manual', tasa: 0, porCuota: false });
      Object.assign(p, { capital, fecha: d.fecha, cuotas, costoAnual: Core.costoAnual(capital - (p.gastos || 0), cuotas, p.freq) });
      if (!guardar()) return;
      pintar(); acciones.detalle(pid); avisar('Préstamo corregido.');
      [...dlg.querySelectorAll('#botones-pdf button')].find(b => b.textContent.startsWith('Compartir'))?.click();
    });
  },

  detalle(pid) {
    const p = db.prestamos.find(x => x.id === pid), e = est(p), c = cliente(p.clienteId);
    abrir(`<h2>Préstamo · ${esc(c.nombre)}</h2>
      <p class="nota">${p.producto ? esc(p.producto) + '. ' : ''}${esc(formaDe(p))}. ${p.notas ? esc(p.notas) + '. ' : ''}Costo efectivo anual: ${p.costoAnual.toLocaleString('es-AR', { maximumFractionDigits: 1 })} %.</p>
      <div class="montos">${montos(p, e).map(([a, b]) => `<p><span>${a}</span><b>${b}</b></p>`).join('')}</div>
      ${tabla(['Cuota N.º', 'Vence', 'Importe', 'Saldo', 'Estado', ''], e.cuotas.map(q => `<tr><td>${q.n}</td><td>${dia(q.vto)}</td><td class="num">${plata(q.importe)}</td><td class="num">${plata(q.saldo)}</td>
        <td>${p.anulado ? '-' : q.saldo === 0 ? 'Pagada' : q.atraso ? `<span class="chip mora">Vencida</span>` : q.abonado ? 'Pago parcial' : 'Pendiente'}</td><td><button data-accion="cuota" data-id="${p.id}:${q.n}">Comprobante</button></td></tr>`), '')}
      <div class="acciones no-imprimir" style="margin-top:12px">${!p.anulado && !db.pagos.some(g => g.prestamoId === p.id && !g.anulado) ? `<button class="peligro" data-accion="anular-prestamo" data-id="${p.id}">Anular préstamo</button>` : ''}
      <button class="peligro" data-accion="eliminar-prestamo" data-id="${p.id}">Eliminar préstamo</button>
      ${p.anulado ? '' : `<button data-accion="editar" data-id="${p.id}">Editar</button><button class="principal" data-accion="cobrar" data-id="${p.id}">Ajustar pagos</button>`}<span id="botones-pdf" class="acciones"></span><button data-accion="cerrar">Cerrar</button></div>`);
    const archivo = normal(c.nombre).replace(/[^a-z0-9]+/g, '-');
    botonesPdf(`cuotas-${archivo}.pdf`, { titulo: 'Plan de cuotas', subtitulo: c.nombre,
      destacado: ['Saldo a pagar', plata(p.anulado ? 0 : e.saldo)],
      filas: montos(p, e).slice(0, 3).concat(e.cuotas.map(q => [`Cuota ${q.n} · vence ${dia(q.vto)} · ${plata(q.importe)}`, p.anulado ? 'Anulado' : q.saldo === 0 ? 'Pagada' : `Debe ${plata(q.saldo)}${q.atraso ? ' (vencida)' : ''}`])) }, 'cuotas');
  },

  cuota(ref) {
    const [pid, n] = ref.split(':');
    const p = db.prestamos.find(x => x.id === pid), e = est(p), c = cliente(p.clienteId), q = e.cuotas[n - 1];
    const estado = p.anulado ? ['Anulado', '0.37 0.42 0.39'] : q.saldo === 0 ? ['Pagada', '0 0.55 0.32'] : q.atraso ? ['Vencida', '0.65 0.17 0.17']
      : q.abonado ? [`Pago parcial, faltan ${plata(q.saldo)}`, '0.48 0.31 0.03'] : ['Pendiente', '0.48 0.31 0.03'];
    const filas = [['Cuota', `${q.n} de ${p.cuotas.length}`], ['Vence', dia(q.vto)], ...montos(p, e).slice(1),
      ['Cuotas restantes', String(p.anulado ? 0 : e.cuotas.filter(x => x.saldo > 0).length)], ['Estado', ...estado]];
    abrir(`<div class="compro"><header><b>Detalle de cuota</b>${dia(hoy())}</header>
      <div><small>Monto entregado</small><strong>${plata(p.capital)}</strong><p><b>${esc(c.nombre)}</b></p>${filas.map(([a, b]) => `<p><span>${a}</span><b>${esc(b)}</b></p>`).join('')}</div></div>
      <div class="acciones" style="margin-top:12px"><button data-accion="detalle" data-id="${p.id}">Volver</button><span id="botones-pdf" class="acciones"></span></div>`);
    botonesPdf(`cuota-${q.n}-${normal(c.nombre).replace(/[^a-z0-9]+/g, '-')}.pdf`, { titulo: 'Detalle de cuota', subtitulo: dia(hoy()),
      destacado: ['Monto entregado', plata(p.capital)], nombre: c.nombre, filas, icono: q.saldo === 0 && !p.anulado ? 'ok' : undefined });
  },

  cobrar(pid) {
    const p = db.prestamos.find(x => x.id === pid), e = est(p), h = hoy();
    const antes = p.cobradoAntes || 0;
    const debe = e.cuotas.filter(q => q.vto <= h).reduce((s, q) => s + q.saldo, 0) || e.proxima?.saldo || 0;
    const sigue = e.cuotas.filter(q => q.saldo > 0);
    const opciones = sigue.map((q, k) => [sigue.slice(0, k + 1).reduce((s, x) => s + x.saldo, 0),
      k + 1 === sigue.length ? 'Todo lo que falta' : `${k + 1} ${k ? 'cuotas' : 'cuota'}`]);
    abrir(`<form><h2>Ajustar pagos de ${esc(cliente(p.clienteId).nombre)}</h2><p class="nota">Préstamo de ${plata(p.capital)}. Saldo total: ${plata(e.saldo)}.${p.recargoDia && e.atraso ? ` Recargo de referencia: ${e.atraso} días × ${plata(p.recargoDia)} = ${plata(e.atraso * p.recargoDia)}.` : ''}</p>
      <label style="margin-bottom:12px">Qué querés anotar<select name="modo">${e.saldo > 0 ? '<option value="pago">Me pagó o adelantó</option>' : ''}
        <option value="antes">Ya me había pagado antes</option></select></label>
      <div class="campos" data-modo="pago">
      <label>Cuántas cuotas paga<select name="cuotas"><option value="">Otro importe</option>${opciones.map(([v, n]) => `<option value="${v / 100}">${n} · ${plata(v)}</option>`).join('')}</select></label>
      ${campo('Importe a cuotas ($)', 'importe', debe / 100, 'type="number" min="0.01" step="0.01"')}
      ${campo('Recargo cobrado aparte ($)', 'recargo', '0', 'type="number" min="0" step="0.01"')}
      ${campo('Fecha', 'fecha', h, 'type="date"')}
      <label>Medio de pago<select name="medio"><option>Efectivo</option><option>Transferencia</option><option>Billetera virtual</option></select></label></div>
      <div class="campos" data-modo="antes">${campo('Total que ya te había pagado, sin contar los comprobantes ($)', 'antes', antes / 100, 'type="number" min="0" step="0.01"')}</div>
      <p class="nota" id="queda" aria-live="polite"></p>${pie('Guardar')}</form>`);
    const f = $('form', dlg);
    // Cómo quedaría el préstamo con lo que se está por anotar.
    const como = () => {
      const esPago = f.modo.value === 'pago', monto = centavos((esPago ? f.importe : f.antes).value || 0);
      return Core.estado({ ...p, cobradoAntes: esPago ? antes : monto }, esPago ? [...db.pagos, { prestamoId: p.id, importe: monto }] : db.pagos, h);
    };
    const mostrar = () => {
      dlg.querySelectorAll('[data-modo]').forEach(x => x.hidden = x.dataset.modo !== f.modo.value);
      const q = como();
      $('#queda', dlg).textContent = (f.modo.value === 'pago' ? 'Suma a la caja y genera comprobante. ' : 'No toca la caja. ') + (q.saldo ? `Quedará debiendo ${plata(q.saldo)}. Próxima cuota: ${q.proxima.n} de ${p.cuotas.length}, vence ${dia(q.proxima.vto)}.` : 'El préstamo queda cancelado.');
    };
    f.cuotas.onchange = () => { if (f.cuotas.value) f.importe.value = f.cuotas.value; mostrar(); };
    f.importe.oninput = () => { f.cuotas.value = ''; mostrar(); };
    f.antes.oninput = f.modo.onchange = mostrar;
    mostrar();
    alEnviar(d => {
      const total = p.cuotas.reduce((s, q) => s + q.importe, 0);
      if (d.modo === 'antes') {
        const nuevo = centavos(d.antes || 0), recibos = est(p).pagado - (p.cobradoAntes || 0);
        if (!(nuevo >= 0) || nuevo + recibos > total) return `Como mucho puede ser ${plata(total - recibos)}.`;
        if (!confirm(`¿Anotar ${plata(nuevo)} como ya cobrado? No se suma a la caja.`)) return;
        p.cobradoAntes = nuevo;
        return terminar('Saldo ajustado.');
      }
      const importe = centavos(d.importe), recargo = centavos(d.recargo || 0), saldo = est(p).saldo;
      if (!(importe > 0) || !(recargo >= 0) || !d.fecha) return 'Completá importe y fecha.';
      if (importe > saldo) return `El importe supera el saldo (${plata(saldo)}).`;
      if (d.fecha > hoy() || d.fecha < p.fecha) return 'La fecha debe estar entre la entrega y hoy.';
      const pago = { id: id(), numero: siguiente(db.pagos), prestamoId: p.id, fecha: d.fecha, importe, recargo, medio: d.medio };
      db.pagos.push(pago);
      if (guardar()) avisar('Cobro registrado.');
      pintar();
      acciones.recibo(pago.id);
    });
  },

  recibo(gid) {
    const g = db.pagos.find(x => x.id === gid), p = db.prestamos.find(x => x.id === g.prestamoId), c = cliente(p.clienteId);
    // Saldo tal como quedó después de este recibo.
    const saldo = p.cuotas.reduce((s, q) => s + q.importe, 0) - (p.cobradoAntes || 0) - db.pagos.filter(x => x.prestamoId === p.id && !x.anulado && x.numero <= g.numero).reduce((s, x) => s + x.importe, 0);
    const total = g.importe + (g.recargo || 0);
    const devolver = p.cuotas.reduce((s, q) => s + q.importe, 0);
    const filas = [['Recibido de', c.nombre], ['Medio de pago', g.medio], ['Monto entregado', plata(p.capital)], ['Total a devolver', plata(devolver)],
      ['Abonado', plata(devolver - saldo)], ['Saldo a pagar', plata(saldo)]];
    const texto = `Comprobante de pago N.º ${g.numero}\nFecha: ${dia(g.fecha)}\nImporte recibido: ${plata(total)}\n` + filas.map(([a, b]) => `${a}: ${b}`).join('\n');
    abrir(`<div class="compro"><header><b>Comprobante de pago</b>N.º ${g.numero} · ${dia(g.fecha)}</header>
      <div><small>Importe recibido</small><strong>${plata(total)}</strong>${filas.map(([a, b]) => `<p><span>${a}</span><b>${esc(b)}</b></p>`).join('')}<footer>Firma</footer></div></div>
      <div class="acciones no-imprimir" style="margin-top:12px"><span id="botones-pdf" class="acciones"></span>
      <a class="boton" target="_blank" rel="noopener noreferrer" href="${esc(enlaceWa(c.telefono, texto))}">Enviar por WhatsApp</a><button class="principal" data-accion="cerrar">Listo</button></div>`);
    botonesPdf(`comprobante-${g.numero}.pdf`, { titulo: `Comprobante de pago N.º ${g.numero}`, subtitulo: dia(g.fecha),
      destacado: ['Importe recibido', plata(total)], filas, icono: 'ok', firma: true });
  },

  aviso(pid) {
    const p = db.prestamos.find(x => x.id === pid), e = est(p), c = cliente(p.clienteId), h = hoy();
    if (!Core.waNumero(c.telefono)) {
      acciones.cliente(c.id);
      // Arriba de la ficha, para que se lea sin bajar.
      $('h2', dlg).insertAdjacentHTML('afterend', '<p class="error">Para avisarle falta su celular: característica y número, 10 dígitos. Cargalo, guardá y tocá Avisar de nuevo.</p>');
      $('[name=telefono]', dlg).focus();
      return;
    }
    const q = e.proxima, debe = e.cuotas.filter(x => x.vto <= h).reduce((s, x) => s + x.saldo, 0);
    const vencidas = e.cuotas.filter(x => x.atraso > 0).length;
    const que = vencidas > 1 ? `tenés ${vencidas} cuotas pendientes por ${plata(debe)}; la más antigua venció el ${dia(q.vto)}`
      : `la cuota ${q.n} de ${p.cuotas.length}, de ${plata(debe)}, ${q.atraso ? 'venció el ' + dia(q.vto) : 'vence hoy'}`;
    abrirEnlace(enlaceWa(c.telefono, `Hola ${c.nombre.split(' ')[0]}, ¿cómo estás? Te recuerdo que ${que}. Si ya la pagaste, avisame y lo registro. Si necesitás coordinar, escribime. Gracias.`));
    p.ultimoAviso = h;
    if (guardar()) pintar();
  },

  link() {
    if (!Hoja.config) { avisar('Primero conectá Google Sheets.'); location.hash = 'datos'; return; }
    abrir(`<h2>Enviar link</h2><form id="f-link"><div class="campos">
      <label>Cliente (vacío si es nuevo)<input name="cliente" list="clientes-link" autocomplete="off" placeholder="Buscar por nombre"></label>
      <datalist id="clientes-link">${db.clientes.map(c => `<option value="${esc(etiqueta(c))}">`).join('')}</datalist>
      <label><span id="t-tope"></span><input name="tope" inputmode="numeric" autocomplete="off" maxlength="15" required></label></div>
      <p class="nota" id="dato" aria-live="polite"></p>${pie('Crear link')}</form>`);
    const f = $('#f-link'), buscado = () => db.clientes.find(c => etiqueta(c) === f.cliente.value.trim());
    let regla;
    const soloNumero = v => Number(v.replace(/\D/g, ''));
    const conFormato = n => n ? plata(n * 100) : '';
    f.tope.oninput = () => { f.tope.value = conFormato(soloNumero(f.tope.value)); };
    const actualizar = () => {
      const c = buscado(), r = c ? Core.perfil(db, c.id, hoy()) : { tipo: 'nuevo', tope: Core.TOPE_NUEVO };
      regla = { tipo: r.tipo, fijo: r.tipo === 'moras', clienteId: c?.id || '', telefono: c?.telefono || '' };
      f.tope.value = conFormato(Math.round(r.tope / 100));
      $('#t-tope').textContent = regla.fijo ? 'Monto (él no lo puede cambiar)' : 'Puede pedir hasta';
      $('#dato').textContent = c?.negra ? enLista(c) : textoPerfil(r);
      $('#dato').className = c?.negra ? 'error' : 'nota';
    };
    f.cliente.oninput = actualizar;
    actualizar();
    f.onsubmit = async ev => {
      ev.preventDefault();
      if (buscado()?.negra) { $('#error').textContent = 'No se puede enviar el link a alguien de la lista negra.'; return; }
      if (f.cliente.value.trim() && !buscado()) { $('#error').textContent = 'Elegí un cliente de la lista o dejalo vacío.'; return; }
      const tope = soloNumero(f.tope.value), { telefono, ...resto } = regla;
      if (!(tope > 0)) { $('#error').textContent = 'Poné un monto.'; return; }
      $('button.principal', f).disabled = true;
      try {
        const { token } = await Hoja.api('crearLink', { regla: { ...resto, tope } });
        const soloAca = ['localhost', '127.0.0.1', ''].includes(location.hostname);
        const url = new URL(soloAca ? 'f.html' : 'f', location.href);
        url.hash = Hoja.config.url === Core.GOOGLE ? token : new URLSearchParams({ u: Hoja.config.url, t: token }).toString();
        abrir(`<h2>Link para completar datos</h2><p class="nota">${resto.fijo ? 'Monto fijo' : 'Puede pedir hasta'}: <b>${plata(tope * 100)}</b>. Sirve una sola vez y vence en 7 días.${soloAca ? ' <b>Todavía solo abre en esta computadora.</b>' : ''}</p>
          <input readonly id="enlace" aria-label="Link" value="${esc(url.href)}"><div class="acciones" style="margin-top:12px"><button data-accion="copiar">Copiar</button>
          <a class="boton principal" target="_blank" rel="noopener noreferrer" href="${esc(enlaceWa(telefono, 'Hola, completá tus datos acá: ' + url.href))}">Enviar por WhatsApp</a><button data-accion="cerrar">Cerrar</button></div>`);
      } catch (e) { $('#error').textContent = 'No se pudo crear. ' + e.message; $('button.principal', f).disabled = false; }
    };
  },
  copiar() { navigator.clipboard.writeText($('#enlace').value).then(() => avisar('Link copiado.'), () => $('#enlace').select()); },

  ver(sid) {
    const rechazada = rechazadas.find(x => x.id === sid);
    if (rechazada) return abrir(`<h2>${esc(rechazada.nombre)}</h2>${pedido(rechazada)}<p class="nota">DNI ${esc(rechazada.documento)} · ${esc(rechazada.telefono)}<br>${esc(rechazada.direccion)}<br>Garante: ${esc(rechazada.garante || 'sin garante')} ${esc(rechazada.garanteTelefono)}<br>Rechazado: ${dia((rechazada.resuelta || rechazada.fecha).slice(0, 10))}</p>
      <p class="nota">Las fotos están en la papelera de tu Drive.</p><div class="acciones"><button data-accion="cerrar">Cerrar</button><button class="principal" data-accion="reabrir" data-id="${esc(sid)}">Volver a pendientes</button></div>`);
    const s = pendientes?.find(x => x.id === sid);
    if (!s) return cerrar();
    const antes = rechazoPrevio(s);
    if (esNueva(s)) { db.vistas = { ...db.vistas, [sid]: true }; guardar(); dibujarSolicitudes(); }
    abrir(`<h2>${esc(s.nombre)}</h2>${antes ? `<p class="alerta">Atención: ya lo rechazaste el ${antes.fecha}. Coincide ${antes.por}.</p>` : ''}${pedido(s)}<p class="nota">DNI ${esc(s.documento)} · ${esc(s.telefono)}<br>${esc(s.direccion)}<br>Garante: ${esc(s.garante || 'sin garante')} ${esc(s.garanteTelefono)}<br>Enviado: ${cuando(s)}</p>
      <div class="minis">${[['frente', 'DNI frente'], ['dorso', 'DNI dorso'], ['servicio', 'Servicio']].map(([k, t]) => `<button data-accion="foto" data-id="${esc(s.id)}:${k}">${t}</button>`).join('')}</div>
      <div class="acciones"><button data-accion="cerrar">Cerrar</button><button class="peligro" data-accion="rechazar" data-id="${esc(s.id)}">Rechazar</button>${fichaDe(s)?.negra ? '' : `<button class="principal" data-accion="aprobar" data-id="${esc(s.id)}">${antes ? 'Aprobar igual' : 'Aprobar'}</button>`}</div>`);
  },

  async foto(ref) {
    const [sid, cual] = ref.split(':');
    abrir('<p>Cargando foto…</p>');
    try {
      const r = await Hoja.api('foto', { id: sid, cual });
      if (r.foto.startsWith('JVBE')) {
        const enlace = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.foto), c => c.charCodeAt(0))], { type: 'application/pdf' }));
        return abrir(`<p>Este adjunto es un PDF.</p><div class="acciones"><button data-accion="ver" data-id="${esc(sid)}">Volver</button><a class="boton principal" target="_blank" rel="noopener" href="${enlace}">Abrir PDF</a></div>`);
      }
      abrir(`<img class="foto-grande" alt="Foto: ${esc(cual)}" src="data:image/jpeg;base64,${esc(r.foto)}"><div class="acciones"><button data-accion="ver" data-id="${esc(sid)}">Volver</button></div>`);
    } catch (e) { abrir(`<p class="error">${esc(e.message)}</p><div class="acciones"><button data-accion="ver" data-id="${esc(sid)}">Volver</button></div>`); }
  },
  async aprobar(sid) {
    const s = pendientes.find(x => x.id === sid);
    const existe = fichaDe(s);
    if (existe && !confirm(`Ya es cliente: ${existe.nombre}. ¿Actualizar su ficha con estos datos?`)) return;
    const datos = { nombre: s.nombre, documento: s.documento, telefono: s.telefono, direccion: s.direccion,
      garante: { nombre: s.garante, documento: '', telefono: s.garanteTelefono } };
    const nota = Number(s.monto) ? `Pidió ${plata(Number(s.monto) * 100)}${comoPaga(s) ? ' (' + comoPaga(s) + ')' : ''} el ${dia(s.fecha.slice(0, 10))}` : 'Cargado por formulario';
    const clienteId = existe ? existe.id : 's' + sid;
    if (existe) {
      const garante = datos.garante.nombre ? { ...datos.garante, documento: existe.garante?.documento || '' } : existe.garante;
      Object.assign(existe, datos, { garante, notas: [existe.notas, nota].filter(Boolean).join(' · ') });
    } else if (!cliente('s' + sid)) db.clientes.push({ id: 's' + sid, notas: nota, ...datos });
    cerrar();
    if (!guardar()) return;
    try { await Hoja.api('resolver', { id: sid, estado: 'aprobada' }); pendientes = pendientes.filter(x => x.id !== sid); avisar('Aprobado: ya es cliente.'); }
    catch (e) { avisar('El cliente se guardó; falta marcar la solicitud. ' + e.message); }
    pintar();
    if (Number(s.monto) && comoPaga(s) && !cliente(clienteId)?.negra) armarPedido(clienteId, s);
  },
  async rechazar(sid) {
    if (!confirm('¿Rechazar la solicitud? Las fotos van a la papelera de tu Drive.')) return;
    cerrar();
    try { await Hoja.api('resolver', { id: sid, estado: 'rechazada' }); pendientes = pendientes.filter(x => x.id !== sid); await traerSolicitudes(); avisar('Solicitud rechazada.'); }
    catch (e) { avisar(e.message); }
    pintar();
  },
  'ver-solicitudes'(k) { verRechazadas = !!k; dibujarSolicitudes(); },
  async reabrir(sid) {
    cerrar();
    try { await Hoja.api('resolver', { id: sid, estado: 'pendiente' }); verRechazadas = false; await traerSolicitudes(); avisar('Volvió a pendientes.'); }
    catch (e) { avisar(e.message); }
  },
  sincronizar: async () => { await Hoja.sincronizar(); avisar(Hoja.mensaje || 'Sincronizado.'); },
  pin() {
    const cambia = Bloqueo.activo;
    if (!cambia && !Hoja.config?.clave) return avisar('Primero conectá Google Sheets: su clave sirve para recuperar el PIN.');
    pedirPin(cambia ? 'Cambiar PIN' : 'Crear PIN', (cambia ? campo('PIN actual', 'actual', '', CAMPO_PIN) : '') +
      campo('PIN nuevo (4 números)', 'nuevo', '', CAMPO_PIN) + campo('Repetí el PIN nuevo', 'otra', '', CAMPO_PIN), async d => {
      if (d.nuevo !== d.otra) return 'Los dos PIN nuevos no coinciden.';
      if (cambia) { const error = await Bloqueo.probar(d.actual); if (error) return error; }
      const clave = Hoja.config?.clave;
      if (!clave) return 'Conectá Google Sheets para poder cambiar el PIN.';
      await Bloqueo.crear(d.nuevo, clave);
      cerrar(); pintar(); avisar('Bloqueo activado.');
    });
  },
  'quitar-pin'() {
    pedirPin('Quitar bloqueo', campo('PIN actual', 'actual', '', CAMPO_PIN), async d => {
      const error = await Bloqueo.probar(d.actual);
      if (error) return error;
      Bloqueo.quitar(); cerrar(); pintar(); avisar('Bloqueo quitado.');
    });
  },
  async huella() {
    if (!await Bloqueo.hayHuella()) return avisar('Este dispositivo no permite huella o rostro acá.');
    try { await Bloqueo.sumarHuella(); pintar(); avisar('Huella o rostro activado.'); }
    catch { avisar('No se pudo registrar la huella.'); }
  },
  desconectar() {
    if (!confirm('¿Desconectar este dispositivo? Los datos quedan acá y en la hoja.')) return;
    Hoja.desconectar(); pintar();
  },

  movimiento() {
    abrir(`<form><h2>Movimiento de caja</h2><div class="campos">
      <label>Tipo<select name="tipo"><option value="1">Ingreso</option><option value="-1">Egreso</option></select></label>
      ${campo('Importe ($)', 'importe', '', 'type="number" min="0.01" step="0.01" required')}
      ${campo('Concepto', 'concepto', '', 'required')}${campo('Fecha', 'fecha', hoy(), 'type="date" required')}</div>${pie('Guardar movimiento')}</form>`);
    alEnviar(d => {
      const importe = centavos(d.importe);
      if (!(importe > 0) || !d.concepto.trim() || !d.fecha) return 'Completá todos los campos.';
      db.movimientos.push({ id: id(), fecha: d.fecha, concepto: d.concepto.trim(), importe: importe * Number(d.tipo) });
      terminar('Movimiento guardado.');
    });
  },

  'anular-pago'(gid) {
    const g = db.pagos.find(x => x.id === gid);
    if (!confirm(`¿Anular el recibo ${g.numero} por ${plata(g.importe + (g.recargo || 0))}? El saldo vuelve a quedar pendiente.`)) return;
    g.anulado = true; terminar('Recibo anulado.');
  },
  'eliminar-prestamo'(pid) {
    const p = db.prestamos.find(x => x.id === pid);
    pedirBorrado(`Eliminar préstamo de ${cliente(p.clienteId).nombre}`, [p]);
  },
  'anular-prestamo'(pid) {
    const p = db.prestamos.find(x => x.id === pid);
    if (!confirm(`¿Anular el préstamo de ${plata(p.capital)} a ${cliente(p.clienteId).nombre}? Se quita también su salida de caja.`)) return;
    p.anulado = true; terminar('Préstamo anulado.');
  },
  exportar() {
    db.respaldo = hoy(); guardar();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(db)], { type: 'application/json' }));
    a.download = `respaldo-prestamos-${hoy()}.json`;
    a.click(); URL.revokeObjectURL(a.href); pintar();
  },
};

async function restaurar(archivo) {
  if (!archivo) return;
  try {
    const nuevo = { ...VACIA(), ...JSON.parse(await archivo.text()) };
    if (!['clientes', 'prestamos', 'pagos', 'movimientos'].every(k => Array.isArray(nuevo[k]))
      || !nuevo.prestamos.every(p => Array.isArray(p.cuotas) && nuevo.clientes.some(c => c.id === p.clienteId))
      || !nuevo.pagos.every(g => nuevo.prestamos.some(p => p.id === g.prestamoId))) throw 0;
    if (!confirm(`El respaldo tiene ${nuevo.clientes.length} clientes y ${nuevo.prestamos.length} préstamos. Reemplaza todo lo actual. ¿Continuar?`)) return;
    db = nuevo; datosRotos = false; Hoja.reemplazar(); guardar(); pintar(); avisar('Respaldo restaurado.');
  } catch { avisar('El archivo no es un respaldo válido.'); }
}

document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-accion]');
  if (b) acciones[b.dataset.accion](b.dataset.id);
});
addEventListener('hashchange', () => { cerrar(); pintar(); });
addEventListener('online', () => Hoja.sincronizar());
document.addEventListener('visibilitychange', () => { if (!document.hidden) { Hoja.sincronizar(); traerSolicitudes(); } });
setInterval(() => { if (!document.hidden) traerSolicitudes(); }, 120000);
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
pintar();
Hoja.sincronizar();
traerSolicitudes();
