/**
 * Three cards to show each game on the home page: the most valuable cards of the latest main set
 * (a booster set, not a promo or a deck), and one well-known card whose artwork stands for the game
 * in the games column (badge). Written to <data>/showcase.json.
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

// The card whose artwork stands for each game in the games column, newest printing first;
// crop: [background size, x, y] to frame the artwork inside a small square
const BADGE = {
	pokemon: { names: [/^Pikachu$/, /^Pikachu ex$/], crop: ['190%', '50%', '23%'], set: (s) => s.rg !== 'ja' },
	mtg: { names: [/^Black Lotus$/], crop: ['cover', '50%', '50%'] },
	yugioh: { names: [/^Dark Magician$/], crop: ['200%', '50%', '42%'] },
	onepiece: { names: [/^Monkey\.D\.Luffy$/], crop: ['230%', '50%', '16%'] },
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
	// Badge: newest printing of the well-known card that has a picture, else the first card above
	const b = BADGE[g]
	const byDate = (a, c) => (sets[c.s]?.d ?? '').localeCompare(sets[a.s]?.d ?? '')
	let icon = null
	for (const re of b.names) {
		icon = cat.filter((c) => re.test(c.n) && sets[c.s] && (sets[c.s].d ?? '') <= today && (b.set?.(sets[c.s]) ?? true) && !c.ed
			&& (g === 'mtg' ? c.im : g === 'pokemon' ? true : c.v?.some?.((v) => v.tp) ?? c.tp)).sort(byDate)[0] ?? null
		if (icon) break
	}
	let badge = null
	const cardForImage = (c) => {
		const x = { ...c }
		if (g === 'mtg' && x.im?.length === 32) x.im = x.im.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
		if (g === 'mtg' && typeof x.v === 'string') x.v = x.tp ? [{ t: 'normal', tp: x.tp }] : []
		return x
	}
	if (icon || picked[0]) {
		const c = cardForImage(icon ?? picked[0])
		const url = g === 'mtg' && c.im
			? `https://cards.scryfall.io/art_crop/front/${c.im[0]}/${c.im[1]}/${c.im}.jpg`
			: GAMES[g].images(c, sets[c.s], 'en', 'low')[0]
		if (url) badge = { url, crop: g === 'mtg' || icon ? b.crop : ['190%', '50%', '30%'], name: c.n }
	}
	if (picked.length || badge) out.games[g] = { set: from, cards: picked, badge }
	console.log(`${g}: ${picked.map((c) => c.n).join(', ') || 'none'} (${from ?? '-'}); badge: ${badge?.name ?? 'none'}`)
}
writeFileSync(join(dir, 'showcase.json'), JSON.stringify(out))
