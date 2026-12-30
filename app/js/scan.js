// Camera and continuous card recognition (Tesseract.js, running on the phone).
//
// Every ~300 ms the frame inside the on-screen frame is cut out. When the picture is still and sharp
// enough, the reader reads the printed code (set code + number, or Yu-Gi-Oh! printing code), then the
// name if needed, and the result is handed to the app. After a card is recognized, the scanner waits
// for the picture to change (next card) before reading again. A black or flat picture, or one that
// stays the same after three empty reads, pauses the reading; nothing runs while the app is hidden.
import { CONFIG } from './config.js'
import { GAMES } from './games.js'
import { guessGame, parseHp } from './ocr-match.js'

const CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/&-• '
let worker = null, workerPromise = null
export const ocrStats = { reads: 0, nativeMs: null }

function loadScript(src) {
	return new Promise((resolve, reject) => {
		if (window.Tesseract) return resolve()
		const s = document.createElement('script')
		s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('OCR not found'))
		document.head.appendChild(s)
	})
}
// ---------- native reading (Android app) ----------
// In the APK, ML Kit reads the whole card in one go on the phone (TextReaderPlugin.java); the lines
// come back with their position and are sorted into the card's zones here. Tesseract (WebAssembly)
// stays for the website, and as a fallback if the native reader fails.
let nativeBroken = false
const nativeReader = () => {
	const cap = window.Capacitor
	if (nativeBroken || !cap?.isNativePlatform?.() || !cap.isPluginAvailable?.('TextReader')) return null
	return cap.Plugins?.TextReader ?? null
}
export const usesNativeReader = () => !!nativeReader()

/** All the text lines of a card picture, positions as fractions of the picture. */
async function nativeLines(card) {
	const image = card.toDataURL('image/jpeg', 0.88).split(',')[1]
	ocrStats.reads++
	const r = await nativeReader().read({ image })
	ocrStats.nativeMs = r.ms
	return (r.lines ?? []).map((l) => ({ text: l.text, x0: l.x0 / r.width, y0: l.y0 / r.height, x1: l.x1 / r.width, y1: l.y1 / r.height }))
}
/** Text of the lines inside a zone [top, bottom, left, right], top to bottom, left to right. */
export function zoneText(lines, [y0, y1, x0, x1]) {
	const inside = lines.filter((l) => {
		const cy = (l.y0 + l.y1) / 2, cx = (l.x0 + l.x1) / 2
		return cy >= y0 && cy <= y1 && (cx >= x0 && cx <= x1 || (l.x0 < x1 && l.x1 > x0 && Math.min(l.x1, x1) - Math.max(l.x0, x0) > (l.x1 - l.x0) * 0.6))
	}).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
	const rows = []
	for (const l of inside) {
		const row = rows.find((r) => Math.abs((r.y0 + r.y1) / 2 - (l.y0 + l.y1) / 2) < (l.y1 - l.y0) * 0.6)
		if (row) { row.items.push(l); row.y0 = Math.min(row.y0, l.y0); row.y1 = Math.max(row.y1, l.y1) } else rows.push({ y0: l.y0, y1: l.y1, items: [l] })
	}
	return rows.map((r) => r.items.sort((a, b) => a.x0 - b.x0).map((l) => l.text).join(' ')).join('\n')
}
const span = (a, b) => [Math.min(a[0], b?.[0] ?? a[0]), Math.max(a[1], b?.[1] ?? a[1]), Math.min(a[2], b?.[2] ?? a[2]), Math.max(a[3], b?.[3] ?? a[3])]

/** Same as readCard, from the lines already read: every zone is free, so the name and HP always count. */
function readCardFromLines(lines, game, lang, index) {
	const g = GAMES[game]
	const texts = { code: zoneText(lines, span(g.ocr.code[0], g.ocr.code[1])), name: zoneText(lines, g.ocr.name) }
	if (g.ocr.extra) texts.extra = zoneText(lines, g.ocr.extra)
	const parsed = g.parse(texts)
	if (g.ocr.hp) { texts.hp = zoneText(lines, g.ocr.hp); parsed.hp = parseHp(texts.hp) ?? parseHp(texts.name) }
	const results = g.match(parsed, texts.name, lang, index)
	return { texts, parsed, results, strong: isStrong(results) }
}

export async function getOcr() {
	if (nativeReader()) return null       // the native reader needs nothing loaded
	if (worker) return worker
	workerPromise ??= (async () => {
		await loadScript('vendor/tesseract/tesseract.min.js')
		const base = new URL('vendor/tesseract/', location.href).href
		worker = await window.Tesseract.createWorker('eng', 1, {
			workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base + 'lang',
			gzip: CONFIG.ocrGzip !== false, workerBlobURL: false,
			// The model ships with the app: no copy in the browser database (it would also fill 5 MB of
			// the 25 MB Android backup, which is meant for the binders)
			cacheMethod: 'none',
		})
		try { indexedDB.deleteDatabase('keyval-store') } catch { /* copy left by an older version */ }
		// Count the reads, for the timing shown in the scanner (Profile › show reading times)
		const recognize = worker.recognize.bind(worker)
		worker.recognize = (...a) => { ocrStats.reads++; return recognize(...a) }
		return worker
	})()
	return workerPromise
}

// ---------- image helpers ----------
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }

/** Small grey thumbnail, to tell whether the picture moves or changed card. */
function thumb(src) {
	const c = canvas(24, 34), ctx = c.getContext('2d', { willReadFrequently: true })
	ctx.drawImage(src, 0, 0, 24, 34)
	const px = ctx.getImageData(0, 0, 24, 34).data, out = new Uint8Array(24 * 34)
	for (let i = 0; i < out.length; i++) out[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10
	return out
}
function diff(a, b) {
	if (!a || !b) return 255
	let s = 0
	for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
	return s / a.length
}
/**
 * Brightness and contrast of a small grey picture. A black picture (lens covered, phone face down,
 * in a pocket) or a flat one (a bare table, the ceiling) has nothing to read.
 */
function level(th) {
	let sum = 0, sq = 0
	for (const v of th) { sum += v; sq += v * v }
	const mean = sum / th.length
	return { mean, std: Math.sqrt(Math.max(0, sq / th.length - mean * mean)) }
}
export function emptyPicture(src) {
	const { mean, std } = level(thumb(src))
	return mean < 24 ? 'dark' : std < 7 ? 'flat' : null
}
/** Sharpness of a region: variance of the Laplacian (higher = sharper). */
export function sharpness(src, [y0, y1, x0, x1]) {
	const sw = src.width * (x1 - x0), sh = src.height * (y1 - y0)
	const w = 360, h = Math.max(8, Math.round(360 * sh / sw))
	const c = canvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true })
	ctx.drawImage(src, src.width * x0, src.height * y0, sw, sh, 0, 0, w, h)
	const px = ctx.getImageData(0, 0, w, h).data
	const g = new Float32Array(w * h)
	for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10
	let sum = 0, sum2 = 0, n = 0
	for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
		const i = y * w + x
		const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]
		sum += l; sum2 += l * l; n++
	}
	const m = sum / n
	return sum2 / n - m * m
}

/** One band of the card, enlarged and contrast-stretched for the reader.
 *  mode 'adaptive' thresholds against the local average instead: needed when a bright area
 *  (a text box) sits next to the printed code and fools a global threshold. */
export function strip(card, [y0, y1, x0, x1], mode = 'stretch') {
	const sx = card.width * x0, sy = card.height * y0, sw = card.width * (x1 - x0), sh = card.height * (y1 - y0)
	// Same scale for every band, from the card height: printed text then comes out at a size the
	// reader handles well (too large fails as much as too small)
	const scale = Math.min(4, Math.max(0.5, 1500 / card.height))
	const c = canvas(Math.round(sw * scale), Math.round(sh * scale))
	const ctx = c.getContext('2d', { willReadFrequently: true })
	ctx.imageSmoothingQuality = 'high'
	ctx.drawImage(card, sx, sy, sw, sh, 0, 0, c.width, c.height)
	const img = ctx.getImageData(0, 0, c.width, c.height), px = img.data
	const hist = new Uint32Array(256)
	for (let i = 0; i < px.length; i += 4) { const g = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000 | 0; px[i] = g; hist[g]++ }
	const n = px.length / 4
	let lo = 0, hi = 255, acc = 0
	for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break } }
	acc = 0
	for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break } }
	const k = 255 / Math.max(1, hi - lo)
	for (let i = 0; i < px.length; i += 4) { const g = Math.max(0, Math.min(255, (px[i] - lo) * k)); px[i] = px[i + 1] = px[i + 2] = g }
	if (mode === 'adaptive') adaptive(px, c.width, c.height)
	ctx.putImageData(img, 0, 0)
	return c
}
function adaptive(px, w, h) {
	const r = Math.max(10, Math.round(Math.min(w, h) / 5))
	const sum = new Float64Array((w + 1) * (h + 1))
	for (let y = 0; y < h; y++) {
		let row = 0
		for (let x = 0; x < w; x++) { row += px[(y * w + x) * 4]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row }
	}
	const out = new Uint8Array(w * h)
	for (let y = 0; y < h; y++) {
		const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1)
		for (let x = 0; x < w; x++) {
			const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1)
			const n = (yb - ya) * (xb - xa)
			const m = (sum[yb * (w + 1) + xb] - sum[ya * (w + 1) + xb] - sum[yb * (w + 1) + xa] + sum[ya * (w + 1) + xa]) / n
			out[y * w + x] = px[(y * w + x) * 4] < m - 12 ? 0 : 255
		}
	}
	for (let i = 0; i < out.length; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = out[i]
}

/** Cuts the on-screen frame out of the video (shown with object-fit: cover). */
export function cropToGuide(video, container, guide, maxH = 1400) {
	const vw = video.videoWidth, vh = video.videoHeight
	const cr = container.getBoundingClientRect(), gr = guide.getBoundingClientRect()
	const scale = Math.max(cr.width / vw, cr.height / vh)
	const offX = (cr.width - vw * scale) / 2, offY = (cr.height - vh * scale) / 2
	const sx = (gr.left - cr.left - offX) / scale, sy = (gr.top - cr.top - offY) / scale
	const sw = gr.width / scale, sh = gr.height / scale
	const k = Math.min(1, maxH / sh)
	const c = canvas(Math.round(sw * k), Math.round(sh * k))
	c.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height)
	return c
}

/** A photo from the gallery or camera app, reduced on decode so it does not fill the phone's memory. */
export async function photoToCard(file) {
	let bmp
	try { bmp = await createImageBitmap(file, { resizeWidth: 1400, resizeQuality: 'high' }) } catch { bmp = await createImageBitmap(file) }
	const ratio = 63 / 88
	let cw = bmp.width, ch = cw / ratio
	if (ch > bmp.height) { ch = bmp.height; cw = ch * ratio }
	const c = canvas(Math.round(cw), Math.round(ch))
	c.getContext('2d').drawImage(bmp, (bmp.width - cw) / 2, (bmp.height - ch) / 2, cw, ch, 0, 0, c.width, c.height)
	bmp.close?.()
	return c
}

/** Reads one card picture and returns what was read and the matching cards. */
export async function readCard(card, game, lang, index) {
	const g = GAMES[game]
	const w = await getOcr()
	const texts = {}
	await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: CODE_CHARS })
	texts.code = (await w.recognize(strip(card, g.ocr.code[0]))).data.text
	let parsed = g.parse(texts)
	const hasId = (p) => p.num || p.key || p.passcode
	// Retries, cheapest first: local threshold on the same band, then a wider band
	for (const [region, mode] of [[g.ocr.code[0], 'adaptive'], [g.ocr.code[1], 'stretch']]) {
		if (hasId(parsed) || !region) break
		texts.code += '\n' + (await w.recognize(strip(card, region, mode))).data.text
		parsed = g.parse(texts)
	}
	if (game === 'yugioh' && !parsed.key && g.ocr.extra) {
		texts.extra = (await w.recognize(strip(card, g.ocr.extra))).data.text
		if (!/\d{8}/.test(texts.extra)) texts.extra += ' ' + (await w.recognize(strip(card, g.ocr.extra, 'adaptive'))).data.text
		parsed = g.parse(texts)
	}
	let results = g.match(parsed, '', lang, index)
	const clear = results[0]?.score >= 3 && !(results[1] && results[1].score >= results[0].score - 0.3)
	if (!clear) {
		await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' })
		texts.name = (await w.recognize(strip(card, g.ocr.name))).data.text
		// Pokémon: the HP, top right, big print; tells apart two cards of the same name
		if (g.ocr.hp) {
			await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: 'HPVKOo0123456789 ' })
			texts.hp = (await w.recognize(strip(card, g.ocr.hp))).data.text
			parsed.hp = parseHp(texts.hp) ?? parseHp(texts.name)
		}
		results = g.match(parsed, texts.name, lang, index)
	}
	return { texts, parsed, results, strong: isStrong(results) }
}

// ---------- which game is it? (guessGame in ocr-match.js) ----------
export const BOTTOM = [0.86, 0.995, 0, 1]
async function readGame(card, game, ctx, lines = null) {
	const index = await ctx.getIndex(game)
	const r = { ...(lines ? readCardFromLines(lines, game, ctx.lang(game), index) : await readCard(card, game, ctx.lang(game), index)), game }
	return withJapanese(r, index, ctx)
}
/** A Japanese Pokémon set code: its catalog is loaded only when such a card shows up. */
async function withJapanese(r, index, ctx) {
	if (r.game === 'pokemon' && !r.results.length && !index.cards.ja && (r.parsed.codes ?? []).some((c) => (index.byCode.get(c) ?? []).some((i) => index.sets[i].rg === 'ja'))) {
		ctx.onStatus?.('catalog', r.game)
		const ja = await ctx.getIndex(r.game, { ja: true })
		r.results = GAMES.pokemon.match(r.parsed, r.texts.name ?? '', 'ja', ja)
		r.strong = isStrong(r.results)
	}
	return r
}

/** Native reading: one ML Kit pass over the whole card, then every game is tried on the same lines. */
async function readAnyNative(card, ctx) {
	let lines
	try { lines = await nativeLines(card) }
	catch (e) { console.warn('native reader', e); nativeBroken = true; return readAny(card, ctx) }
	if (ctx.only) return readGame(card, ctx.only, ctx, lines)
	let first = null
	if (ctx.sticky) {
		first = await readGame(card, ctx.sticky, ctx, lines)
		if (first.results[0]?.score >= 3) return first
	}
	const texts = { bottom: zoneText(lines, BOTTOM), mid: zoneText(lines, GAMES.yugioh.ocr.code[1]) }
	const guesses = guessGame(texts, ctx.codeSets, ctx.sticky).filter((x) => x.game !== ctx.sticky && x.score >= 1.5)
	for (const { game } of guesses.slice(0, 2)) {
		ctx.onStatus?.('catalog', game)
		const r = await readGame(card, game, ctx, lines)
		ctx.onStatus?.('reading')
		if (r.results.length && (!first?.results.length || r.results[0].score > first.results[0].score)) return r
	}
	return first ?? { texts: { code: texts.bottom }, parsed: {}, results: [], strong: false, game: null }
}
const isStrong = (results) => !!results[0] && results[0].score >= 3 && !(results[1] && results[1].score >= results[0].score - 0.3)

export async function readAny(card, ctx) {
	if (nativeReader()) return readAnyNative(card, ctx)
	if (ctx.only) return readGame(card, ctx.only, ctx)     // game picked by the user: no guessing
	let first = null
	if (ctx.sticky) {
		first = await readGame(card, ctx.sticky, ctx)
		if (first.results[0]?.score >= 3) return first
	}
	const w = await getOcr()
	await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: CODE_CHARS })
	const texts = { bottom: (await w.recognize(strip(card, BOTTOM))).data.text }
	// A bright text box next to the printed line can fool the global threshold: local threshold then
	if ((texts.bottom.match(/[A-Z0-9]/gi) ?? []).length < 4) texts.bottom += '\n' + (await w.recognize(strip(card, BOTTOM, 'adaptive'))).data.text
	if (!/(OP|EB|ST|PRB)\s?\d{2}\s?-|\d\s*\/\s*\d/.test(texts.bottom.toUpperCase())) texts.mid = (await w.recognize(strip(card, GAMES.yugioh.ocr.code[0], 'adaptive'))).data.text
	const guesses = guessGame(texts, ctx.codeSets, ctx.sticky).filter((x) => x.game !== ctx.sticky && x.score >= 1.5)
	for (const { game } of guesses.slice(0, 1)) {
		ctx.onStatus?.('catalog', game)
		const r = await readGame(card, game, ctx)
		ctx.onStatus?.('reading')
		if (r.results.length && (!first?.results.length || r.results[0].score > first.results[0].score)) return r
	}
	return first ?? { texts, parsed: {}, results: [], strong: false, game: null }
}

// ---------- the scanner ----------
export class Scanner {
	constructor(opts) {
		Object.assign(this, opts)   // video, container, guide, onStatus, onResult, onTiming, getContext (see readAny)
		this.timer = null; this.busy = false; this.paused = false
		this.prev = null; this.lock = null; this.changed = 0; this.lastTop = null; this.misses = 0
	}
	caps() { return this.track?.getCapabilities?.() ?? {} }

	/** Opens the camera (the reading loop starts with run()). plain: the simplest request, for phones that refuse the size asked. */
	async start(deviceId, { plain = false } = {}) {
		if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera')
		this.stopStream()
		const video = plain ? { facingMode: 'environment' }
			: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 2560 }, height: { ideal: 1440 } }
		try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video }) }
		catch (e) {
			if (!plain || e?.name === 'NotAllowedError') throw e
			this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
		}
		this.track = this.stream.getVideoTracks()[0]
		this.video.srcObject = this.stream
		await this.video.play().catch(() => {})   // autoplay + muted: plays anyway once the stream is attached
		await this.focusContinuous()
	}
	run() { if (this.running) return; this.running = true; this.schedule(400) }
	stopStream() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.track = null }
	stop() { this.running = false; clearTimeout(this.timer); this.stopStream() }
	pause() { this.paused = true }
	resume({ unlock = false } = {}) { if (unlock) this.lock = null; this.paused = false; this.lastTop = null; this.idle = null; this.misses = 0 }

	/**
	 * Back cameras, best first for reading a card at 15-25 cm: phones often hand out the ultra-wide or
	 * a fixed-focus lens by default. Each one is opened for a moment to read what it can do; the main
	 * lens has continuous focus, the flash, the highest resolution and is usually "camera 0".
	 * Needs the camera permission (for the labels); stops the current stream.
	 */
	async rankCameras() {
		const all = await this.cameras()
		if (all.length < 2) return all
		this.stopStream()
		const scored = []
		for (const d of all) {
			let caps = {}
			try {
				const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: d.deviceId } } })
				caps = st.getVideoTracks()[0]?.getCapabilities?.() ?? {}
				st.getTracks().forEach((t) => t.stop())
			} catch { continue }
			let score = 0
			if ((caps.focusMode ?? []).includes('continuous')) score += 3
			if (caps.torch) score += 2
			if ((caps.width?.max ?? 0) >= 3000 || (caps.height?.max ?? 0) >= 3000) score += 1
			if (/(^|\D)0, facing back|camera2? 0\b/i.test(d.label)) score += 2
			if (/ultra|wide|macro|tele|depth|infrared/i.test(d.label)) score -= 3
			scored.push({ device: d, score })
		}
		scored.sort((a, b) => b.score - a.score)
		return scored.map((x) => x.device)
	}

	/** Back cameras (needs camera permission first, for the labels). */
	async cameras() {
		const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
		const back = all.filter((d) => /back|rear|arri|environment|0, facing back/i.test(d.label))
		return back.length ? back : all
	}
	async focusContinuous() {
		const modes = this.caps().focusMode ?? []
		if (modes.includes('continuous')) await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
	}
	/** Tap to focus at (x, y), fractions of the picture. Not every phone supports it. */
	async focusAt(x, y) {
		const caps = this.caps()
		try {
			const c = { pointsOfInterest: [{ x, y }] }
			if ((caps.focusMode ?? []).includes('single-shot')) c.focusMode = 'single-shot'
			await this.track.applyConstraints({ advanced: [c] })
			setTimeout(() => this.focusContinuous(), 2500)
			return true
		} catch { return false }
	}
	async setTorch(on) { await this.track?.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}) }

	schedule(ms = 300) { clearTimeout(this.timer); if (this.running) this.timer = setTimeout(() => this.tick(), ms) }

	async tick() {
		if (!this.running) return
		// App in the background or screen off: nothing runs until it is shown again
		if (document.hidden) { document.addEventListener('visibilitychange', () => this.schedule(150), { once: true }); return }
		if (this.paused || this.busy || !this.video.videoWidth) return this.schedule()
		if (!this.guide.isConnected || !this.guide.getBoundingClientRect().width) return this.schedule()
		let card
		try { card = cropToGuide(this.video, this.container, this.guide) } catch { return this.schedule() }
		if (!card.width || !card.height) return this.schedule()
		const th = thumb(card)
		// Black or flat picture: no card in front of the lens, the reading pauses and looks again each second
		const { mean, std } = level(th)
		if (mean < 24 || std < 7) { this.prev = th; this.idle = null; this.onStatus(mean < 24 ? 'dark' : 'empty'); return this.schedule(1000) }
		// The native reader is fast: every capture is read straight away, moving or not (a blurred
		// capture just reads nothing). With Tesseract, a moving card is not worth a read.
		const fast = usesNativeReader()
		const moving = !fast && diff(th, this.prev) > 9
		this.prev = th
		// Nothing found three times on a picture that does not change: wait for it to change before reading again
		if (this.idle) {
			if (diff(th, this.idle) <= 6) { this.onStatus('idle'); return this.schedule(700) }
			this.idle = null; this.misses = 0
		}
		if (this.lock) {
			// Wait for the next card: the picture must clearly change for two frames in a row
			this.changed = diff(th, this.lock) > 18 ? this.changed + 1 : 0
			if (this.changed >= 2) { this.lock = null; this.changed = 0; this.lastTop = null }
			else { this.onStatus('next'); return this.schedule() }
		}
		if (moving) { this.onStatus('hold'); return this.schedule() }
		const sharp = sharpness(card, BOTTOM)
		if (sharp < 6) { this.onStatus('blur'); return this.schedule(450) }
		this.busy = true
		this.onStatus('reading')
		try {
			const t0 = performance.now(), n0 = ocrStats.reads
			const r = await readAny(card, this.getContext())
			const top = r.results[0]
			this.onTiming?.({ ms: performance.now() - t0, reads: ocrStats.reads - n0, game: r.game, found: !!top })
			if (!top) {
				this.misses++
				this.onStatus(this.misses >= 3 && sharp < 60 ? 'blur' : 'looking')
				this.lastTop = null
				if (this.misses >= 3 && !moving) this.idle = th
			} else if (r.strong || (this.lastTop === r.game + top.card.i && top.score >= 1.8)) {
				this.misses = 0; this.lastTop = null
				this.lock = th
				await this.onResult({ ...r, picture: card })
			} else {
				this.lastTop = r.game + top.card.i
				this.onStatus('looking')
			}
		} catch (e) {
			console.warn(e)
		} finally {
			this.busy = false
			this.schedule()
		}
	}
}
