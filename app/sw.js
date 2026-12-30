/**
 * sw.js: service worker mínimo.
 *
 * Estratégia "rede primeiro, cache como reserva": com internet você sempre
 * pega a versão nova do app; sem internet, abre a última versão salva.
 * Escolhi isso (e não "cache primeiro") porque você vai editar o código com
 * frequência e não quer ficar preso numa versão antiga.
 * Ao mudar a lista de arquivos, troque o número em CACHE.
 */
const CACHE = 'fita-led-v25';
const FILES = [
  './', 'index.html', 'style.css', 'simple.css', 'manifest.webmanifest',
  'js/app.js', 'js/simple.js', 'js/lights.js', 'js/version.js', 'js/musicsync.js', 'js/ble.js', 'js/protocol.js', 'js/scenes.js', 'js/themes.js', 'js/timer.js', 'js/spotify.js', 'js/sound.js', 'js/clock.js', 'js/native-ble.js', 'js/twitch-bridge.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  // apaga caches de versões antigas
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  // só arquivos do próprio app; Spotify e outras APIs passam direto, sem cache
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
