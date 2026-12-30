// Loads each game's data (catalogs, prices, trends, history) on demand, and answers searches.
import { CONFIG } from './config.js'
import { GAMES } from './games.js'
import { fold, normNumber, codeKey } from './ocr-match.js'
import { t, locale } from './i18n.js'

const cache = new Map()
async function getJson(path, onProgress) {
	if (cache.has(path)) return cache.get(path)
	const p = (async () => {
		// The build date in the address: a new nightly build is never served from an old cache
		const res = await fetch(CONFIG.dataBase + path + (meta.built ? '?v=' + encodeURIComponent(meta.built) : ''))
		if (!res.ok) throw new Error(`${path}: ${res.status}`)
		if (!onProgress || !res.body) return res.json()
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

/** Three cards per game for the home page (built each night); null when not there. */
export const loadShowcase = () => optional('showcase.json')
/** One picture per set (artwork of its most valuable card), built each night; null when not there. */
export const loadSetArt = (g) => optional(`${g}/setart.json`)

export const meta = { usdPerEur: 1.0704, rateDate: '2026-12-18' }
const G = {}           // per-game data, loaded on demand
export const game = (g) => G[g]

async function freshMeta() {
	const res = await fetch(CONFIG.dataBase + 'meta.json?t=' + Date.now(), { cache: 'no-store' })
	if (!res.ok) throw new Error('meta.json: ' + res.status)
	return res.json()
}
export async function loadMeta() {
	try { Object.assign(meta, await freshMeta()) } catch { /* offline: the built-in rate */ }
}
/**
 * Called each time the scanner opens: if a newer nightly build is online, forget everything loaded
 * so the next reads fetch the new catalogs and prices. Returns the new build date, or null.
 */
export async function checkUpdate() {
	let m
	try { m = await freshMeta() } catch { return null }
	const changed = !!m.built && m.built !== meta.built
	Object.assign(meta, m)
	if (changed) { cache.clear(); for (const k of Object.keys(G)) delete G[k] }
	return changed ? m.built : null
}

/** Only the list of sets (small file): enough for the browse pages. */
export const loadSets = (g) => getJson(`${g}/sets.json`)

export async function loadGame(g) {
	if (G[g]?.ready) return G[g]
	const [sets, usd, eur, trends] = await Promise.all([
		getJson(`${g}/sets.json`), optional(`${g}/prices-usd.json`), optional(`${g}/eur.json`), optional(`${g}/trends.json`),
	])
	const { t: tr, ...trendMeta } = trends ?? {}
	G[g] = {
		id: g, sets, catalogs: {}, byId: {}, search: {},
		usd: usd?.p ?? {}, usdUpdated: usd?.u, eur: eur?.p ?? {}, eurUpdated: eur?.u, eurScope: eur?.scope,
		trends: tr ?? {}, trendMeta: trends ? trendMeta : null, ready: true,
	}
	return G[g]
}

export async function loadCatalog(g, lang, onProgress) {
	const d = await loadGame(g)
	if (d.catalogs[lang]) return d.catalogs[lang]
	const cards = await getJson(`${g}/catalog-${lang}.json`, onProgress)
	if (g === 'mtg') expandMtg(cards)
	const byId = new Map(), idx = new Array(cards.length)
	cards.forEach((c, i) => {
		byId.set(c.i, c)
		const s = d.sets[c.s]
		idx[i] = fold(c.n) + ' | ' + fold(setName(s, lang)) + ' ' + (s.ab ?? '').toLowerCase() + ' ' + s.id.toLowerCase() + (g === 'yugioh' || g === 'onepiece' ? ' ' + c.l.toLowerCase() : '')
	})
	d.catalogs[lang] = cards; d.byId[lang] = byId; d.search[lang] = idx
	return cards
}

// The Magic catalog is stored compact (~100k printings): expand it once loaded
const MTG_FINISH = { n: 'normal', f: 'foil', e: 'etched' }
const MTG_RARITY = { c: 'Common', u: 'Uncommon', r: 'Rare', m: 'Mythic rare', s: 'Special', b: 'Bonus' }
function expandMtg(cards) {
	for (const c of cards) {
		if (typeof c.v === 'string') c.v = [...c.v].map((ch) => (c.tp ? { t: MTG_FINISH[ch] ?? ch, tp: c.tp } : { t: MTG_FINISH[ch] ?? ch }))
		if (c.r?.length === 1) c.r = MTG_RARITY[c.r] ?? c.r
		if (c.im?.length === 32) c.im = c.im.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
	}
}

export const findCard = (g, lang, id) => G[g]?.byId[lang]?.get(id) ?? null
export const setOf = (g, card) => G[g].sets[card.s]
export function setName(s, lang) { return s?.n?.[lang] ?? s?.n?.en ?? s?.n?.fr ?? s?.n?.ja ?? s?.id ?? '' }

// Image sources, best first; the app falls back to the next one, then to a drawn placeholder
export function imageUrls(g, card, lang, size = 'low') {
	return GAMES[g].images(card, G[g].sets[card.s], lang, size)
}
export function placeholder(g, card) {
	const s = G[g].sets[card.s]
	const esc = (x) => String(x ?? '').replace(/[<&'"]/g, '').slice(0, 9)
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 63 88'><rect width='63' height='88' rx='3' fill='#232733'/><rect x='3.5' y='3.5' width='56' height='81' rx='2' fill='none' stroke='#3a4050'/><text x='31.5' y='40' font-family='sans-serif' font-size='8' font-weight='700' fill='#f5f6f8' text-anchor='middle'>${esc(s.ab ?? s.id)}</text><text x='31.5' y='53' font-family='sans-serif' font-size='7' fill='#a4abb9' text-anchor='middle'>${esc(card.l)}</text></svg>`
	return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

const dayToDate = (d) => new Date(d * 86400000)
export const fmtDay = (d) => (d == null ? '—' : dayToDate(d).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }))
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
export const fmtEur = (x) => (x == null || !isFinite(x) ? '—' : new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(x))
export const fmtUsd = (x) => (x == null || !isFinite(x) ? '—' : new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(x))
export const pct = (x) => (x == null ? '—' : new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(x))
export const signedEur = (x) => (x >= 0 ? '+' : '−') + fmtEur(Math.abs(x))

export function variantLabel(g, v) {
	const l = GAMES[g].variants[v]
	return l ? l[document.documentElement.lang === 'en' ? 1 : 0] : v
}
export function variantsOf(card) {
	return card.v.filter((v, i, a) => a.findIndex((x) => x.t === v.t) === i).map((v) => v.t)
}

/** Price of a printing: Cardmarket (EUR) first where it is per printing, otherwise TCGplayer converted. */
export function priceOf(g, cardId, variant) {
	const d = G[g]
	if (!d) return { value: null }
	const usdList = d.usd[cardId] ?? []
	const u = usdList.find((x) => x[0] === variant) ?? (variant ? null : usdList[0])
	const eurEntry = d.eur[cardId] ?? {}
	const e = eurEntry[variant] ?? eurEntry.all ?? (variant ? null : Object.values(eurEntry)[0])
	const usd = u ? u[1] : null
	const usdAsEur = usd != null ? usd / meta.usdPerEur : null
	const eurTrend = e?.[0] ?? e?.[1] ?? null
	const perPrinting = d.eurScope !== 'card' && !eurEntry.all
	const useEur = eurTrend != null && perPrinting && GAMES[g].eurFirst
	// A price for the card across every printing (Yu-Gi-Oh! on Cardmarket) is a floor, not the
	// value of this printing: an old first print can be worth 100 times its latest reprint
	const value = useEur ? eurTrend : (usdAsEur ?? (perPrinting ? eurTrend : null))
	return {
		usd, usdDay: u?.[2], usdAsEur,
		cm: e ? { trend: e[0], avg30: e[1], avg7: e[2], avg1: e[3], low: e[4], all: !perPrinting } : null,
		value, floor: value == null && !perPrinting ? eurTrend : null,
		source: value == null ? null : useEur || (usdAsEur == null && eurTrend != null) ? 'cm' : 'tcg',
	}
}

export function defaultVariant(g, card) {
	const d = G[g]
	const vs = variantsOf(card)
	return vs.find((v) => d.eur[card.i]?.[v] || (d.usd[card.i] ?? []).some((x) => x[0] === v)) ?? vs[0]
}

export function trendOf(g, cardId, variant) {
	const x = G[g]?.trends[cardId]?.[variant]
	return x ? { down: x[0], up: x[1], reasons: x[2], r4w: x[3], r13w: x[4] } : null
}
export function trendLabel(tr) {
	if (!tr) return null
	if (tr.down >= 0.2) return { cls: 'down', text: t('trend.highDown') }
	if (tr.down >= 0.1 && tr.up >= 0.25) return { cls: '', text: t('trend.volatile') }
	if (tr.down >= 0.1) return { cls: 'down', text: t('trend.down') }
	if (tr.up >= 0.3) return { cls: 'up', text: t('trend.up') }
	return { cls: '', text: t('trend.stable') }
}

/** Full-text search: every word must match; "6/165", "151 6" or "LOB-119" look up numbers and codes. */
export function searchCards(g, lang, query, limit = 60) {
	const d = G[g]
	const cards = d?.catalogs[lang]; const idx = d?.search[lang]
	if (!cards) return []
	const q = fold(query)
	if (!q) return []
	const frac = query.match(/(\w{0,3}\d+)\s*\/\s*(\d+)/)
	const ygo = g === 'yugioh' && /^[a-z0-9]{2,5}-[a-z]{0,2}\d/i.test(query.trim()) ? codeKey(query.trim()) : null
	const words = q.split(' ').filter(Boolean)
	const out = []
	for (let i = 0; i < cards.length; i++) {
		const c = cards[i]
		let score = 0
		if (ygo) {
			if (codeKey(c.l) !== ygo) continue
			score = 5
		} else if (frac) {
			if (normNumber(c.l) !== normNumber(frac[1]) || d.sets[c.s].t !== Number(frac[2])) continue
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
		out.push([score, priceOf(g, c.i, null).value ?? -1, c])
	}
	out.sort((a, b) => b[0] - a[0] || b[1] - a[1])
	return out.slice(0, limit).map((x) => x[2])
}

export async function historyOf(g, card) {
	const setId = G[g].sets[card.s].id.replace(/[^\w.-]/g, '_')
	const [usd, eur] = await Promise.all([optional(`${g}/history/${setId}.json`), optional(`${g}/eur-history/${setId}.json`)])
	const decode = (enc) => { let d = 0; return enc.d.map((dd, i) => { d += dd; return [d, enc.p[i] / 100] }) }
	const out = {}
	const key = GAMES[g].histKey?.(card) ?? card.l
	for (const [vt, enc] of Object.entries(usd?.c?.[key] ?? {})) (out[vt] ??= {}).usd = decode(enc)
	for (const [vt, enc] of Object.entries(eur?.c?.[key] ?? {})) (out[vt] ??= {}).eur = decode(enc)
	return out
}

// ---------- browsing: sets, themes, cards of a set ----------
const today = () => new Date().toISOString().slice(0, 10)
export const isUpcoming = (set) => !!set.d && set.d > today()
/** Sets newest first. */
export function setsByDate(g, sets = G[g]?.sets ?? []) {
	// Same day: the biggest first (the set itself before its Commander decks and promos)
	return sets.map((s, i) => ({ s, i })).sort((a, b) => (b.s.d ?? '').localeCompare(a.s.d ?? '') || (b.s.t ?? 0) - (a.s.t ?? 0) || b.i - a.i)
}
/** Themes of a game, the one with the newest set first: [{ key, label, sets: [{s, i}] }] */
export function themesOf(g, ui, sets = G[g]?.sets ?? []) {
	const map = new Map()
	const assigned = GAMES[g].themeMap?.(sets, ui)
	for (const x of setsByDate(g, sets)) {
		const th = assigned ? assigned[x.i] : { key: GAMES[g].theme(x.s), label: null }
		if (!map.has(th.key)) map.set(th.key, { key: th.key, label: th.label ?? GAMES[g].themeLabel(th.key, x.s, ui), sets: [] })
		map.get(th.key).sets.push(x)
	}
	const tail = GAMES[g].themeTail ?? []
	const list = [...map.values()]
	return [...list.filter((th) => !tail.includes(th.key)), ...tail.map((k) => map.get(k)).filter(Boolean)]
}
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** Cards of one set, sorted by number, price or name. */
export function cardsOfSet(g, lang, setIndex, sort = 'number', dir = 'asc') {
	const cards = G[g].catalogs[lang]?.filter((c) => c.s === setIndex) ?? []
	const price = (c) => priceOf(g, c.i, defaultVariant(g, c)).value ?? -1
	const cmp = {
		number: (a, b) => collator.compare(a.l, b.l) || collator.compare(a.i, b.i),
		price: (a, b) => price(a) - price(b) || collator.compare(a.l, b.l),
		name: (a, b) => collator.compare(a.n, b.n) || collator.compare(a.l, b.l),
	}[sort] ?? ((a, b) => collator.compare(a.l, b.l))
	cards.sort(cmp)
	if (dir === 'desc') cards.reverse()
	return cards
}
