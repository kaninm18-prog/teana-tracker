// Teana Tracker service worker: opens the app without signal, or when the signal is slow.
// Files are fetched fresh when that takes under 3 seconds, otherwise the saved copy is used.
// Calls to Apps Script are never cached. Money Tracker and Wealth Planner share this github.io
// address and its cache storage, so only caches named "teana-tracker-…" are touched.
var CACHE = 'teana-tracker-v1';
var SHELL = ['./', './index.html', './manifest.json', './js/logic.js', './js/app.js'];

self.addEventListener('install', function(e) {
  e.waitUntil(caches.open(CACHE).then(function(c) { return c.addAll(SHELL); }).then(function() { return self.skipWaiting(); }));
});
self.addEventListener('activate', function(e) {
  e.waitUntil(caches.keys().then(function(keys) {
    return Promise.all(keys.filter(function(k) { return k.indexOf('teana-tracker-') === 0 && k !== CACHE; })
      .map(function(k) { return caches.delete(k); }));
  }).then(function() { return self.clients.claim(); }));
});
self.addEventListener('fetch', function(e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  var fresh = fetch(req).then(function(res) {
    if (res.ok) { var copy = res.clone(); caches.open(CACHE).then(function(c) { c.put(req, copy); }); }
    return res;
  });
  var saved = function() { return caches.match(req, { cacheName: CACHE, ignoreSearch: true }); };
  e.respondWith(new Promise(function(resolve, reject) {
    var timer = setTimeout(function() { saved().then(function(hit) { if (hit) resolve(hit); }); }, 3000);
    fresh.then(function(res) { clearTimeout(timer); resolve(res); }, function(err) {
      clearTimeout(timer);
      saved().then(function(hit) { if (hit) resolve(hit); else reject(err); });
    });
  }));
});
