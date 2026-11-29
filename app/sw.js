// Offline support: the app shell is cached so StudyTrack opens without a connection.
// Data lives in the page's storage and Google Drive, never in this cache.
// Bump VERSION whenever files change so installed copies pick up the update.
const VERSION = 'studytrack-web-20261129-115527';

const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'css/dashboard.css', 'css/subject.css', 'css/schedule.css', 'css/stats.css', 'css/notes.css', 'css/cards.css', 'css/settings.css',
  'js/main.js', 'js/ui/app.js', 'js/ui/dom.js', 'js/ui/icons.js', 'js/ui/shared.js',
  'js/core/alerts.js', 'js/core/ambient.js', 'js/core/cloud.js', 'js/core/config.js', 'js/core/importer.js', 'js/core/model.js', 'js/core/subjectTemplate.js',
  'js/core/store.js', 'js/core/templates.js', 'js/core/time.js',
  'js/screens/dashboard.js', 'js/screens/subject.js', 'js/screens/flipclock.js', 'js/screens/schedule.js', 'js/screens/stats.js',
  'js/screens/notes.js', 'js/screens/cards.js', 'js/screens/settings.js',
  'fonts/inter_regular.ttf', 'fonts/inter_medium.ttf', 'fonts/inter_semibold.ttf', 'fonts/inter_bold.ttf',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  // File by file, so one missing file can't block installing the rest.
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(f => c.add(f).catch(err => console.warn('not cached', f, err))))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Network first for the app's own files (fresh after an update), cache when offline.
// Google APIs and sign-in always go to the network.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))),
  );
});

// Tapping a notification brings StudyTrack to the front.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
