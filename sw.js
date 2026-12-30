// Primero la red (para recibir cambios); sin conexión, la copia guardada. Nunca guarda archivos de datos.
const CACHE = 'mis-prestamos-v30';
const ARCHIVOS = ['./index.html', './estilos.css', './core.js', './sync.js', './bloqueo.js', './formulario.html', './f.html', './app.js', './manifest.webmanifest', './icono-180.png', './icono-192.png', './icono-512.png'];
const URLS = ARCHIVOS.map(a => new URL(a, self.location).href);
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  let url = e.request.url.split(/[?#]/)[0];
  if (url === new URL('./', self.location).href) url = URLS[0];
  if (e.request.method !== 'GET' || !URLS.includes(url)) return;
  // no-cache: pregunta siempre por la versión nueva, sin esperar los 10 minutos de GitHub.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(url, copia)); }
    return r;
  }).catch(() => caches.match(url)));
});
