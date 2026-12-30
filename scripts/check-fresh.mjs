/**
 * New and announced sets, checked each night after the build: for every set released in the last
 * 60 days or not out yet, what the app needs to show and read it (cards, set code, prices, picture),
 * and a reading test on its most valuable cards (the printed code and name, as the scanner reads them).
 * Gaps are reported as warnings in the Actions run and as a table in its summary; the build never
 * fails on them (a set the sources have not filled in yet is normal for a few days).
 *
 *   node scripts/check-fresh.mjs build/data
 */
import { readFileSync, existsSync, readdirSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	parseCardText, buildScanIndex, matchCard, parseMtgText, buildMtgIndex, matchMtg,
	parseYgoText, buildYgoIndex, matchYgo, parseOpText, buildOpIndex, matchOp,
} from '../app/js/ocr-match.js'

const dir = process.argv[2] ?? 'build/data'
const read = (p) => (existsSync(join(dir, p)) ? JSON.parse(readFileSync(join(dir, p), 'utf8')) : null)
const meta = read('meta.json') ?? {}
const rate = meta.usdPerEur ?? 1.08
const today = new Date().toISOString().slice(0, 10)
const cutoff = new Date(Date.now() - (Number(process.env.FRESH_DAYS) || 60) * 864e5).toISOString().slice(0, 10)
const NAMES = { pokemon: 'Pokémon', mtg: 'Magic', yugioh: 'Yu-Gi-Oh!', onepiece: 'One Piece' }

function priceOf(id, eur, usd) {
	let best = 0
	for (const arr of Object.values(eur?.p?.[id] ?? {})) if (arr?.[0] > best) best = arr[0]
	for (const [, v] of usd?.p?.[id] ?? []) if (v / rate > best) best = v / rate
	return best
}

/** Reads one card back from the text the scanner would see on it; true when the card comes first. */
const READERS = {
	pokemon: (index, set, c, lang) => {
		const code = (lang === 'fr' ? set.abfr ?? set.ab : set.ab) ?? set.id
		const num = /^\d+$/.test(c.l) ? c.l.padStart(3, '0') : c.l
		const total = set.t ? '/' + String(set.t).padStart(3, '0') : ''
		return matchCard(parseCardText(`${code} ${lang.toUpperCase()} ${num}${total}`), c.n, lang, index)
	},
	mtg: (index, set, c, lang) => {
		const num = /^\d+$/.test(c.l) ? c.l.padStart(4, '0') : c.l
		return matchMtg(parseMtgText(`${num} R\n${(set.ab ?? set.id).toUpperCase()} • ${lang.toUpperCase()}`), c.n, lang, index)
	},
	yugioh: (index, set, c, lang, sets) => matchYgo(parseYgoText(c.l), c.n, lang, index, sets),
	onepiece: (index, set, c, lang) => matchOp(parseOpText(`${c.l} R`), c.n, lang, index),
}
const INDEX = {
	pokemon: (sets, cats) => buildScanIndex(sets, cats),
	mtg: (sets, cats) => buildMtgIndex(sets, cats),
	yugioh: (sets, cats) => buildYgoIndex(cats),
	onepiece: (sets, cats) => buildOpIndex(cats),
}

const rows = []
let warnings = 0
const warn = (msg) => { warnings++; console.log(`::warning::${msg}`) }
for (const g of Object.keys(READERS)) {
	const sets = read(`${g}/sets.json`)
	if (!sets) continue
	const recent = sets.map((s, i) => ({ s, i })).filter(({ s }) => !s.d || s.d >= cutoff)
	if (!recent.length) continue
	const cats = {}
	for (const f of readdirSync(join(dir, g))) { const l = /^catalog-([a-z]+)\.json$/.exec(f)?.[1]; if (l) cats[l] = read(`${g}/${f}`) }
	const eur = read(`${g}/eur.json`), usd = read(`${g}/prices-usd.json`), art = read(`${g}/setart.json`)?.s ?? {}
	let index = null
	for (const { s, i } of recent.sort((a, b) => (b.s.d ?? '9').localeCompare(a.s.d ?? '9'))) {
		const released = !!s.d && s.d <= today
		const lang = Object.keys(cats).find((l) => cats[l].some((c) => c.s === i))
		const cards = lang ? cats[lang].filter((c) => c.s === i) : []
		const prices = cards.map((c) => priceOf(c.i, eur, usd))
		const priced = prices.filter((p) => p > 0).length
		let tested = 0, read_ = 0
		if (released && cards.length) {
			index ??= INDEX[g](sets, cats)
			const sample = cards.map((c, k) => ({ c, p: prices[k] })).sort((a, b) => b.p - a.p).slice(0, 3)
			for (const { c } of sample) {
				tested++
				try {
					const r = READERS[g](index, s, c, lang, sets)
					if (r[0] && (r[0].card.i === c.i || r[0].card.n === c.n)) read_++
				} catch { /* counted as not read */ }
			}
		}
		const name = s.n?.en ?? s.n?.fr ?? s.n?.ja ?? s.id
		rows.push({ g, id: s.id, name, d: s.d ?? '?', released, cards: cards.length, priced, art: !!art[s.id], code: s.ab ?? '', tested, read: read_ })
		const where = `${NAMES[g]} — ${name} (${s.id}, ${s.d ?? 'no date'})`
		if (released && !cards.length) warn(`${where}: released but no cards in the catalog yet`)
		if (released && (g === 'pokemon' || g === 'mtg') && !s.ab && s.rg !== 'ja') warn(`${where}: no printed set code, cards will be found by name and number only`)
		if (tested && read_ < tested) warn(`${where}: ${tested - read_} of ${tested} sample cards not read back from their printed code and name`)
		const age = released ? (Date.now() - Date.parse(s.d)) / 864e5 : 0
		if (age > 10 && cards.length && priced / cards.length < 0.2) warn(`${where}: only ${priced} of ${cards.length} cards have a price`)
		if (released && cards.length && !art[s.id]) warn(`${where}: no picture for the set lists`)
	}
}

const table = ['| Jeu | Extension | Sortie | Cartes | Avec prix | Image | Code | Lecture |', '|---|---|---|---|---|---|---|---|',
	...rows.map((r) => `| ${NAMES[r.g]} | ${r.name} | ${r.released ? r.d : r.d === '?' ? 'sans date' : `à venir (${r.d})`} | ${r.cards} | ${r.priced} | ${r.art ? 'oui' : '—'} | ${r.code || '—'} | ${r.tested ? `${r.read}/${r.tested}` : '—'} |`)]
console.log(table.join('\n'))
console.log(`${rows.length} recent or announced sets, ${warnings} warning(s)`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Extensions récentes et à venir\n\n${table.join('\n')}\n\n${warnings} alerte(s)\n`)
