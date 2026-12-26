// Service worker : l'appli fonctionne hors ligne avec les dernières données téléchargées.
const VERSION = 'v1'
const SHELL = [
	'./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon-192.png',
	'js/app.js', 'js/config.js', 'js/data.js', 'js/store.js', 'js/ads.js', 'js/chart.js', 'js/scan.js', 'js/ocr-match.js',
]

self.addEventListener('install', (e) => {
	e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
	e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.endsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
	const url = new URL(e.request.url)
	if (e.request.method !== 'GET') return
	// Données : réseau d'abord (prix du jour), cache en secours
	if (url.pathname.includes('/data/')) {
		e.respondWith(fetch(e.request).then((res) => {
			const copy = res.clone(); caches.open('data-' + VERSION).then((c) => c.put(e.request, copy)); return res
		}).catch(() => caches.match(e.request)))
		return
	}
	// Images de cartes et moteur OCR : cache d'abord
	if (url.hostname === 'assets.tcgdex.net' || url.pathname.includes('/vendor/')) {
		e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
			if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open('assets-' + VERSION).then((c) => c.put(e.request, copy)) }
			return res
		})))
		return
	}
	if (url.origin === location.origin) e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)))
})
