// Cálculos puros. Los importes se guardan en centavos (enteros).
(function (root) {
  const FREQ = {
    d: { nombre: 'Diaria', porMes: 30, porAnio: 360 },
    s: { nombre: 'Semanal', porMes: 52 / 12, porAnio: 52 },
    q: { nombre: 'Quincenal', porMes: 2, porAnio: 24 },
    m: { nombre: 'Mensual', porMes: 1, porAnio: 12 },
  };

  // Además de las fijas, 'cN' es un período libre: una cuota cada N días.
  const frecuencia = f => FREQ[f] || { nombre: `Cada ${f.slice(1)} días`, porMes: 30 / f.slice(1), porAnio: 360 / f.slice(1), dias: Number(f.slice(1)) };

  const iso = d => d.toISOString().slice(0, 10);
  const fecha = s => new Date(s + 'T00:00:00Z');

  function vencimientos(primero, n, freq) {
    const base = fecha(primero), out = [];
    let d = new Date(base);
    if (freq === 'd' && d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
    for (let i = 0; i < n; i++) {
      if (freq === 'm') {
        const x = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + i, 1));
        const ultimo = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
        x.setUTCDate(Math.min(base.getUTCDate(), ultimo));
        out.push(iso(x));
      } else if (freq === 'q') {
        // Quincenal: dos días fijos por mes (15 y 30, 1 y 16…). Si el mes no llega, el último día.
        const dia = base.getUTCDate(), a = dia > 15 ? dia - 15 : dia, j = (dia > 15 ? 1 : 0) + i;
        const x = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + Math.floor(j / 2), 1));
        const ultimo = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
        x.setUTCDate(Math.min(j % 2 ? a + 15 : a, ultimo));
        out.push(iso(x));
      } else {
        out.push(iso(d));
        d.setUTCDate(d.getUTCDate() + (freq === 's' ? 7 : freq === 'd' ? 1 : frecuencia(freq).dias));
        if (freq === 'd' && d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
      }
    }
    return out;
  }

  // Importe de cada cuota. tasaMensual en %. Cuotas redondeadas a pesos; la última ajusta.
  function plan({ capital, tasaMensual, n, freq, metodo, primerVto, totalFijo }) {
    const i = tasaMensual / 100 / frecuencia(freq).porMes;
    let total, cuota;
    if (totalFijo) {
      total = totalFijo;
      cuota = total / n;
    } else if (metodo === 'frances' && i > 0) {
      cuota = capital * i / (1 - Math.pow(1 + i, -n));
      total = cuota * n;
    } else {
      total = capital * (1 + i * n);
      cuota = total / n;
    }
    total = Math.round(total / 100) * 100;
    cuota = Math.round(cuota / 100) * 100;
    if (cuota * (n - 1) >= total) cuota = Math.floor(total / n);
    return vencimientos(primerVto, n, freq).map((vto, k) => ({
      n: k + 1, vto, importe: k === n - 1 ? total - cuota * (n - 1) : cuota,
    }));
  }

  // Costo financiero efectivo anual: tasa que iguala lo entregado con las cuotas.
  function costoAnual(entregado, cuotas, freq) {
    const total = cuotas.reduce((a, c) => a + c.importe, 0);
    if (entregado <= 0) return null;
    if (total <= entregado) return 0;
    let lo = 0, hi = 10;
    for (let k = 0; k < 100; k++) {
      const r = (lo + hi) / 2;
      const va = cuotas.reduce((a, c, j) => a + c.importe / Math.pow(1 + r, j + 1), 0);
      if (va > entregado) lo = r; else hi = r;
    }
    return (Math.pow(1 + lo, frecuencia(freq).porAnio) - 1) * 100;
  }

  // Los pagos se imputan a las cuotas más viejas primero.
  function estado(prestamo, pagos, hoy) {
    let resto = (prestamo.cobradoAntes || 0) + pagos.filter(p => p.prestamoId === prestamo.id && !p.anulado)
      .reduce((a, p) => a + p.importe, 0);
    const pagado = resto;
    const cuotas = prestamo.cuotas.map(c => {
      const abonado = Math.min(resto, c.importe);
      resto -= abonado;
      const saldo = c.importe - abonado;
      const atraso = saldo > 0 && c.vto < hoy ? Math.round((fecha(hoy) - fecha(c.vto)) / 864e5) : 0;
      return { ...c, abonado, saldo, atraso };
    });
    const saldo = cuotas.reduce((a, c) => a + c.saldo, 0);
    const vencido = cuotas.filter(c => c.atraso > 0).reduce((a, c) => a + c.saldo, 0);
    const atraso = Math.max(0, ...cuotas.map(c => c.atraso));
    const situacion = prestamo.anulado ? 'anulado' : saldo === 0 ? 'cancelado' : vencido > 0 ? 'mora' : 'al-dia';
    // Capital pendiente: proporción del capital que falta cobrar.
    const capitalPendiente = saldo === 0 ? 0 : Math.round(prestamo.capital * saldo / (saldo + pagado) / 100) * 100;
    return { cuotas, saldo, pagado, vencido, atraso, situacion, capitalPendiente, proxima: cuotas.find(c => c.saldo > 0) };
  }

  // La caja se deriva de préstamos, pagos y movimientos manuales.
  function caja(db) {
    const movs = [];
    // Con el nombre en el concepto, en Caja se puede buscar por cliente.
    const de = prestamoId => {
      const p = db.prestamos.find(x => x.id === prestamoId), c = p && (db.clientes || []).find(x => x.id === p.clienteId);
      return c ? ' · ' + c.nombre : '';
    };
    // Los cargados como "en curso" no mueven caja: la plata salió antes de usar la app.
    db.prestamos.filter(p => !p.anulado && !p.historico).forEach(p =>
      movs.push({ fecha: p.fecha, concepto: (p.producto ? 'Compra de ' + p.producto + ', venta' : 'Préstamo') + de(p.id), importe: -(p.capital - p.gastos) }));
    db.pagos.filter(p => !p.anulado).forEach(p =>
      movs.push({ fecha: p.fecha, concepto: 'Cobro, recibo ' + p.numero + de(p.prestamoId), importe: p.importe + (p.recargo || 0) }));
    db.movimientos.forEach(m => movs.push({ ...m }));
    return movs.sort((a, b) => b.fecha.localeCompare(a.fecha));
  }

  // Número argentino para wa.me (549 + característica + número). null si no se puede armar.
  function waNumero(tel) {
    let d = String(tel || '').replace(/\D/g, '').replace(/^00/, '');
    if (d.startsWith('54') && d.length > 10) d = d.slice(2);
    if (d.startsWith('9') && d.length === 11) d = d.slice(1);
    d = d.replace(/^0/, '');
    return d.length === 10 ? '549' + d : null;
  }

  // Junta los datos de dos dispositivos sin perder cobros. Lo local gana; una anulación nunca se deshace.
  function fusionar(remoto, local) {
    const unidos = { ...remoto.unidos, ...local.unidos };
    const destino = i => { const vistos = new Set(); while (unidos[i] && !vistos.has(i)) { vistos.add(i); i = unidos[i]; } return i; };
    const clave = x => x.id || [x.fecha, x.concepto, x.importe].join('|');
    const juntar = k => {
      const m = new Map();
      (remoto[k] || []).forEach(x => m.set(clave(x), x));
      (local[k] || []).forEach(x => {
        const r = m.get(clave(x));
        const n = r ? { ...r, ...x } : { ...x };
        if (r?.anulado || x.anulado) n.anulado = true;
        if (r?.ultimoAviso > (x.ultimoAviso || '')) n.ultimoAviso = r.ultimoAviso;
        m.set(clave(x), n);
      });
      return [...m.values()];
    };
    // Dos dispositivos pueden haber usado el mismo número de préstamo o recibo.
    const renumerar = lista => {
      const usados = new Set();
      let max = lista.reduce((a, x) => Math.max(a, x.numero), 0);
      return lista.map(x => {
        const n = usados.has(x.numero) ? { ...x, numero: ++max } : x;
        usados.add(n.numero);
        return n;
      });
    };
    // Lo eliminado a propósito no vuelve desde otro dispositivo.
    const vigente = x => !remoto.borrados?.[x.id] && !local.borrados?.[x.id];
    const tablaNueva = (local.tablasFecha || 0) >= (remoto.tablasFecha || 0) ? local : remoto;
    return {
      ...remoto, ...local, unidos,
      borrados: { ...remoto.borrados, ...local.borrados },
      vistas: { ...remoto.vistas, ...local.vistas },
      clientes: juntar('clientes').filter(c => !unidos[c.id] && vigente(c)),
      prestamos: renumerar(juntar('prestamos').filter(vigente).map(p => ({ ...p, clienteId: destino(p.clienteId) }))),
      pagos: renumerar(juntar('pagos').filter(vigente)),
      movimientos: juntar('movimientos'),
      tablas: tablaNueva.tablas, tablasFecha: tablaNueva.tablasFecha,
    };
  }

  const TOPE_NUEVO = 10000000; // $100.000 en centavos

  // Cuánto puede pedir un cliente según cómo pagó. `tarde` son cuotas saldadas después del vencimiento.
  function perfil(db, clienteId, hoy) {
    const prestamos = db.prestamos.filter(p => p.clienteId === clienteId && !p.anulado)
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero);
    if (!prestamos.length) return { tipo: 'nuevo', tope: TOPE_NUEVO, ultimo: 0, vencidas: 0, atraso: 0, tarde: 0 };
    let vencidas = 0, atraso = 0, tarde = 0, pagadas = 0;
    prestamos.forEach(p => {
      const e = estado(p, db.pagos, hoy);
      vencidas += e.cuotas.filter(c => c.atraso > 0).length;
      atraso = Math.max(atraso, e.atraso);
      pagadas += e.cuotas.filter(c => c.saldo === 0).length;
      const pagos = db.pagos.filter(g => g.prestamoId === p.id && !g.anulado).sort((a, b) => a.fecha.localeCompare(b.fecha));
      if (pagos.some(g => g.recargo > 0)) tarde++;
      if (p.historico) return; // lo importado no tiene las fechas reales de pago
      let meta = 0;
      p.cuotas.forEach(c => {
        meta += c.importe;
        let junta = p.cobradoAntes || 0;
        if (junta >= meta) return;
        const g = pagos.find(x => (junta += x.importe) >= meta);
        if (g && g.fecha > c.vto) tarde++;
      });
    });
    const ultimo = prestamos[prestamos.length - 1].capital;
    const base = { ultimo, vencidas, atraso, tarde };
    if (vencidas || tarde) return { ...base, tipo: 'moras', tope: ultimo };
    if (!pagadas) return { ...base, tipo: 'sin-pagos', tope: ultimo };
    return { ...base, tipo: 'cumple', tope: Math.round(ultimo * 1.5 / 100) * 100 };
  }

  // Dirección del script de Google. Al estar acá, el link del formulario solo lleva el código.
  const GOOGLE = 'https://script.google.com/macros/s/AKfycbx_Z6-bWBM720xnXGLLhKf7LKfUjYu6lGSc6L53EJXC626RpQEz9Tmt6HNnPphK3SLKcw/exec';

  // PDF A4 sin librerías, con forma de comprobante de app de pagos: tarjeta, importe grande y filas.
  // filas: [rótulo, valor, color]. Con muchas filas van en una línea cada una y en varias páginas.
  function pdf({ titulo, subtitulo, destacado, nombre, filas, icono, firma }) {
    // Las fuentes básicas de PDF usan Latin-1: un carácter es un byte.
    const limpio = s => String(s).replace(/\u00a0|\u202f/g, ' ').replace(/[^\x20-\x7e\xa1-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
    const TINTA = '0.08 0.13 0.11', GRIS = '0.37 0.42 0.39', VERDE = '0.059 0.239 0.188';
    const txt = (x, y, s, tam = 12, negrita = false, color = TINTA) => `BT /F${negrita ? 2 : 1} ${tam} Tf ${color} rg ${x} ${y} Td (${limpio(s)}) Tj ET\n`;
    const caja = (x, y, w, h, r, color) => {
      const k = r * 0.55;
      return `${color} rg ${x + r} ${y} m ${x + w - r} ${y} l ${x + w - r + k} ${y} ${x + w} ${y + r - k} ${x + w} ${y + r} c ${x + w} ${y + h - r} l ${x + w} ${y + h - r + k} ${x + w - r + k} ${y + h} ${x + w - r} ${y + h} c ${x + r} ${y + h} l ${x + r - k} ${y + h} ${x} ${y + h - r + k} ${x} ${y + h - r} c ${x} ${y + r} l ${x} ${y + r - k} ${x + r - k} ${y} ${x + r} ${y} c f\n`;
    };
    const linea = y => `0.9 0.9 0.9 RG 1 w 109 ${y} m 486 ${y} l S\n`;
    const fondo = () => `0.94 0.94 0.93 rg 0 0 595 842 re f\n` + caja(77, 50, 441, 742, 16, '1 1 1');
    const compacto = filas.length > 8;
    const paginas = [];
    let pag = fondo() + caja(77, 760, 441, 32, 16, VERDE) + `${VERDE} rg 77 760 441 16 re f\n`;
    // Círculo con tilde (pago recibido) o con signo pesos (cuota a pagar).
    pag += caja(109, 660, 44, 44, 22, icono === 'ok' ? '0 0.6 0.35' : VERDE) +
      (icono === 'ok' ? '1 1 1 RG 4 w 1 J 1 j 121 682 m 128 675 l 142 690 l S\n' : txt(124, 673, '$', 24, true, '1 1 1'));
    pag += txt(167, 686, titulo, 15, true) + txt(167, 668, subtitulo, 11, false, GRIS);
    let y = 626;
    if (destacado) { pag += txt(109, y, destacado[0], 12, false, GRIS) + txt(109, y - 36, destacado[1], 34, true); y -= 64; }
    if (nombre) { pag += txt(109, y, nombre, 16, true); y -= 20; }
    pag += linea(y); y -= 28;
    for (const [a, b, color] of filas) {
      if (y < (firma ? 160 : 90)) { paginas.push(pag); pag = fondo(); y = 752; }
      if (compacto) {
        pag += txt(109, y, a, 11) + txt(370, y, b, 11, true, color) + linea(y - 9);
        y -= 27;
      } else {
        pag += txt(109, y, a, 11, false, GRIS) + txt(109, y - 19, b, 15, true, color) + linea(y - 32);
        y -= 54;
      }
    }
    if (firma) pag += `${GRIS} RG 1 w 300 105 m 486 105 l S\n` + txt(378, 90, 'Firma', 10, false, GRIS);
    paginas.push(pag);
    const fuente = n => `<< /Type /Font /Subtype /Type1 /BaseFont /${n} /Encoding /WinAnsiEncoding >>`;
    const obj = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${paginas.length} /Kids [${paginas.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
      fuente('Helvetica'), fuente('Helvetica-Bold')];
    paginas.forEach((c, i) => obj.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${c.length} >>\nstream\n${c}endstream`));
    let out = '%PDF-1.4\n';
    const pos = obj.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
    const xref = out.length;
    out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${pos.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Uint8Array.from(out, ch => ch.charCodeAt(0));
  }

  const api = { frecuencia, pdf, GOOGLE, perfil, TOPE_NUEVO, FREQ, vencimientos, plan, costoAnual, estado, caja, waNumero, fusionar };
  if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
