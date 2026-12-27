/**
 * Magic: The Gathering — catalog (EN + FR), current prices and price history.
 *
 * Sources:
 *  - Scryfall "All Cards" bulk file (JSON Lines, gzip): every printing in every language
 *  - Scryfall /sets list: names, release dates, printed sizes
 *  - Rarebox archive (data/mtg/<set>.json): TCGplayer price history since Feb 2024
 *
 * Usage: node scripts/build-mtg.mjs <all-cards.jsonl.gz> <sets.json> <rarebox dir> <out dir>
 */
import { createReadStream, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createGunzip } from 'node:zlib'
import { join } from 'node:path'
import readline from 'node:readline'
import { despike } from './despike.mjs'

const [ALL, SETS, RB, OUT = 'build/data/mtg'] = process.argv.slice(2)
mkdirSync(join(OUT, 'history'), { recursive: true })
const today = Math.floor(Date.now() / 86400000)

// Physical cards only: no tokens, art cards, digital-only or oversized products
const SKIP_SET_TYPES = new Set(['token', 'memorabilia', 'minigame', 'alchemy', 'treasure_chest', 'vanguard'])
const SKIP_LAYOUTS = new Set(['token', 'double_faced_token', 'emblem', 'art_series', 'scheme', 'planar', 'vanguard'])

const setsApi = JSON.parse(readFileSync(SETS, 'utf8')).data
const sets = []
const setIdx = new Map()
for (const s of setsApi.sort((a, b) => (a.released_at ?? '').localeCompare(b.released_at ?? ''))) {
	if (s.digital || SKIP_SET_TYPES.has(s.set_type)) continue
	setIdx.set(s.code, sets.length)
	sets.push({ id: s.code, n: { en: s.name, fr: s.name }, d: s.released_at, t: s.printed_size ?? s.card_count ?? 0, ab: s.code.toUpperCase(), st: s.set_type, ...(s.parent_set_code ? { pa: s.parent_set_code } : {}) })
}

const en = new Map(), fr = new Map()
const lines = readline.createInterface({ input: createReadStream(ALL).pipe(createGunzip()), crlfDelay: Infinity })
let n = 0
for await (let line of lines) {
	line = line.trim()
	if (!line || line === '[' || line === ']') continue
	if (line.endsWith(',')) line = line.slice(0, -1)
	const c = JSON.parse(line)
	n++
	if (c.digital || !setIdx.has(c.set) || SKIP_LAYOUTS.has(c.layout) || c.oversized) continue
	if (c.lang !== 'en' && c.lang !== 'fr') continue
	const key = `${c.set}-${c.collector_number}`
	const faces = c.card_faces ?? []
	const imgId = c.image_uris ? c.id : (faces[0]?.image_uris ? c.id : null)
	if (c.lang === 'en') {
		// Compact entry (~100k printings): rarity as one letter, finishes as letters, image id without dashes
		const finishes = (c.finishes ?? ['nonfoil']).map((f) => ({ nonfoil: 'n', foil: 'f', etched: 'e' })[f] ?? '').join('')
		const card = { i: key, s: setIdx.get(c.set), l: c.collector_number, n: c.name, r: (c.rarity ?? '?')[0], v: finishes || 'n', p: c.prices ?? {} }
		if (imgId) card.im = imgId.replace(/-/g, '')
		if (c.tcgplayer_id) card.tp = c.tcgplayer_id
		en.set(key, card)
	} else {
		const name = c.printed_name ?? (faces.length ? faces.map((f) => f.printed_name ?? f.name).join(' // ') : null)
		fr.set(key, { n: name, im: imgId?.replace(/-/g, '') })
	}
	if (n % 100000 === 0) process.stdout.write(`\r${n} cartes lues`)
}
console.log(`\r${n} cartes lues, ${en.size} impressions anglaises, ${fr.size} françaises`)

// Catalogs: the French catalog lists every printing, with its French name when it exists
const catEn = [], catFr = []
const usd = {}, eur = {}
for (const c of en.values()) {
	const { p, ...card } = c
	catEn.push(card)
	const f = fr.get(c.i)
	catFr.push({ ...card, n: f?.n ?? c.n, im: f?.im ?? c.im, ...(f?.n ? {} : { nf: 1 }) })
	const pu = [], pe = {}
	if (p.usd) pu.push(['normal', Number(p.usd), today])
	if (p.usd_foil) pu.push(['foil', Number(p.usd_foil), today])
	if (p.usd_etched) pu.push(['etched', Number(p.usd_etched), today])
	if (p.eur) pe.normal = [Number(p.eur), null, null, null, null]
	if (p.eur_foil) pe.foil = [Number(p.eur_foil), null, null, null, null]
	if (pu.length) usd[c.i] = pu
	if (Object.keys(pe).length) eur[c.i] = pe
}

// History: same set codes and collector numbers as Scryfall
const RB_VARIANT = { normal: 'normal', foil: 'foil', etched: 'foil' }
const bySet = new Map()
let withHist = 0
for (const card of catEn) {
	const setId = sets[card.s].id
	if (!bySet.has(setId)) {
		const p = join(RB, 'data', 'mtg', setId + '.json')
		bySet.set(setId, { rb: existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null, out: {} })
	}
	const b = bySet.get(setId)
	const entry = b.rb?.cards?.[String(card.l).toLowerCase()]
	if (!entry) continue
	let any = false
	for (const ch of card.v) {
		const vt = { n: 'normal', f: 'foil', e: 'etched' }[ch]
		const s = despike(entry[RB_VARIANT[vt]])
		if (!s?.length) continue
		let prev = 0
		;(b.out[card.l] ??= {})[vt] = { d: s.map(([d]) => { const x = d - prev; prev = d; return x }), p: s.map(([, x]) => Math.round(x * 100)) }
		any = true
	}
	if (any) withHist++
}
let lastDay = 0
for (const [setId, b] of bySet) {
	if (!Object.keys(b.out).length) continue
	if (b.rb) lastDay = Math.max(lastDay, Math.floor(Date.parse(b.rb.updated ?? 0) / 86400000) || 0)
	let u = 0
	for (const vars of Object.values(b.out)) for (const e of Object.values(vars)) u = Math.max(u, e.d.reduce((a, x) => a + x, 0))
	writeFileSync(join(OUT, 'history', setId.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify({ u, c: b.out }))
}

writeFileSync(join(OUT, 'sets.json'), JSON.stringify(sets))
writeFileSync(join(OUT, 'catalog-en.json'), JSON.stringify(catEn))
writeFileSync(join(OUT, 'catalog-fr.json'), JSON.stringify(catFr))
writeFileSync(join(OUT, 'prices-usd.json'), JSON.stringify({ u: today, p: usd }))
writeFileSync(join(OUT, 'eur.json'), JSON.stringify({ u: new Date().toISOString(), p: eur }))
console.log(`Magic : ${sets.length} extensions, ${catEn.length} cartes, ${catFr.filter((c) => !c.nf).length} noms français, ` +
	`${Object.keys(usd).length} prix USD, ${Object.keys(eur).length} prix EUR, ${withHist} historiques`)
