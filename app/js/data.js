// Chargement des données (catalogues, prix, tendances, historiques) et recherche.
import { CONFIG } from './config.js'
import { fold, normNumber } from './ocr-match.js'

const cache = new Map()
async function getJson(path, onProgress) {
	if (cache.has(path)) return cache.get(path)
	const p = (async () => {
		const res = await fetch(CONFIG.dataBase + path)
		if (!res.ok) throw new Error(`${path} : ${res.status}`)
		if (!onProgress || !res.body) return res.json()
		// Lecture en flux pour afficher les octets reçus
		const reader = res.body.getReader(); const chunks = []; let got = 0
		for (;;) {
			const { done, value } = await reader.read()
			if (done) break
			chunks.push(value); got += value.length; onProgress(got)
		}
		return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()))
	})()
	cache.set(path, p)
	p.catch(() => cache.delete(path))
	return p
}
const optional = (path) => getJson(path).catch(() => null)

export const db = {
	sets: [], catalogs: {}, byId: {}, search: {}, usd: {}, eur: {}, trends: {}, trendMeta: null, meta: {},
}

export async function loadCore(onProgress) {
	const [sets, usd, eur, trends, meta] = await Promise.all([
		getJson('sets.json'), optional('prices-usd.json'), optional('eur.json'), optional('trends.json'), optional('meta.json'),
	])
	db.sets = sets
	db.usd = usd?.p ?? {}
	db.usdUpdated = usd?.u
	db.eur = eur?.p ?? {}
	db.eurUpdated = eur?.u
	db.trends = trends?.t ?? {}
	if (trends) { const { t, ...rest } = trends; db.trendMeta = rest }
	db.meta = meta ?? { usdPerEur: 1.0704, rateDate: '2026-12-18' }
	return db
}

export async function loadCatalog(lang, onProgress) {
	if (db.catalogs[lang]) return db.catalogs[lang]
	const cards = await getJson(`catalog-${lang}.json`, onProgress)
	db.catalogs[lang] = cards
	const byId = new Map(), idx = new Array(cards.length)
	cards.forEach((c, i) => {
		byId.set(c.i, c)
		const s = db.sets[c.s]
		idx[i] = fold(c.n) + ' | ' + fold(setName(s, lang)) + ' ' + (s.ab ?? '').toLowerCase() + ' ' + s.id.toLowerCase()
	})
	db.byId[lang] = byId
	db.search[lang] = idx
	return cards
}

export function setName(s, lang) {
	return s.n?.[lang] ?? s.n?.en ?? s.n?.fr ?? s.n?.ja ?? s.id
}

export function imageUrl(card, lang, size = 'low') {
	const s = db.sets[card.s]
	const l = s.rg === 'ja' ? 'ja' : lang === 'ja' ? 'en' : lang
	return `${CONFIG.images}/${l}/${s.se}/${s.id}/${card.l}/${size}.webp`
}
// En cas d'image manquante : version anglaise, puis vignette neutre
export function imgFallback(img) {
	const src = img.getAttribute('src') ?? ''
	if (/\/fr\//.test(src)) img.src = src.replace('/fr/', '/en/')
	else { img.onerror = null; img.alt = ''; img.removeAttribute('src'); img.classList.add('noimg') }
}

const dayToDate = (d) => new Date(d * 86400000)
export const fmtDay = (d) => dayToDate(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const eurFmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const usdFmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD' })
export const fmtEur = (x) => (x == null || !isFinite(x) ? '—' : eurFmt.format(x))
export const fmtUsd = (x) => (x == null || !isFinite(x) ? '—' : usdFmt.format(x))
export const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`)

export const VARIANT_LABEL = { normal: 'Normale', holo: 'Holo', reverse: 'Reverse', firstEdition: '1re édition', unlimited: 'Unlimited', wPromo: 'Promo W' }

export function variantsOf(card) {
	return card.v.filter((v, i, a) => a.findIndex((x) => x.t === v.t) === i).map((v) => v.t)
}

/** Prix d'une carte : Cardmarket en priorité (euros), sinon TCGplayer converti. */
export function priceOf(cardId, variant) {
	const usdList = db.usd[cardId] ?? []
	const u = usdList.find((x) => x[0] === variant) ?? (variant ? null : usdList[0])
	const e = db.eur[cardId]?.[variant] ?? (variant ? null : Object.values(db.eur[cardId] ?? {})[0])
	const usd = u ? u[1] : null
	const usdAsEur = usd != null ? usd / db.meta.usdPerEur : null
	const eurTrend = e?.[0] ?? e?.[1] ?? null
	return {
		usd, usdDay: u?.[2], usdAsEur,
		cm: e ? { trend: e[0], avg30: e[1], avg7: e[2], avg1: e[3], low: e[4] } : null,
		value: eurTrend ?? usdAsEur,
		source: eurTrend != null ? 'Cardmarket' : usd != null ? 'TCGplayer' : null,
	}
}

/** Variante par défaut : la première qui a un prix. */
export function defaultVariant(card) {
	const vs = variantsOf(card)
	return vs.find((v) => db.eur[card.i]?.[v] || (db.usd[card.i] ?? []).some((x) => x[0] === v)) ?? vs[0]
}

export function trendOf(cardId, variant) {
	const t = db.trends[cardId]?.[variant]
	if (!t) return null
	return { down: t[0], up: t[1], reasons: t[2], r4w: t[3], r13w: t[4] }
}

export function trendLabel(t) {
	if (!t) return null
	if (t.down >= 0.2) return { cls: 'down', text: 'Risque de baisse élevé' }
	if (t.down >= 0.1 && t.up >= 0.25) return { cls: '', text: 'Prix instable : hausse ou baisse possibles' }
	if (t.down >= 0.1) return { cls: 'down', text: 'Risque de baisse' }
	if (t.up >= 0.3) return { cls: 'up', text: 'Hausse possible' }
	return { cls: '', text: 'Plutôt stable' }
}

export const REASONS = {
	young: 'Extension sortie il y a moins de 3 mois : les prix baissent souvent après la sortie.',
	spike: 'Prix plus de 40 % au-dessus de son plus bas des 6 derniers mois.',
	near_high: 'Proche de son plus haut des 6 derniers mois.',
	near_low: 'Proche de son plus bas des 6 derniers mois.',
	falling: 'En baisse de plus de 10 % sur 4 semaines.',
	rising: 'En hausse de plus de 10 % sur 4 semaines.',
	volatile: 'Prix très instable ces 8 dernières semaines.',
	stable: 'Prix très stable ces 8 dernières semaines.',
}

/** Recherche plein texte : tous les mots doivent apparaître ; « 6/165 » ou « 151 6 » cherchent un numéro. */
export function searchCards(lang, query, limit = 60) {
	const cards = db.catalogs[lang]; const idx = db.search[lang]
	if (!cards) return []
	const q = fold(query)
	if (!q) return []
	const frac = query.match(/(\w{0,3}\d+)\s*\/\s*(\d+)/)
	const words = q.split(' ').filter(Boolean)
	const out = []
	for (let i = 0; i < cards.length; i++) {
		const c = cards[i]
		let score = 0
		if (frac) {
			if (normNumber(c.l) !== normNumber(frac[1]) || db.sets[c.s].t !== Number(frac[2])) continue
			score = 5
		} else {
			let ok = true
			for (const w of words) {
				if (idx[i].includes(w)) continue
				if (/^\w*\d+$/.test(w) && normNumber(c.l) === normNumber(w)) { score += 2; continue }
				ok = false; break
			}
			if (!ok) continue
			const name = idx[i].slice(0, idx[i].indexOf(' | '))
			if (name === q) score += 6
			else if (name.startsWith(q)) score += 3
			else if (name.includes(q)) score += 1
		}
		const p = priceOf(c.i, null).value
		out.push([score, p ?? -1, c])
	}
	out.sort((a, b) => b[0] - a[0] || b[1] - a[1])
	return out.slice(0, limit).map((x) => x[2])
}

/** Historique de prix d'une carte : séries USD (Rarebox) et EUR (archive Cardmarket). */
export async function historyOf(card) {
	const setId = db.sets[card.s].id.replace(/[^\w.-]/g, '_')
	const [usd, eur] = await Promise.all([optional(`history/${setId}.json`), optional(`eur-history/${setId}.json`)])
	const decode = (enc) => {
		if (!enc) return []
		let d = 0
		return enc.d.map((dd, i) => { d += dd; return [d, enc.p[i] / 100] })
	}
	const out = {}
	for (const [vt, enc] of Object.entries(usd?.c?.[card.l] ?? {})) (out[vt] ??= {}).usd = decode(enc)
	for (const [vt, enc] of Object.entries(eur?.c?.[card.l] ?? {})) (out[vt] ??= {}).eur = decode(enc)
	return out
}

export function findCard(lang, id) {
	return db.byId[lang]?.get(id) ?? null
}
