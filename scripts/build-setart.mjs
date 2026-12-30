/**
 * One picture per set for the set lists: the artwork of the set's most valuable card (the card that
 * sells the set), so a set reads at a glance even without an official logo (Yu-Gi-Oh!, One Piece,
 * Star Trek and the other Magic sets whose symbol is a small icon).
 * Written to <data>/<game>/setart.json: { built, s: { [set id]: [isArtwork 0|1, url, fallback url?] } }.
 *
 *   node scripts/build-setart.mjs build/data
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { GAMES } from '../app/js/games.js'

const dir = process.argv[2] ?? 'build/data'
const read = (p) => (existsSync(join(dir, p)) ? JSON.parse(readFileSync(join(dir, p), 'utf8')) : null)
const meta = read('meta.json') ?? {}
const rate = meta.usdPerEur ?? 1.08

/** Best known price of a card, in euros (0 when none). */
function priceOf(id, eur, usd) {
	let best = 0
	for (const arr of Object.values(eur?.p?.[id] ?? {})) if (arr?.[0] > best) best = arr[0]
	for (const [, v] of usd?.p?.[id] ?? []) if (v / rate > best) best = v / rate
	return best
}
// Without prices (new or Japanese sets), the rarest-sounding card stands for the set
const RARITY = [/secret|hyper|gold|special illustration|sir|starlight|quarter century|manga|alt/i, /illustration|ultra|ghost|full art|mythic|leader/i, /holo|super|rare|ex\b|gx|v\b/i]
const rarityScore = (r) => { const i = RARITY.findIndex((re) => re.test(r ?? '')); return i < 0 ? 0 : RARITY.length - i }

/** Magic cards are stored compact: the fields the image builder expects. */
function forImage(g, c) {
	const x = { ...c }
	if (g === 'mtg' && x.im?.length === 32) x.im = x.im.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
	if (g === 'mtg' && typeof x.v === 'string') x.v = x.tp ? [{ t: 'normal', tp: x.tp }] : []
	return x
}

const LANG_ORDER = ['en', 'fr', 'ja']
for (const g of Object.keys(GAMES)) {
	const sets = read(`${g}/sets.json`)
	if (!sets) continue
	const eur = read(`${g}/eur.json`), usd = read(`${g}/prices-usd.json`)
	const langs = readdirSync(join(dir, g)).map((f) => /^catalog-([a-z]+)\.json$/.exec(f)?.[1]).filter(Boolean)
		.sort((a, b) => (LANG_ORDER.indexOf(a) + 1 || 9) - (LANG_ORDER.indexOf(b) + 1 || 9))
	// For each set, its cards in the first language that has them
	const bySet = new Map()
	for (const lang of langs) {
		const local = new Map()
		for (const c of read(`${g}/catalog-${lang}.json`) ?? []) {
			if (bySet.has(c.s)) continue
			if (!local.has(c.s)) local.set(c.s, [])
			local.get(c.s).push(c)
		}
		for (const [s, cards] of local) bySet.set(s, { lang, cards })
	}
	const out = {}
	let priced = 0
	for (const [i, { lang, cards }] of bySet) {
		const set = sets[i]
		if (!set) continue
		// Gold cards (hyper rare) are a gold sheet with little to recognise: they come after the others
		const gold = (c) => /hyper|gold/i.test(c.r ?? '') ? 1 : 0
		const ranked = cards.map((c) => ({ c, p: priceOf(c.i, eur, usd), r: rarityScore(c.r), gd: gold(c) }))
			.sort((a, b) => a.gd - b.gd || b.p - a.p || b.r - a.r)
		for (const { c, p } of ranked) {
			const x = forImage(g, c)
			if (g === 'mtg' && x.im) { out[set.id] = [1, `https://cards.scryfall.io/art_crop/front/${x.im[0]}/${x.im[1]}/${x.im}.jpg`]; if (p) priced++; break }
			const urls = GAMES[g].images(x, set, lang, 'low').filter(Boolean)
			if (urls.length) { out[set.id] = [0, ...urls.slice(0, 2)]; if (p) priced++; break }
		}
	}
	writeFileSync(join(dir, g, 'setart.json'), JSON.stringify({ built: meta.built ?? null, s: out }))
	console.log(`${g}: ${Object.keys(out).length}/${sets.length} sets with a picture (${priced} from their most valuable card)`)
}
