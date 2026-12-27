// Service worker: the app works offline with the last downloaded data.
const VERSION = 'v8'
const SHELL = [
	'./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-96.png',
	'js/app.js', 'js/config.js', 'js/data.js', 'js/store.js', 'js/ads.js', 'js/chart.js', 'js/scan.js', 'js/ocr-match.js',
	'js/i18n.js', 'js/games.js', 'fonts/archivo-var-latin.woff2',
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
	// Data: network first (today's prices), cache as a fallback
	if (url.pathname.includes('/data/')) {
		e.respondWith(fetch(e.request).then((res) => {
			const copy = res.clone(); caches.open('data-' + VERSION).then((c) => c.put(e.request, copy)); return res
		}).catch(() => caches.match(e.request)))
		return
	}
	// Card images and the OCR engine: cache first
	if (['assets.tcgdex.net', 'cards.scryfall.io', 'tcgplayer-cdn.tcgplayer.com'].includes(url.hostname) || url.pathname.includes('/vendor/')) {
		e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
			if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open('assets-' + VERSION).then((c) => c.put(e.request, copy)) }
			return res
		})))
		return
	}
	// The app itself: network first, so a new version shows up at the next launch; cache when offline
	if (url.origin === location.origin) {
		// no-cache: always asks the server (a cheap 304 when nothing changed), never a 10-minute-old copy
		e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
			if (res.ok) { const copy = res.clone(); caches.open('shell-' + VERSION).then((c) => c.put(e.request, copy)) }
			return res
		}).catch(() => caches.match(e.request, { ignoreSearch: true })))
	}
})
