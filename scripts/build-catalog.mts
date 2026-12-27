/**
 * Construit le catalogue des cartes à partir du dépôt TCGdex cards-database.
 *  - data/       -> cartes internationales (catalogues "en" et "fr")
 *  - data-asia/  -> cartes japonaises (catalogue "ja")
 *
 * Usage : npx tsx scripts/build-catalog.ts <chemin cards-database> <dossier de sortie>
 * Sortie : sets.json + catalog-<lang>.json + cards-index.json (pour la jointure des prix)
 */
import { readdirSync, statSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { join, basename, dirname, resolve } from 'node:path'
import { transformSync } from 'esbuild'

// Évalue un fichier TS de cards-database sans passer par le chargeur de modules
// (43 000 imports dynamiques saturent les descripteurs de fichiers).
const modCache = new Map<string, any>()
function evalTs(file: string): any {
	const abs = resolve(file)
	if (modCache.has(abs)) return modCache.get(abs)
	const { code } = transformSync(readFileSync(abs, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node20' })
	const module = { exports: {} as any }
	const req = (spec: string) => {
		if (!spec.startsWith('.')) return {}
		const target = resolve(dirname(abs), spec)
		if (existsSync(target + '.ts')) return evalTs(target + '.ts')
		return {} // interfaces.d.ts et autres imports de types
	}
	new Function('module', 'exports', 'require', code)(module, module.exports, req)
	const out = module.exports.default ?? module.exports
	modCache.set(abs, out)
	return out
}

const SRC = process.argv[2] ?? '.cache/cards-database'
const OUT = process.argv[3] ?? 'build/data'
mkdirSync(OUT, { recursive: true })

type Region = 'intl' | 'ja'
const REGIONS: Array<{ dir: string, region: Region }> = [
	{ dir: 'data', region: 'intl' },
	{ dir: 'data-asia', region: 'ja' },
]

// Variantes TCGdex -> libellé court
const VARIANT_ORDER = ['normal', 'holo', 'reverse', 'firstEdition', 'unlimited', 'wPromo']

interface OutVariant { t: string, tp?: number, cm?: number, st?: string }
interface OutCard {
	i: string          // id TCGdex (setId-localId)
	s: number          // index de l'extension dans sets.json
	l: string          // numéro local
	n: string          // nom dans la langue du catalogue
	r?: string         // rareté
	c?: string         // catégorie (Pokemon / Trainer / Energy)
	rm?: string        // marque de régulation
	il?: string        // illustrateur
	d?: number[]       // numéros Pokédex
	hp?: number        // points de vie (PV / HP), lus par le scanner pour départager deux cartes
	v: OutVariant[]
}

function listDirs(p: string) {
	return readdirSync(p).filter((f) => statSync(join(p, f)).isDirectory()).sort()
}

function pickDate(d: unknown, lang: string): string | undefined {
	if (!d) return undefined
	if (typeof d === 'string') return d
	if (typeof d === 'object') {
		const o = d as Record<string, string>
		return o[lang] ?? o.ja ?? o.en ?? Object.values(o)[0]
	}
	return undefined
}

function normVariants(card: any): OutVariant[] {
	const out: OutVariant[] = []
	const cardTp = card.thirdParty ?? {}
	if (Array.isArray(card.variants)) {
		for (const v of card.variants) {
			const tp = v.thirdParty ?? {}
			const o: OutVariant = { t: v.type ?? 'normal' }
			if (v.subtype) o.st = v.subtype
			const tcgp = tp.tcgplayer ?? cardTp.tcgplayer
			const cm = tp.cardmarket ?? cardTp.cardmarket
			if (typeof tcgp === 'number') o.tp = tcgp
			if (typeof cm === 'number') o.cm = cm
			out.push(o)
		}
	} else if (card.variants && typeof card.variants === 'object') {
		for (const k of VARIANT_ORDER) {
			if (card.variants[k]) {
				const o: OutVariant = { t: k }
				if (typeof cardTp.tcgplayer === 'number') o.tp = cardTp.tcgplayer
				if (typeof cardTp.cardmarket === 'number') o.cm = cardTp.cardmarket
				out.push(o)
			}
		}
	}
	if (out.length === 0) {
		const o: OutVariant = { t: 'normal' }
		if (typeof cardTp.tcgplayer === 'number') o.tp = cardTp.tcgplayer
		if (typeof cardTp.cardmarket === 'number') o.cm = cardTp.cardmarket
		out.push(o)
	}
	return out
}

const sets: any[] = []
const catalogs: Record<string, OutCard[]> = { en: [], fr: [], ja: [] }
let nFiles = 0, nErr = 0

for (const { dir, region } of REGIONS) {
	const root = join(SRC, dir)
	for (const serieDir of listDirs(root)) {
		for (const setDir of listDirs(join(root, serieDir))) {
			const setPath = join(root, serieDir, setDir)
			let setMod: any
			try {
				setMod = evalTs(setPath + '.ts')
			} catch (e) {
				console.warn('set illisible', setPath, (e as Error).message)
				continue
			}
			const set = setMod?.default ?? setMod
			// TCG Pocket est un jeu mobile : pas de cartes physiques à scanner ni à coter
			if (set.serie?.id === 'tcgp') continue
			const langs = region === 'ja' ? ['ja'] : ['en', 'fr']
			const setIdx = sets.length
			sets.push({
				id: set.id,
				rg: region,
				se: set.serie?.id,
				sn: region === 'ja' ? { ja: set.serie?.name?.ja } : { en: set.serie?.name?.en, fr: set.serie?.name?.fr },
				n: region === 'ja' ? { ja: set.name?.ja } : { en: set.name?.en, fr: set.name?.fr },
				d: pickDate(set.releaseDate, region === 'ja' ? 'ja' : 'en'),
				t: set.cardCount?.official ?? 0,
				ab: set.abbreviations?.official,
				abfr: set.abbreviations?.fr,
				tg: set.thirdParty?.tcgplayer,
				cmg: set.thirdParty?.cardmarket,
			})
			const files = readdirSync(setPath).filter((f) => f.endsWith('.ts')).sort()
			for (const f of files) {
				nFiles++
				let card: any
				try {
					card = evalTs(join(setPath, f))
					modCache.delete(resolve(join(setPath, f)))
				} catch (e) {
					nErr++
					continue
				}
				const localId = basename(f, '.ts')
				const base = {
					i: `${set.id}-${localId}`,
					s: setIdx,
					l: localId,
					r: card.rarity,
					c: card.category,
					rm: card.regulationMark,
					il: card.illustrator,
					d: card.dexId,
					hp: typeof card.hp === 'number' ? card.hp : undefined,
					v: normVariants(card),
				}
				for (const lang of langs) {
					const name = card.name?.[lang]
					if (!name) continue
					catalogs[lang].push({ ...base, n: name } as OutCard)
				}
			}
		}
		process.stdout.write(`\r${dir} ${serieDir.padEnd(30)} fichiers=${nFiles} erreurs=${nErr}`)
	}
}
console.log()

// Nettoyage des clés vides pour alléger le JSON
function compact<T extends object>(o: T): T {
	for (const [k, v] of Object.entries(o)) {
		if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) delete (o as any)[k]
	}
	return o
}
for (const s of sets) compact(s)
writeFileSync(join(OUT, 'sets.json'), JSON.stringify(sets))
for (const [lang, cards] of Object.entries(catalogs)) {
	cards.forEach(compact)
	writeFileSync(join(OUT, `catalog-${lang}.json`), JSON.stringify(cards))
	console.log(`catalog-${lang}.json : ${cards.length} cartes`)
}
console.log(`sets.json : ${sets.length} extensions, ${nErr} cartes illisibles sur ${nFiles}`)
