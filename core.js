// Cálculos puros. Los importes se guardan en centavos (enteros).
(function (root) {
  const FREQ = {
    d: { nombre: 'Diaria', porMes: 30, porAnio: 360 },
    s: { nombre: 'Semanal', porMes: 52 / 12, porAnio: 52 },
    q: { nombre: 'Quincenal', porMes: 2, porAnio: 24 },
    m: { nombre: 'Mensual', porMes: 1, porAnio: 12 },
  };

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
      } else {
        out.push(iso(d));
        d.setUTCDate(d.getUTCDate() + (freq === 's' ? 7 : freq === 'q' ? 15 : 1));
        if (freq === 'd' && d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
      }
    }
    return out;
  }

  // Importe de cada cuota. tasaMensual en %. Cuotas redondeadas a pesos; la última ajusta.
  function plan({ capital, tasaMensual, n, freq, metodo, primerVto, totalFijo }) {
    const i = tasaMensual / 100 / FREQ[freq].porMes;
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
    return (Math.pow(1 + lo, FREQ[freq].porAnio) - 1) * 100;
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
    // Los cargados como "en curso" no mueven caja: la plata salió antes de usar la app.
    db.prestamos.filter(p => !p.anulado && !p.historico).forEach(p =>
      movs.push({ fecha: p.fecha, concepto: (p.producto ? 'Compra de ' + p.producto + ', venta' : 'Préstamo') + ' N.º ' + p.numero, importe: -(p.capital - p.gastos) }));
    db.pagos.filter(p => !p.anulado).forEach(p =>
      movs.push({ fecha: p.fecha, concepto: 'Cobro, recibo ' + p.numero, importe: p.importe + (p.recargo || 0) }));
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
    const tablaNueva = (local.tablasFecha || 0) >= (remoto.tablasFecha || 0) ? local : remoto;
    return {
      ...remoto, ...local, unidos,
      borrados: { ...remoto.borrados, ...local.borrados },
      vistas: { ...remoto.vistas, ...local.vistas },
      clientes: juntar('clientes').filter(c => !unidos[c.id] && !remoto.borrados?.[c.id] && !local.borrados?.[c.id]),
      prestamos: renumerar(juntar('prestamos').map(p => ({ ...p, clienteId: destino(p.clienteId) }))),
      pagos: renumerar(juntar('pagos')),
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

  const api = { GOOGLE, perfil, TOPE_NUEVO, FREQ, vencimientos, plan, costoAnual, estado, caja, waNumero, fusionar };
  if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
