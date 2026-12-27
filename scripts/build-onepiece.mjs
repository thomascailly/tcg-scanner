/**
 * One Piece Card Game — catalog (English names), prices and price history.
 *
 * Sources:
 *  - TCGCSV (TCGplayer catalog and prices, category 68): every set, every single card, its rarity,
 *    printed number (OP01-001) and product image; today's market price.
 *  - Rarebox archive (data/one-piece/<set>.json + maps/products/one-piece/<set>.json): daily TCGplayer
 *    prices since 2024, joined here by TCGplayer product id.
 * The French and Japanese prints carry the same code as the English one (OP01-001), so a scanned card
 * of any language lands on the right card; names are shown in English.
 *
 * Usage: node scripts/build-onepiece.mjs [--fetch] <tcgcsv dir> <rarebox dir> <out dir>
 *   --fetch downloads groups, products and prices from tcgcsv.com into <tcgcsv dir> first.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { despike } from './despike.mjs'

const args = process.argv.slice(2)
const FETCH = args[0] === '--fetch'
const [SRC, RB, OUT = 'build/data/onepiece'] = FETCH ? args.slice(1) : args
const CATEGORY = 68
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const today = Math.floor(Date.now() / 86400000)

async function download() {
	mkdirSync(SRC, { recursive: true })
	const ua = { 'User-Agent': `classeur-tcg/0.3 (+https://github.com/${process.env.GITHUB_REPOSITORY ?? 'thomascailly/tcg-scanner'})` }
	const get = async (url) => {
		for (let i = 0; ; i++) {
			try {
				const r = await fetch(url, { headers: ua })
				if (!r.ok) throw new Error(`${r.status}`)
				return await r.text()
			} catch (e) {
				if (i >= 3) throw new Error(`${url}: ${e.message}`)
				await new Promise((ok) => setTimeout(ok, 3000 * (i + 1)))
			}
		}
	}
	const base = `https://tcgcsv.com/tcgplayer/${CATEGORY}`
	const groups = await get(`${base}/groups`)
	writeFileSync(join(SRC, 'groups.json'), groups)
	for (const g of JSON.parse(groups).results) {
		writeFileSync(join(SRC, `${g.groupId}-products.json`), await get(`${base}/${g.groupId}/products`))
		writeFileSync(join(SRC, `${g.groupId}-prices.json`), await get(`${base}/${g.groupId}/prices`))
		await new Promise((ok) => setTimeout(ok, 150))   // be gentle with a free service
	}
}

const ext = (p, name) => p.extendedData?.find((e) => e.name === name)?.value ?? ''
// "Mr.0(Crocodile) (001) (Alternate Art)" → name "Mr.0(Crocodile)", edition "Alternate Art".
// A bracket is an edition only if it says so: "Mr.1 (Daz.Bonez)" is a name.
const EDITION = /\b(art|parallel|manga|sp|spr|tr|foil|topper|pre-?release|reprint|gold|silver|signed|signature|wanted|serial|promo|winner|judge|treasure|event|stamp(ed)?|anniversary|textured|jolly|demo|version|edition|alternate|full|super|special|championship|celebration|alt|deck|pack|box|tournament|store|flagship|red|blue|green|purple|black|yellow)\b|:/i
function splitName(name) {
	// Promo listings repeat the code: "Roronoa Zoro - OP01-025 (Ultra Deck: The Three Captains)"
	let n = String(name ?? '').trim().replace(/\s+-\s+[A-Z]{1,4}\d{0,2}-\d{3}\b/, ''), ed = ''
	for (;;) {
		const m = n.match(/\s+\(([^()]*)\)\s*$/)
		if (!m) break
		const inner = m[1].trim()
		if (/^\d+$/.test(inner)) { n = n.slice(0, m.index).trim(); continue }   // "(001)": the number
		if (!EDITION.test(inner)) break
		ed = ed ? inner + ' ' + ed : inner
		n = n.slice(0, m.index).trim()
	}
	return { n, ed }
}
const edSlug = (ed) => ({ spr: 'sp' })[slug(ed)] ?? slug(ed)

// Rarebox: TCGplayer product id → price series
function rareboxIndex() {
	const out = new Map()
	const maps = join(RB, 'maps', 'products', 'one-piece'), data = join(RB, 'data', 'one-piece')
	if (!existsSync(maps)) return out
	for (const f of readdirSync(maps)) {
		if (!f.endsWith('.json') || !existsSync(join(data, f))) continue
		const cards = readJson(join(data, f)).cards ?? {}
		for (const [pid, [key]] of Object.entries(readJson(join(maps, f)))) if (cards[key]) out.set(Number(pid), cards[key])
	}
	return out
}

async function main() {
	if (FETCH) await download()
	mkdirSync(join(OUT, 'history'), { recursive: true })
	const rb = rareboxIndex()
	// Boosters and decks first, so their cards get the plain ids (OP18-002); promos, collections and the release-event printings of
	// the same numbers, sold a week earlier, the suffixed ones
	const rank = (g) => {
		const ab = String(g.abbreviation ?? '').toUpperCase()
		if (/\b(RE|PRE|ANN)$/.test(ab)) return 2            // release-event printings
		return /^(OP\d|EB\d|PRB|ST-?\d)/.test(ab) ? 0 : 1    // boosters and decks, then promos and collections
	}
	const groups = readJson(join(SRC, 'groups.json')).results
		.sort((a, b) => rank(a) - rank(b) || (a.publishedOn ?? '').localeCompare(b.publishedOn ?? '') || a.groupId - b.groupId)
	const sets = [], cat = [], usd = {}, used = new Set(), setIds = new Set()
	let withHist = 0
	for (const g of groups) {
		const pf = join(SRC, `${g.groupId}-products.json`)
		if (!existsSync(pf)) continue
		const products = readJson(pf).results ?? []
		const prices = new Map()
		const qf = join(SRC, `${g.groupId}-prices.json`)
		if (existsSync(qf)) for (const q of readJson(qf).results ?? []) {
			const v = q.marketPrice ?? q.midPrice ?? q.lowPrice
			if (v != null && !prices.has(q.productId)) prices.set(q.productId, [String(q.subTypeName || 'Normal').toLowerCase(), v])
		}
		const singles = products.filter((p) => ext(p, 'Number'))
		if (!singles.length) continue
		let id = slug(g.abbreviation || g.name)
		if (setIds.has(id)) id += '-' + g.groupId
		setIds.add(id)
		const s = sets.length
		const set = { id, n: { en: g.name.replace(/^[A-Z]{2,4}-?\d*(-[A-Z]{2}\d+)?:\s*/, '') || g.name }, d: (g.publishedOn ?? '').slice(0, 10) || null,
			t: new Set(singles.map((p) => ext(p, 'Number').split('/')[0].trim().toUpperCase())).size, ab: g.abbreviation || '' }
		sets.push(set)
		const hist = {}
		for (const p of singles) {
			const num = ext(p, 'Number').split('/')[0].trim().toUpperCase()
			const { n, ed } = splitName(p.name)
			let cid = ed ? `${num}#${edSlug(ed)}` : num
			if (used.has(cid)) cid += '@' + p.productId     // same number reprinted in another set
			used.add(cid)
			const pr = prices.get(p.productId)
			const vt = pr?.[0] === 'foil' ? 'foil' : 'normal'
			const card = { i: cid, s, l: num, n, r: ext(p, 'Rarity') || null, v: [{ t: vt, tp: p.productId }] }
			if (ed) card.ed = ed
			cat.push(card)
			const series = rb.get(p.productId)
			const pts = series ? despike(series[vt] ?? Object.values(series)[0]) : null
			if (pts?.length) {
				let p0 = 0
				hist[cid] = { [vt]: { d: pts.map(([d]) => { const x = d - p0; p0 = d; return x }), p: pts.map(([, x]) => Math.round(x * 100)) } }
				withHist++
			}
			if (pr) usd[cid] = [[vt, pr[1], today]]
			else if (pts?.length) { const last = pts[pts.length - 1]; usd[cid] = [[vt, last[1], last[0]]] }
		}
		if (Object.keys(hist).length) {
			let u = 0
			for (const vars of Object.values(hist)) for (const e of Object.values(vars)) u = Math.max(u, e.d.reduce((a, x) => a + x, 0))
			writeFileSync(join(OUT, 'history', id.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify({ u, c: hist }))
		}
	}
	writeFileSync(join(OUT, 'sets.json'), JSON.stringify(sets))
	writeFileSync(join(OUT, 'catalog-en.json'), JSON.stringify(cat))
	writeFileSync(join(OUT, 'prices-usd.json'), JSON.stringify({ u: today, p: usd }))
	console.log(`One Piece : ${sets.length} extensions, ${cat.length} cartes, ${Object.keys(usd).length} prix, ${withHist} historiques`)
}
main().catch((e) => { console.error(e); process.exit(1) })
