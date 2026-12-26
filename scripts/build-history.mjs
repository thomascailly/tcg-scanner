/**
 * Relie le catalogue TCGdex à l'archive de prix Rarebox (TCGplayer, via TCGCSV).
 *  - cartes internationales (catalogue en/fr) -> data/pokemon/<setKey>.json
 *  - cartes japonaises (catalogue ja)          -> data/pokemon-ja/<setKey>.json
 * Jointure par identifiant produit TCGplayer, sinon par extension + numéro.
 *
 * Usage : node scripts/build-history.mjs <dossier rarebox> <dossier data>
 * Sortie : history/<setId>.json (séries par carte et variante) + prices-usd.json
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { despike } from './despike.mjs'

const RB = process.argv[2] ?? '.cache/rarebox'
const OUT = process.argv[3] ?? 'build/data'
mkdirSync(join(OUT, 'history'), { recursive: true })

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

// Même normalisation que Rarebox (scripts/common.py: norm_number)
export function normNumber(num) {
	let n = String(num ?? '').split('/')[0].trim().toLowerCase()
	n = n.replace(/^0+(?=[a-z0-9])/, '')
	const m = n.match(/^([a-z]+)0*(\d.*)$/)
	if (m) n = m[1] + m[2]
	return n
}

// Variante TCGdex -> libellés TCGplayer (minuscules) par ordre de préférence
const VARIANT_MAP = {
	normal: ['normal', 'unlimited'],
	holo: ['holofoil', 'unlimited holofoil'],
	reverse: ['reverse holofoil'],
	firstEdition: ['1st edition holofoil', '1st edition'],
	unlimited: ['unlimited holofoil', 'unlimited'],
	wPromo: ['normal', 'holofoil'],
}

const GAMES = { intl: 'pokemon', ja: 'pokemon-ja' }
const CATEGORY = { intl: '3', ja: '85' }

const sets = readJson(join(OUT, 'sets.json'))
const catalogs = { intl: readJson(join(OUT, 'catalog-en.json')), ja: readJson(join(OUT, 'catalog-ja.json')) }
const groups = readJson(join(RB, 'maps/groups.json'))

// Index produit TCGplayer -> { setKey, cardKey }
const prodIndex = { intl: new Map(), ja: new Map() }
for (const [rg, game] of Object.entries(GAMES)) {
	const dir = join(RB, 'maps/products', game)
	for (const f of readdirSync(dir)) {
		const setKey = f.replace(/\.json$/, '')
		for (const [pid, val] of Object.entries(readJson(join(dir, f)))) {
			prodIndex[rg].set(Number(pid), { setKey, cardKey: Array.isArray(val) ? val[0] : val })
		}
	}
}

const fileCache = new Map()
function rbFile(rg, setKey) {
	const k = rg + '/' + setKey
	if (fileCache.has(k)) return fileCache.get(k)
	const p = join(RB, 'data', GAMES[rg], setKey + '.json')
	const v = existsSync(p) ? readJson(p) : null
	fileCache.set(k, v)
	return v
}

function setKeysFor(set) {
	const keys = []
	const g = set.tg != null ? groups[CATEGORY[set.rg]]?.[String(set.tg)] : null
	if (g) keys.push(g)
	if (set.rg === 'ja') keys.push(set.id.toLowerCase())
	return [...new Set(keys)]
}

function pickSeries(entry, variantType, onlyOneVariant) {
	if (!entry) return null
	for (const name of VARIANT_MAP[variantType] ?? [variantType]) {
		if (entry[name]?.length) return entry[name]
	}
	const all = Object.values(entry).filter((s) => s?.length)
	if (onlyOneVariant && all.length === 1) return all[0]
	return null
}

// Encodage compact : jours en delta, prix en centimes
function encode(series) {
	const d = [], p = []
	let prev = 0
	for (const [day, usd] of series) {
		d.push(day - prev); prev = day
		p.push(Math.round(usd * 100))
	}
	return { d, p }
}

let updated = 0
const prices = {}        // id -> [[variante, prixUSD, jour], ...]
const stats = { intl: { cards: 0, matched: 0, byProduct: 0, byNumber: 0 }, ja: { cards: 0, matched: 0, byProduct: 0, byNumber: 0 } }
const bySet = new Map()

for (const rg of ['intl', 'ja']) {
	for (const card of catalogs[rg]) {
		const set = sets[card.s]
		const st = stats[rg]
		st.cards++
		const variants = card.v.filter((v, i, a) => a.findIndex((x) => x.t === v.t) === i)
		let any = false
		for (const v of variants) {
			let loc = v.tp != null ? prodIndex[rg].get(v.tp) : null
			let how = 'byProduct'
			let series = null
			if (loc) series = pickSeries(rbFile(rg, loc.setKey)?.cards?.[loc.cardKey], v.t, variants.length === 1)
			if (!series) {
				how = 'byNumber'
				for (const sk of setKeysFor(set)) {
					const f = rbFile(rg, sk)
					series = pickSeries(f?.cards?.[normNumber(card.l)], v.t, variants.length === 1)
					if (series) break
				}
			}
			if (!series) continue
			series = despike(series)
			if (!any) { st[how]++; any = true }
			if (!bySet.has(set.id)) bySet.set(set.id, {})
			const h = bySet.get(set.id)
			h[card.l] ??= {}
			h[card.l][v.t] = encode(series)
			const last = series[series.length - 1]
			updated = Math.max(updated, last[0])
			;(prices[card.i] ??= []).push([v.t, last[1], last[0]])
		}
		if (any) st.matched++
	}
}

for (const [setId, cards] of bySet) {
	writeFileSync(join(OUT, 'history', setId.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify({ u: updated, c: cards }))
}
writeFileSync(join(OUT, 'prices-usd.json'), JSON.stringify({ u: updated, p: prices }))

const day = (n) => new Date(n * 86400000).toISOString().slice(0, 10)
console.log('dernier relevé :', day(updated))
for (const [rg, s] of Object.entries(stats)) {
	console.log(`${rg}: ${s.matched}/${s.cards} cartes avec historique (${(100 * s.matched / s.cards).toFixed(1)} %) — par produit ${s.byProduct}, par numéro ${s.byNumber}`)
}
console.log(`${bySet.size} fichiers d'historique`)
