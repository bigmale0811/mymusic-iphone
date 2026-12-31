// 把 App 本身存在手機，沒有網路也能打開。歌曲不經過這裡，都在 IndexedDB。
const VERSION = '0.3.0', CACHE = 'mymusic-app-' + VERSION;
const FILES = ['./', './styles.css', './manifest.webmanifest', './data/s2tw.txt', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  ...['app', 'chinese', 'karaoke', 'library', 'lrc', 'match', 'online', 'player', 'tags', 'version', 'youtube'].map(name => `./js/${name}.js`)];

self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(file => new Request(file, {cache: 'reload'}))))));
self.addEventListener('activate', event => event.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(key => key.startsWith('mymusic-app-') && key !== CACHE).map(key => caches.delete(key))))
  .then(() => self.clients.claim())));
self.addEventListener('message', event => { if (event.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  const key = request.mode === 'navigate' ? './' : request;
  event.respondWith(caches.open(CACHE).then(cache => cache.match(key, {ignoreSearch: true})).then(saved => saved || fetch(request)));
});
