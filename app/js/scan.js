// Caméra + lecture du texte de la carte (Tesseract.js, exécuté sur le téléphone).
//
// Principe : la carte est cadrée dans le gabarit ; on recadre l'image sur ce gabarit, puis on lit
//  - la bande du bas (code d'extension, langue, numéro « 006/165 »)
//  - la bande du haut (nom), qui sert à départager les candidats.
import { parseCardText, matchCard } from './ocr-match.js'
import { CONFIG } from './config.js'

let worker = null
let workerPromise = null

function loadScript(src) {
	return new Promise((resolve, reject) => {
		if (window.Tesseract) return resolve()
		const s = document.createElement('script')
		s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('OCR introuvable'))
		document.head.appendChild(s)
	})
}

export async function getOcr(onStatus = () => {}) {
	if (worker) return worker
	workerPromise ??= (async () => {
		onStatus('Chargement du moteur de lecture…')
		await loadScript('vendor/tesseract/tesseract.min.js')
		const base = new URL('vendor/tesseract/', location.href).href
		const w = await window.Tesseract.createWorker('eng', 1, {
			workerPath: base + 'worker.min.js',
			corePath: base + 'core',
			langPath: base + 'lang',
			gzip: CONFIG.ocrGzip !== false,
			workerBlobURL: false,
		})
		worker = w
		onStatus('')
		return w
	})()
	return workerPromise
}

/** Démarre la caméra arrière dans <video>. */
export async function startCamera(video) {
	if (!navigator.mediaDevices?.getUserMedia) throw new Error('Caméra indisponible dans ce navigateur')
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: false,
		video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } },
	})
	video.srcObject = stream
	await video.play()
	return stream
}

export function stopCamera(stream) {
	stream?.getTracks().forEach((t) => t.stop())
}

export async function setTorch(stream, on) {
	const track = stream?.getVideoTracks?.()[0]
	if (!track?.getCapabilities?.().torch) return false
	await track.applyConstraints({ advanced: [{ torch: on }] })
	return true
}

/**
 * Recadre l'image affichée (vidéo en object-fit: cover, ou photo) sur le gabarit à l'écran.
 * Renvoie un canvas contenant uniquement la carte.
 */
export function cropToGuide(source, srcW, srcH, container, guide) {
	const cr = container.getBoundingClientRect(), gr = guide.getBoundingClientRect()
	const scale = Math.max(cr.width / srcW, cr.height / srcH)
	const offX = (cr.width - srcW * scale) / 2, offY = (cr.height - srcH * scale) / 2
	const sx = (gr.left - cr.left - offX) / scale, sy = (gr.top - cr.top - offY) / scale
	const sw = gr.width / scale, sh = gr.height / scale
	const c = document.createElement('canvas')
	c.width = Math.round(sw); c.height = Math.round(sh)
	c.getContext('2d').drawImage(source, sx, sy, sw, sh, 0, 0, c.width, c.height)
	return c
}

/** Recadrage d'une photo importée : on suppose la carte centrée et bien cadrée. */
export function cropPhoto(img) {
	const w = img.naturalWidth, h = img.naturalHeight, ratio = 63 / 88
	let cw = w, ch = w / ratio
	if (ch > h) { ch = h; cw = h * ratio }
	const c = document.createElement('canvas')
	c.width = Math.round(cw); c.height = Math.round(ch)
	c.getContext('2d').drawImage(img, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, c.width, c.height)
	return c
}

// Extrait une bande de la carte, agrandie et contrastée pour l'OCR
function strip(card, y0, y1, x0 = 0, x1 = 1) {
	const sx = card.width * x0, sy = card.height * y0, sw = card.width * (x1 - x0), sh = card.height * (y1 - y0)
	const scale = Math.min(4, Math.max(1, 1800 / sw))
	const c = document.createElement('canvas')
	c.width = Math.round(sw * scale); c.height = Math.round(sh * scale)
	const ctx = c.getContext('2d', { willReadFrequently: true })
	ctx.imageSmoothingQuality = 'high'
	ctx.drawImage(card, sx, sy, sw, sh, 0, 0, c.width, c.height)
	const img = ctx.getImageData(0, 0, c.width, c.height), px = img.data
	// Niveaux de gris + étirement du contraste entre les centiles 2 et 98
	const hist = new Uint32Array(256)
	for (let i = 0; i < px.length; i += 4) {
		const g = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000 | 0
		px[i] = g; hist[g]++
	}
	const n = px.length / 4
	let lo = 0, hi = 255, acc = 0
	for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.02) { lo = v; break } }
	acc = 0
	for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.02) { hi = v; break } }
	const k = 255 / Math.max(1, hi - lo)
	for (let i = 0; i < px.length; i += 4) {
		const g = Math.max(0, Math.min(255, (px[i] - lo) * k))
		px[i] = px[i + 1] = px[i + 2] = g
	}
	ctx.putImageData(img, 0, 0)
	return c
}

/** Lit une carte recadrée et renvoie { parsed, bottom, name, results }. */
export async function readCard(cardCanvas, lang, index, onStatus = () => {}) {
	const w = await getOcr(onStatus)
	onStatus('Lecture du numéro…')
	await w.setParameters({
		tessedit_pageseg_mode: '6',
		tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/&- ',
	})
	const bottom = (await w.recognize(strip(cardCanvas, 0.875, 0.995))).data.text
	let parsed = parseCardText(bottom)
	onStatus('Lecture du nom…')
	await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' })
	const name = (await w.recognize(strip(cardCanvas, 0.025, 0.105, 0.04, 0.78))).data.text
	let results = matchCard(parsed, name, lang, index)
	// Second essai sur une bande un peu plus haute (cartes anciennes, cadrage approximatif)
	if (!parsed.num) {
		await w.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/&- ' })
		const b2 = (await w.recognize(strip(cardCanvas, 0.83, 0.96))).data.text
		const p2 = parseCardText(b2)
		if (p2.num) { parsed = p2; results = matchCard(p2, name, lang, index) }
	}
	onStatus('')
	return { parsed, bottom: bottom.trim(), name: name.trim(), results }
}
