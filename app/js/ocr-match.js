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

/** HP (PV) read top right of a Pokémon card: "PV 330", "HP120", "330". Multiples of 10 from 30 to 400. */
export function parseHp(text) {
	const raw = String(text ?? '').toUpperCase().replace(/[OQD]/g, '0').replace(/[IL|]/g, '1')
	for (const m of raw.matchAll(/(\d{2,3})/g)) {
		const n = Number(m[1])
		if (n >= 30 && n <= 400 && n % 10 === 0) return n
	}
	return null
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
	// Pokémon FR and EN cards share their ids: if only one catalog is loaded, it can answer for both
	const sameIds = useLang !== 'ja' && lang !== 'ja'
	const table = cards[useLang] ?? (sameIds ? cards[lang] : null)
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
	// HP read on the card: same name, other HP is another card
	if (parsed.hp) for (const r of list) if (r.card.hp) r.score += r.card.hp === parsed.hp ? 0.8 : -0.8
	list.sort((a, b) => b.score - a.score || (sets[b.card.s].d ?? '').localeCompare(sets[a.card.s].d ?? ''))
	return list.filter((r) => r.score >= 1).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Shared: name lookup by fuzzy match, with a 2-letter prefix filter to stay fast on large catalogs
export function buildNameIndex(cards) {
	const names = new Map(), byPrefix = new Map()
	for (const c of cards) {
		const k = fold(c.n)
		if (!k) continue
		if (!names.has(k)) {
			names.set(k, [])
			const p = k.slice(0, 2)
			if (!byPrefix.has(p)) byPrefix.set(p, [])
			byPrefix.get(p).push(k)
		}
		names.get(k).push(c)
	}
	return { names, byPrefix }
}
export function nameLookup(nameText, nidx, minScore = 0.72) {
	const words = fold(nameText).split(' ').filter((w) => w && !STOP.has(w))
	const out = []
	const tried = new Set()
	for (let i = 0; i < words.length; i++) {
		const p = words[i].slice(0, 2)
		if (tried.has(p)) continue
		tried.add(p)
		for (const k of nidx.byPrefix.get(p) ?? []) {
			const s = nameScore(k, words.slice(i).join(' '))
			if (s >= minScore) out.push([k, s])
		}
	}
	out.sort((a, b) => b[1] - a[1])
	return out.slice(0, 3).flatMap(([k, s]) => nidx.names.get(k).map((card) => [card, s]))
}

// ---------------------------------------------------------------------------
// Magic: The Gathering
// Bottom-left collector line, e.g. "123/281 R" + "DMU • EN" (2015-2022) or "0123 R" + "DMU • FR" (2023+)
const mtgNum = (n) => String(n ?? '').toLowerCase().replace(/^0+(?=\d)/, '')
export function parseMtgText(text) {
	const raw = String(text ?? '').toUpperCase().replace(/[\u2215\u2044\\]/g, '/')
	const out = { num: null, total: null, codes: [], lang: null }
	const fr = raw.match(/\b([0-9OIL]{1,4}[A-Z]?)\s*\/\s*([0-9OIL]{2,4})\b/)
	if (fr) { out.num = fixDigits(fr[1].replace(/[A-Z]$/, (x) => (/[OIL]/.test(x) ? fixDigits(x) : x))); out.total = Number(fixDigits(fr[2])) }
	if (!out.num) {
		const m = raw.match(/\b([0-9OIL]{3,4})\s+[CURMSLTPB]\b/)
		if (m) out.num = fixDigits(m[1])
	}
	for (const tok of raw.split(/[^A-Z0-9]+/)) {
		if (!tok) continue
		if (!out.lang && ({ EN: 'en', FR: 'fr', DE: 'en', IT: 'en', ES: 'en', SP: 'en', PT: 'en', JA: 'en', JP: 'en' })[tok]) out.lang = tok === 'FR' ? 'fr' : 'en'
		if (/^[A-Z0-9]{3,5}$/.test(tok) && /[A-Z]/.test(tok)) out.codes.push(tok)
	}
	if (out.num) out.num = mtgNum(out.num)
	return out
}
export function buildMtgIndex(sets, catalogs) {
	const byCode = new Map()
	sets.forEach((s, i) => byCode.set(s.id.toUpperCase(), i))
	const cards = {}, names = {}
	for (const [lang, cat] of Object.entries(catalogs)) {
		const m = new Map()
		for (const c of cat) {
			if (!m.has(c.s)) m.set(c.s, new Map())
			const k = mtgNum(c.l)
			const b = m.get(c.s)
			if (!b.has(k)) b.set(k, [])
			b.get(k).push(c)
		}
		cards[lang] = m
		names[lang] = buildNameIndex(cat)
	}
	return { sets, byCode, cards, names }
}
export function matchMtg(parsed, nameText, lang, index, limit = 6) {
	const useLang = parsed.lang && index.cards[parsed.lang] ? parsed.lang : (index.cards[lang] ? lang : Object.keys(index.cards)[0])
	const table = index.cards[useLang]
	const found = new Map()
	const add = (card, score, why) => { const p = found.get(card.i); if (!p || p.score < score) found.set(card.i, { card, lang: useLang, score, why }) }
	if (parsed.num) {
		for (const code of parsed.codes) {
			const si = index.byCode.get(code)
			if (si == null) continue
			for (const c of table.get(si)?.get(parsed.num) ?? []) add(c, 3, 'code+number')
		}
	}
	let list = [...found.values()]
	if (nameText && fold(nameText).length >= 3) {
		if (!list.length) {
			const byName = nameLookup(nameText, index.names[useLang])
			list = byName.map(([card, s]) => ({ card, lang: useLang, score: 0.5 + s, why: 'name' }))
			// Same name, several printings: the set code read on the card picks one
			for (const r of list) if (parsed.codes.includes(index.sets[r.card.s].id.toUpperCase())) r.score += 1
		} else {
			for (const r of list) r.score += 1.5 * nameScore(r.card.n, nameText)
		}
	}
	list.sort((a, b) => b.score - a.score || (index.sets[b.card.s].d ?? '').localeCompare(index.sets[a.card.s].d ?? ''))
	return list.filter((r) => r.score >= 1).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Yu-Gi-Oh!: printing code under the artwork, e.g. "LOB-FR119", "MRL-F129", "RA01-EN079"; 8-digit passcode bottom-left
const YGO_REGION = /^(EN|FR|DE|IT|PT|SP|ES|JP|KR|AE|E|F|G|I|S|P)/
export function codeKey(code) {
	const m = String(code).toUpperCase().match(/^([A-Z0-9]+)-(EN|FR|DE|IT|PT|SP|ES|JP|KR|AE|E|F|G|I|S|P)?([A-Z]?\d+)$/)
	return m ? `${m[1]}-${m[3].replace(/^([A-Z]?)0*(\d)/, '$1$2')}` : String(code).toUpperCase()
}
export function parseYgoText(text) {
	const raw = String(text ?? '').toUpperCase().replace(/[–—_]/g, '-')
	const out = { key: null, region: null, lang: null, passcode: null }
	const m = raw.match(/\b([A-Z0-9]{2,5})\s*-\s*([A-Z]{0,2})\s*([A-Z]?[0-9OIL]{2,3})\b/)
	if (m) {
		let region = m[2]
		let num = m[3]
		if (region && !YGO_REGION.test(region)) { num = region.slice(-1) + num; region = region.slice(0, -1) }
		// "I19" is "119" misread; real letter prefixes (S01, B26) are kept
		num = num.replace(/^[OIL](?=[0-9OIL]{2}$)/, (c) => DIGIT_FIX[c]).replace(/^([A-Z]?)([0-9OIL]+)$/, (_, a, b) => a + fixDigits(b))
		out.region = region || null
		out.key = codeKey(`${m[1]}-${region ?? ''}${num}`)
		out.lang = /^(FR|F)$/.test(region) ? 'fr' : region ? 'en' : null
	}
	const p = raw.replace(/[OIL]/g, (c) => DIGIT_FIX[c]).match(/\b(\d{8})\b/)
	if (p) out.passcode = Number(p[1])
	return out
}
export function buildYgoIndex(catalogs) {
	const byKey = {}, byPass = {}, names = {}
	for (const [lang, cat] of Object.entries(catalogs)) {
		const k = new Map(), p = new Map()
		for (const c of cat) {
			const key = codeKey(c.l)
			if (!k.has(key)) k.set(key, [])
			k.get(key).push(c)
			if (c.pc) { if (!p.has(c.pc)) p.set(c.pc, []); p.get(c.pc).push(c) }
		}
		byKey[lang] = k; byPass[lang] = p; names[lang] = buildNameIndex(cat)
	}
	return { byKey, byPass, names }
}
export function matchYgo(parsed, nameText, lang, index, sets, limit = 6) {
	const useLang = parsed.lang && index.byKey[parsed.lang] ? parsed.lang : (index.byKey[lang] ? lang : 'en')
	const found = new Map()
	const add = (card, score, why) => { const p = found.get(card.i); if (!p || p.score < score) found.set(card.i, { card, lang: useLang, score, why }) }
	if (parsed.key) {
		// O and 0 look alike in set prefixes (RA01 / RAO1): try both
		const [pre, num] = parsed.key.split('-')
		for (const k of new Set([parsed.key, pre.replace(/O/g, '0') + '-' + num, pre.replace(/0/g, 'O') + '-' + num])) {
			for (const c of index.byKey[useLang].get(k) ?? []) add(c, 3, 'code')
		}
	}
	if (parsed.passcode) for (const c of index.byPass[useLang].get(parsed.passcode) ?? []) add(c, found.size ? 0 : 2, 'passcode')
	// Same card, several printings (LOB-119, LOB-EN119, LOB-E119): a code printed with a region
	// is a European or later print, closest to the region-coded lines. Exact region wins.
	if (parsed.key && parsed.region) {
		for (const r of found.values()) {
			const reg = String(r.card.l).toUpperCase().match(/-([A-Z]{1,2})(?=[A-Z]?\d)/)?.[1]
			if (reg) r.score += reg === parsed.region ? 0.6 : 0.4
		}
	}
	let list = [...found.values()]
	if (nameText && fold(nameText).length >= 3) {
		if (!list.length) list = nameLookup(nameText, index.names[useLang]).map(([card, s]) => ({ card, lang: useLang, score: 0.5 + s, why: 'name' }))
		else for (const r of list) r.score += 1.5 * nameScore(r.card.n, nameText)
	}
	list.sort((a, b) => b.score - a.score || (sets?.[b.card.s]?.d ?? '').localeCompare(sets?.[a.card.s]?.d ?? ''))
	return list.filter((r) => r.score >= 1).slice(0, limit)
}

// ---------------------------------------------------------------------------
// One Piece: card code bottom right, e.g. "OP01-001", "ST38-001", "EB02-010", "PRB01-005", promos "P-075".
// The French and Japanese prints carry the same code as the English one.
const OP_CODE = /\b(OP|EB|ST|PRB|SD|LT)\s?([0-9OILSZ]{2})\s?[-–—]\s?([0-9OILSZBGQD]{3})\b/
const OP_PROMO = /\bP\s?[-–—]\s?([0-9OILSZBGQD]{3})\b/
export function parseOpText(text) {
	// 0P01 / 5T38 / PR801: letters of the prefix misread as digits
	const raw = String(text ?? '').toUpperCase().replace(/[_]/g, '-')
		.replace(/\b0P(?=\s?[0-9OIL]{2})/g, 'OP').replace(/\b5T(?=\s?[0-9OIL]{2})/g, 'ST').replace(/\bPR8(?=\s?[0-9OIL]{2})/g, 'PRB')
	const m = raw.match(OP_CODE)
	if (m) return { key: `${m[1]}${fixDigits(m[2])}-${fixDigits(m[3])}` }
	const p = raw.match(OP_PROMO)
	return { key: p ? `P-${fixDigits(p[1])}` : null }
}
export function buildOpIndex(catalogs) {
	const byKey = {}, names = {}
	for (const [lang, cat] of Object.entries(catalogs)) {
		const k = new Map()
		for (const c of cat) {
			const key = String(c.l).toUpperCase()
			if (!k.has(key)) k.set(key, [])
			k.get(key).push(c)
		}
		byKey[lang] = k; names[lang] = buildNameIndex(cat)
	}
	return { byKey, names }
}
export function matchOp(parsed, nameText, lang, index, limit = 6) {
	const useLang = index.byKey[lang] ? lang : Object.keys(index.byKey)[0]
	let list = (parsed.key ? index.byKey[useLang].get(parsed.key) ?? [] : [])
		// The regular print first: alternate arts share its code and can only be told apart by eye
		.map((card) => ({ card, lang: useLang, score: card.ed ? 3 : 3.2, why: 'code' }))
	if (nameText && fold(nameText).length >= 3) {
		if (!list.length) list = nameLookup(nameText, index.names[useLang]).map(([card, s]) => ({ card, lang: useLang, score: 0.5 + s, why: 'name' }))
		else for (const r of list) r.score += 1.5 * nameScore(r.card.n, nameText)
	}
	list.sort((a, b) => b.score - a.score)
	return list.filter((r) => r.score >= 1).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Which game is it? The bottom of the card says it for three games (Pokémon and Magic: set code and
// number bottom left; One Piece: code bottom right); Yu-Gi-Oh! has its code under the artwork.
// The copyright line helps too.
const HINTS = [
	['pokemon', /NINTENDO|POK[EÉ]MON|CREATURES|GAME ?FREAK/],
	['mtg', /WIZARDS|COAST|WOTC/],
	['yugioh', /KONAMI|TAKAHASHI/],
	['onepiece', /EIICHIRO|SHUEISHA|BANDAI/],
]

/**
 * Scores each game from the text read at the bottom of the card and under the artwork.
 * codeSets: set codes of Pokémon and Magic (upper case), to tell the two apart.
 */
export function guessGame(texts, codeSets, sticky = null) {
	codeSets ??= {}
	const bottom = String(texts.bottom ?? '').toUpperCase(), mid = String(texts.mid ?? '').toUpperCase()
	const score = { pokemon: 0, mtg: 0, yugioh: 0, onepiece: 0 }
	if (parseOpText(bottom).key) score.onepiece += 3
	const ygo = parseYgoText(mid)
	if (ygo.key) score.yugioh += ygo.region ? 3 : 1.5
	if (parseYgoText(bottom).passcode) score.yugioh += 1.5
	const pk = parseCardText(bottom)
	if (pk.codes.some((c) => codeSets.pokemon?.has(c))) score.pokemon += 1.5
	if (pk.num && pk.total) score.pokemon += 0.8
	if (pk.promo) score.pokemon += 1
	const mtg = parseMtgText(bottom)
	if (mtg.codes.some((c) => codeSets.mtg?.has(c))) score.mtg += 1.5
	if (mtg.num && !mtg.total) score.mtg += 1    // "0123 R": the collector line since 2023
	if (/•/.test(bottom)) score.mtg += 0.5
	for (const [g, re] of HINTS) if (re.test(bottom)) score[g] += 2
	if (sticky && score[sticky] > 0) score[sticky] += 0.3
	return Object.entries(score).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([game, v]) => ({ game, score: v }))
}

/**
 * Reads a card of any game. The game of the previous card is tried first (piles are usually of one
 * game); otherwise the bottom of the card and the Yu-Gi-Oh! band are read to guess the game.
 * ctx: { sticky, lang(game), getIndex(game, parsed), codeSets, onStatus }
 */
