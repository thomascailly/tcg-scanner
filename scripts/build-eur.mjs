/**
 * Prix Cardmarket (euros) + taux de change BCE + archive quotidienne.
 *
 * Usage : node scripts/build-eur.mjs <data> <archive> [price_guide_6.json] [eurofxref-daily.xml]
 *  - price_guide_6.json : guide de prix Pokémon publié chaque jour par Cardmarket
 *  - eurofxref-daily.xml : taux de référence BCE du jour
 * Sortie :
 *  - <data>/eur.json            prix actuels par carte et variante
 *  - <data>/eur-history/*.json   séries « tendance » reconstruites depuis l'archive
 *  - <data>/meta.json           dates de mise à jour et taux USD/EUR
 *  - <archive>/cardmarket/AAAA/AAAA-MM-JJ.json.gz   relevé du jour (à committer)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'

const [DATA = 'build/data', ARCHIVE = 'archive', GUIDE, ECB] = process.argv.slice(2)
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))
const day = (iso) => Math.floor(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86400000)

const sets = readJson(join(DATA, 'sets.json'))
const catalogs = { intl: readJson(join(DATA, 'catalog-en.json')), ja: readJson(join(DATA, 'catalog-ja.json')) }

// Produits Cardmarket utiles : idProduct -> [[carte, variante]]
const wanted = new Map()
for (const cat of Object.values(catalogs)) {
	for (const c of cat) {
		for (const v of c.v) {
			if (v.cm == null) continue
			if (!wanted.has(v.cm)) wanted.set(v.cm, [])
			const arr = wanted.get(v.cm)
			if (!arr.some(([i, t]) => i === c.i && t === v.t)) arr.push([c.i, v.t])
		}
	}
}

// 1. Relevé du jour -> archive
if (GUIDE && existsSync(GUIDE)) {
	const g = readJson(GUIDE)
	if (g.version !== 1) throw new Error(`Version de guide Cardmarket inattendue : ${g.version}`)
	const r2 = (x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : null)
	const snap = {}
	for (const it of g.priceGuides) {
		if (!wanted.has(it.idProduct)) continue
		snap[it.idProduct] = [it.trend, it.avg1, it.avg7, it.avg30, it.low,
			it['trend-holo'], it['avg1-holo'], it['avg7-holo'], it['avg30-holo'], it['low-holo']].map(r2)
	}
	const date = (g.createdAt ?? new Date().toISOString()).slice(0, 10)
	const dir = join(ARCHIVE, 'cardmarket', date.slice(0, 4))
	mkdirSync(dir, { recursive: true })
	writeFileSync(join(dir, `${date}.json.gz`), gzipSync(JSON.stringify({ createdAt: g.createdAt, p: snap })))
	console.log(`archive Cardmarket ${date} : ${Object.keys(snap).length} produits`)
}

// 2. Relecture de toute l'archive -> prix actuels + séries
const files = []
if (existsSync(join(ARCHIVE, 'cardmarket'))) {
	for (const y of readdirSync(join(ARCHIVE, 'cardmarket')).sort()) {
		for (const f of readdirSync(join(ARCHIVE, 'cardmarket', y)).sort()) files.push(join(ARCHIVE, 'cardmarket', y, f))
	}
}
const current = {}
const series = new Map()   // setId -> { localId -> { variant -> [[jour, centimes]] } }
const setOf = new Map()
for (const cat of Object.values(catalogs)) for (const c of cat) setOf.set(c.i, [sets[c.s].id, c.l])
let lastDate = null
for (const f of files) {
	const snap = JSON.parse(gunzipSync(readFileSync(f)).toString())
	const d = day(snap.createdAt ?? f.match(/(\d{4}-\d{2}-\d{2})/)[1])
	lastDate = snap.createdAt
	for (const [pid, vals] of Object.entries(snap.p)) {
		for (const [cid, vt] of wanted.get(Number(pid)) ?? []) {
			const holo = vt === 'reverse'
			const [trend, avg1, avg7, avg30, low] = holo ? vals.slice(5) : vals.slice(0, 5)
			if (trend == null && avg30 == null) continue
			current[cid] ??= {}
			current[cid][vt] = [trend, avg30, avg7, avg1, low]
			if (trend == null) continue
			const [setId, localId] = setOf.get(cid)
			if (!series.has(setId)) series.set(setId, {})
			const s = series.get(setId)
			s[localId] ??= {}
			const arr = (s[localId][vt] ??= [])
			// On ne garde un point que si la tendance a bougé (comme l'archive Rarebox)
			if (!arr.length || arr[arr.length - 1][1] !== Math.round(trend * 100)) arr.push([d, Math.round(trend * 100)])
		}
	}
}
writeFileSync(join(DATA, 'eur.json'), JSON.stringify({ u: lastDate, p: current }))
mkdirSync(join(DATA, 'eur-history'), { recursive: true })
for (const [setId, cards] of series) {
	const enc = {}
	for (const [lid, vars] of Object.entries(cards)) {
		enc[lid] = {}
		for (const [vt, pts] of Object.entries(vars)) {
			let prev = 0
			enc[lid][vt] = { d: pts.map(([d]) => { const x = d - prev; prev = d; return x }), p: pts.map(([, p]) => p) }
		}
	}
	writeFileSync(join(DATA, 'eur-history', setId.replace(/[^\w.-]/g, '_') + '.json'), JSON.stringify({ c: enc }))
}
console.log(`eur.json : ${Object.keys(current).length} cartes avec prix Cardmarket (${files.length} relevés archivés)`)

// 3. Taux BCE (on garde le précédent si le fichier manque)
const metaPath = join(DATA, 'meta.json')
const meta = existsSync(metaPath) ? readJson(metaPath) : { usdPerEur: 1.0704, rateDate: '2026-12-18' }
if (ECB && existsSync(ECB)) {
	const xml = readFileSync(ECB, 'utf8')
	const rate = xml.match(/currency=['"]USD['"]\s+rate=['"]([\d.]+)['"]/)
	const time = xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)
	if (rate) { meta.usdPerEur = Number(rate[1]); meta.rateDate = time?.[1] ?? meta.rateDate }
}
const usd = existsSync(join(DATA, 'prices-usd.json')) ? readJson(join(DATA, 'prices-usd.json')).u : null
meta.usdUpdated = usd ? new Date(usd * 86400000).toISOString().slice(0, 10) : null
meta.eurUpdated = lastDate ? lastDate.slice(0, 10) : null
meta.built = new Date().toISOString()
writeFileSync(metaPath, JSON.stringify(meta, null, 1))
console.log('meta.json :', JSON.stringify(meta))
