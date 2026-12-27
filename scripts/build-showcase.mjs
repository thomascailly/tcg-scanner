/**
 * Three cards to show each game on the home page: the most valuable cards of the latest main set
 * (a booster set, not a promo or a deck). Written to <data>/showcase.json.
 *
 *   node scripts/build-showcase.mjs build/data
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { GAMES } from '../app/js/games.js'

const dir = process.argv[2] ?? 'build/data'
const read = (p) => (existsSync(join(dir, p)) ? JSON.parse(readFileSync(join(dir, p), 'utf8')) : null)
const meta = read('meta.json') ?? {}
const rate = meta.usdPerEur ?? 1.08
const today = new Date().toISOString().slice(0, 10)

const MAIN = {
	pokemon: (s) => s.rg !== 'ja' && (s.t ?? 0) >= 60 && !/p$/i.test(s.id),
	mtg: (s) => s.st === 'expansion',
	yugioh: (s) => GAMES.yugioh.theme(s) === 'core' && (s.t ?? 0) >= 60,
	onepiece: (s) => GAMES.onepiece.theme(s) === 'boosters',
}

/** Best known price of a card, in euros. */
function priceOf(id, eur, usd) {
	let best = 0
	for (const arr of Object.values(eur?.p?.[id] ?? {})) if (arr?.[0] > best) best = arr[0]
	for (const [, v] of usd?.p?.[id] ?? []) if (v / rate > best) best = v / rate
	return best
}

const out = { built: meta.built ?? null, games: {} }
for (const g of Object.keys(GAMES)) {
	const sets = read(`${g}/sets.json`), cat = read(`${g}/catalog-en.json`)
	if (!sets || !cat) continue
	const eur = read(`${g}/eur.json`), usd = read(`${g}/prices-usd.json`)
	const bySet = new Map()
	cat.forEach((c) => { if (!bySet.has(c.s)) bySet.set(c.s, []); bySet.get(c.s).push(c) })
	const order = sets.map((s, i) => ({ s, i })).filter(({ s }) => MAIN[g](s) && (s.d ?? '') <= today && bySet.has(sets.indexOf(s)))
		.sort((a, b) => (b.s.d ?? '').localeCompare(a.s.d ?? ''))
	const picked = [], names = new Set()
	let from = null
	for (const { s, i } of order) {
		const ranked = bySet.get(i).map((c) => ({ c, p: priceOf(c.i, eur, usd) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p)
		for (const { c } of ranked) {
			if (picked.length >= 3) break
			if (names.has(c.n)) continue
			names.add(c.n)
			const card = { ...c }
			if (g === 'mtg' && card.im?.length === 32) card.im = card.im.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
			if (g === 'mtg' && typeof card.v === 'string') card.v = card.tp ? [{ t: 'normal', tp: card.tp }] : []
			picked.push(card)
		}
		from ??= picked.length ? s.id : null
		if (picked.length >= 3) break
	}
	if (picked.length) out.games[g] = { set: from, cards: picked }
	console.log(`${g}: ${picked.map((c) => c.n).join(', ') || 'none'} (${from ?? '-'})`)
}
writeFileSync(join(dir, 'showcase.json'), JSON.stringify(out))
