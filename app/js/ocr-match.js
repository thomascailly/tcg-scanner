// Lecture du texte d'une carte (sortie OCR) et recherche de la carte correspondante.
// Module pur : aucune dépendance au navigateur, testé sous Node (scripts/test-ocr-match.mjs).

// Même normalisation que l'archive de prix : '006/165' -> '6', 'TG05' -> 'tg5'
export function normNumber(num) {
	let n = String(num ?? '').split('/')[0].trim().toLowerCase()
	n = n.replace(/^0+(?=[a-z0-9])/, '')
	const m = n.match(/^([a-z]+)0*(\d.*)$/)
	if (m) n = m[1] + m[2]
	return n
}

// Minuscules, sans accents, hiragana -> katakana, sans ponctuation
export function fold(s) {
	return String(s ?? '')
		.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
		.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
		.toLowerCase()
		.replace(/[^a-z0-9\u30a0-\u30ff\u4e00-\u9fff]+/g, ' ')
		.trim()
}

export function levenshtein(a, b) {
	if (a === b) return 0
	if (!a.length) return b.length
	if (!b.length) return a.length
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
	for (let i = 1; i <= a.length; i++) {
		const cur = [i]
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
		}
		prev = cur
	}
	return prev[b.length]
}

export function ratio(a, b) {
	const m = Math.max(a.length, b.length)
	return m ? 1 - levenshtein(a, b) / m : 0
}

// Meilleure ressemblance entre un nom de carte et un morceau du texte lu
export function nameScore(cardName, ocrText) {
	const name = fold(cardName)
	const words = fold(ocrText).split(' ').filter((w) => w && !STOP.has(w))
	if (!name || !words.length) return 0
	const n = name.split(' ').length
	let best = 0
	for (let size = Math.max(1, n - 1); size <= n + 1; size++) {
		for (let i = 0; i + size <= words.length; i++) {
			best = Math.max(best, ratio(name, words.slice(i, i + size).join(' ')))
		}
	}
	return best
}
// Mots imprimés autour du nom qui gênent la comparaison
const STOP = new Set(['basic', 'base', 'de', 'stage', 'stage1', 'stage2', 'niveau', 'hp', 'pv', 'evolves', 'from',
	'evolue', 'en', 'evolution', 'trainer', 'dresseur', 'item', 'objet', 'supporter', 'stade', 'stadium', 'tool', 'outil'])

const LANG_TOKENS = { EN: 'en', FR: 'fr', DE: 'en', IT: 'en', ES: 'en', PT: 'en' }
// Confusions fréquentes de l'OCR à l'intérieur d'un numéro
const DIGIT_FIX = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', Z: '2', S: '5', B: '8', G: '6' }
const fixDigits = (s) => s.replace(/[OQDILZSBG|]/g, (c) => DIGIT_FIX[c])

/**
 * Analyse le texte lu en bas de carte.
 * Exemples : "G MEW FR 006/165", "SV2a 201/165 SAR", "TG25/TG30", "SVP EN 085", "4/102"
 */
export function parseCardText(text) {
	const raw = String(text ?? '').replace(/[\u2215\u2044\\]/g, '/').toUpperCase()
	const out = { num: null, total: null, codes: [], lang: null, promo: null }
	// Fraction numéro/total, en tolérant les confusions de lettres et de chiffres
	const fr = raw.match(/([A-Z]{0,2}[0-9OQDILZSBG|]{1,3})\s*\/\s*([A-Z]{0,2}[0-9OQDILZSBG|]{1,3})/)
	if (fr) {
		const pre = fr[1].match(/^(TG|GG|SV|RC)?(.*)$/)
		const num = (pre[1] ?? '') + fixDigits(pre[2])
		const tot = fixDigits(fr[2].replace(/^(TG|GG|SV|RC)/, ''))
		if (/\d/.test(num) && /^\d+$/.test(tot)) { out.num = num; out.total = Number(tot) }
	}
	// Promos sans total : "SVP EN 085", "SWSH123"
	if (!out.num) {
		const pm = raw.match(/\b(SVP|SWSH|SM|XY|BW|MEP)\s*(?:EN|FR|DE|IT|ES|PT)?\s*([0-9OIL]{2,3})\b/)
		if (pm) { out.promo = pm[1]; out.num = fixDigits(pm[2]) }
	}
	for (const tok of raw.split(/[^A-Z0-9&]+/)) {
		if (!tok) continue
		if (LANG_TOKENS[tok] && !out.lang) out.lang = LANG_TOKENS[tok]
		if (/^[A-Z&][A-Z0-9&]{1,5}$/.test(tok)) out.codes.push(tok.replace(/&/g, ''))
	}
	return out
}

/**
 * Prépare les tables de recherche : code d'extension -> extensions, total -> extensions,
 * et pour chaque langue : extension -> numéro normalisé -> cartes.
 */
export function buildScanIndex(sets, catalogs) {
	const byCode = new Map(), byTotal = new Map(), promoSets = new Map()
	sets.forEach((s, i) => {
		const codes = []
		if (s.ab) codes.push(s.ab)
		if (s.abfr) codes.push(s.abfr)
		if (s.rg === 'ja') codes.push(s.id)
		for (const c of codes) {
			const k = c.toUpperCase().replace(/[^A-Z0-9]/g, '')
			if (k.length < 2 || /^\d+$/.test(k)) continue
			if (!byCode.has(k)) byCode.set(k, [])
			byCode.get(k).push(i)
		}
		if (s.t) {
			if (!byTotal.has(s.t)) byTotal.set(s.t, [])
			byTotal.get(s.t).push(i)
		}
		if (/^(svp|swshp|smp|xyp|bwp|mep)$/i.test(s.id)) promoSets.set(s.id.toUpperCase().replace(/P$/, ''), i)
	})
	const cards = {}
	for (const [lang, cat] of Object.entries(catalogs)) {
		const m = new Map()
		for (const c of cat) {
			if (!m.has(c.s)) m.set(c.s, new Map())
			const k = normNumber(c.l)
			const bucket = m.get(c.s)
			if (!bucket.has(k)) bucket.set(k, [])
			bucket.get(k).push(c)
		}
		cards[lang] = m
	}
	return { byCode, byTotal, promoSets, cards, sets }
}

/**
 * Renvoie les cartes candidates triées par score.
 * lang : langue choisie par l'utilisateur (fr, en, ja) ; la langue imprimée sur la carte l'emporte.
 */
export function matchCard(parsed, nameText, lang, index, limit = 6) {
	const { sets, byCode, byTotal, cards } = index
	const codeSets = new Set()
	let codeRegion = null
	for (const code of parsed.codes) {
		for (const i of byCode.get(code) ?? []) { codeSets.add(i); codeRegion = sets[i].rg }
	}
	let useLang = lang
	if (codeRegion === 'ja') useLang = 'ja'
	else if (parsed.lang && lang !== 'ja') useLang = parsed.lang
	else if (codeRegion === 'intl' && lang === 'ja') useLang = 'en'
	const table = cards[useLang]
	if (!table) return []
	const found = new Map()
	const add = (card, score, why) => {
		const prev = found.get(card.i)
		if (!prev || prev.score < score) found.set(card.i, { card, lang: useLang, score, why })
	}
	const num = parsed.num ? normNumber(parsed.num) : null
	if (num) {
		for (const si of codeSets) {
			if (sets[si].rg !== (useLang === 'ja' ? 'ja' : 'intl')) continue
			for (const c of table.get(si)?.get(num) ?? []) add(c, 3, 'code+numéro')
		}
		if (parsed.total) {
			for (const si of byTotal.get(parsed.total) ?? []) {
				for (const c of table.get(si)?.get(num) ?? []) add(c, codeSets.size ? 1.5 : 2, 'numéro/total')
			}
		}
		if (parsed.promo) {
			const si = index.promoSets.get(parsed.promo)
			if (si != null) for (const c of table.get(si)?.get(num) ?? []) add(c, 2.5, 'promo')
		}
	}
	let list = [...found.values()]
	// Le nom lu en haut de la carte départage, ou sert seul si aucun numéro n'a été lu
	if (nameText && fold(nameText).length >= 3) {
		if (!list.length) {
			const all = []
			for (const bucket of table.values()) for (const arr of bucket.values()) for (const c of arr) all.push(c)
			list = all.map((card) => ({ card, lang: useLang, score: 0, why: 'nom' }))
		}
		for (const r of list) r.score += 1.5 * nameScore(r.card.n, nameText)
	}
	list.sort((a, b) => b.score - a.score || (sets[b.card.s].d ?? '').localeCompare(sets[a.card.s].d ?? ''))
	return list.filter((r) => r.score >= 1).slice(0, limit)
}
