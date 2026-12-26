/**
 * Yu-Gi-Oh! — catalog (EN + FR), prices and price history.
 *
 * Sources:
 *  - YGOPRODeck cardinfo.php (English) and cardinfo.php?language=fr (French names)
 *  - YGOPRODeck cardsets.php (set names, codes, sizes, release dates)
 *  - Rarebox archive (data/yugioh/<set-slug>.json) and its product map: TCGplayer prices and product ids
 * Images are NOT taken from YGOPRODeck (they ask not to hotlink): the app uses TCGplayer product images.
 *
 * Usage: node scripts/build-yugioh.mjs <cardinfo-en.json> <cardinfo-fr.json> <cardsets.json> <rarebox dir> <out dir>
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [EN, FR, SETS, RB, OUT = 'build/data/yugioh'] = process.argv.slice(2)
mkdirSync(join(OUT, 'history'), { recursive: true })
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
export const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
// "LOB-EN119" / "LOB-119" / "MRL-E129" / "LOB-FR119" -> "LOB-119"
export function codeKey(code) {
	const m = String(code).toUpperCase().match(/^([A-Z0-9]+)-(EN|FR|DE|IT|PT|SP|ES|JP|KR|AE|E|F|G|I|S|P)?([A-Z]?\d+)$/)
	return m ? `${m[1]}-${m[3]}` : String(code).toUpperCase()
}

const enCards = readJson(EN).data
const frNames = new Map(readJson(FR).data.map((c) => [c.id, c.name]))
const setList = readJson(SETS)

const sets = [], setIdx = new Map()
for (const s of setList.sort((a, b) => (a.tcg_date ?? '9').localeCompare(b.tcg_date ?? '9'))) {
	const id = slug(s.set_name)
	if (setIdx.has(id)) continue
	setIdx.set(id, sets.length)
	sets.push({ id, n: { en: s.set_name, fr: s.set_name }, d: s.tcg_date, t: s.num_of_cards ?? 0, ab: s.set_code })
}
function setFor(name) {
	const id = slug(name)
	if (!setIdx.has(id)) { setIdx.set(id, sets.length); sets.push({ id, n: { en: name, fr: name }, t: 0 }) }
	return setIdx.get(id)
}

// Rarebox: card code -> product ids, and code -> history file
const prodByCode = new Map()
const rbDir = join(RB, 'maps', 'products', 'yugioh')
if (existsSync(rbDir)) {
	for (const f of readdirSync(rbDir)) {
		for (const [pid, val] of Object.entries(readJson(join(rbDir, f)))) {
			const code = (Array.isArray(val) ? val[0] : val).toUpperCase()
			if (!prodByCode.has(code)) prodByCode.set(code, Number(pid))
		}
	}
}
const rbCache = new Map()
function rbSet(setId) {
	if (!rbCache.has(setId)) {
		const p = join(RB, 'data', 'yugioh', setId + '.json')
		rbCache.set(setId, existsSync(p) ? readJson(p) : null)
	}
	return rbCache.get(setId)
}

const catEn = [], catFr = [], usd = {}, eur = {}, hist = new Map()
const byCode = new Map()
let withHist = 0
for (const c of enCards) {
	const cm = Number(c.card_prices?.[0]?.cardmarket_price) || null
	for (const ps of c.card_sets ?? []) {
		const code = ps.set_code.toUpperCase()
		// One line per printing code; several rarities of the same code are merged
		const prev = byCode.get(code)
		if (prev) {
			if (!prev.r.split(' / ').includes(ps.set_rarity)) prev.r += ' / ' + ps.set_rarity
			continue
		}
		const s = setFor(ps.set_name)
		const setId = sets[s].id
		const series = rbSet(setId)?.cards?.[code] ?? null
		const variants = series ? Object.keys(series).filter((k) => series[k]?.length) : []
		const tp = prodByCode.get(code)
		const v = (variants.length ? variants : ['unlimited']).map((t) => (tp ? { t, tp } : { t }))
		const card = { i: code, s, l: code, n: c.name, r: ps.set_rarity, pc: c.id, v }
		byCode.set(code, card)
		catEn.push(card)
		catFr.push({ ...card, n: frNames.get(c.id) ?? c.name, ...(frNames.has(c.id) ? {} : { nf: 1 }) })
		if (series && variants.length) {
			if (!hist.has(setId)) hist.set(setId, {})
			const out = hist.get(setId)
			const pu = []
			for (const t of variants) {
				const pts = series[t]
				const last = pts[pts.length - 1]
				pu.push([t, last[1], last[0]])
				let p0 = 0
				;(out[code] ??= {})[t] = { d: pts.map(([d]) => { const x = d - p0; p0 = d; return x }), p: pts.map(([, x]) => Math.round(x * 100)) }
			}
			usd[code] = pu
			withHist++
		}
		// YGOPRODeck gives one Cardmarket price per card (all printings): shown as a "from" price
		if (cm) eur[code] = { all: [cm, null, null, null, null] }
	}
}
// French catalog shares the merged rarities
for (const f of catFr) f.r = byCode.get(f.i).r
for (const [setId, out] of hist) {
	let u = 0
	for (const vars of Object.values(out)) for (const e of Object.values(vars)) u = Math.max(u, e.d.reduce((a, x) => a + x, 0))
	writeFileSync(join(OUT, 'history', setId.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify({ u, c: out }))
}
const today = Math.floor(Date.now() / 86400000)
writeFileSync(join(OUT, 'sets.json'), JSON.stringify(sets))
writeFileSync(join(OUT, 'catalog-en.json'), JSON.stringify(catEn))
writeFileSync(join(OUT, 'catalog-fr.json'), JSON.stringify(catFr))
writeFileSync(join(OUT, 'prices-usd.json'), JSON.stringify({ u: today, p: usd }))
writeFileSync(join(OUT, 'eur.json'), JSON.stringify({ u: new Date().toISOString(), p: eur, scope: 'card' }))
console.log(`Yu-Gi-Oh! : ${sets.length} extensions, ${catEn.length} impressions, ${catFr.filter((c) => !c.nf).length} noms français, ` +
	`${withHist} historiques, ${prodByCode.size} produits TCGplayer`)
