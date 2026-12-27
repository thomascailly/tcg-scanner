// Recognition tests (OCR text -> card) on the real catalogs.
// Usage: node scripts/test-ocr-match.mjs build/data/pokemon [build/data/mtg] [build/data/yugioh] [build/data/onepiece]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { parseCardText, buildScanIndex, matchCard, normNumber, nameScore, parseMtgText, buildMtgIndex, matchMtg, parseYgoText, buildYgoIndex, matchYgo, codeKey, parseOpText, buildOpIndex, matchOp, guessGame, parseHp } from '../app/js/ocr-match.js'
import { existsSync } from 'node:fs'

const DATA = process.argv[2] ?? 'build/data/pokemon'
const MTG = process.argv[3]
const YGO = process.argv[4]
const OP = process.argv[5]
const j = (f) => JSON.parse(readFileSync(join(DATA, f), 'utf8'))
const sets = j('sets.json')
const catalogs = { en: j('catalog-en.json'), fr: j('catalog-fr.json'), ja: j('catalog-ja.json') }
const index = buildScanIndex(sets, catalogs)

let pass = 0
function t(label, fn) { fn(); pass++; console.log('ok -', label) }

t('normalisation des numéros', () => {
	assert.equal(normNumber('006/165'), '6')
	assert.equal(normNumber('TG05/TG30'), 'tg5')
	assert.equal(normNumber('SV001'), 'sv1')
})

t('analyse : code, langue, fraction', () => {
	const p = parseCardText('G MEW FR 006/165')
	assert.equal(p.num, '006'); assert.equal(p.total, 165); assert.equal(p.lang, 'fr'); assert.ok(p.codes.includes('MEW'))
})

t('analyse : confusions O/0 et I/1', () => {
	const p = parseCardText('MEW EN OO6/I65')
	assert.equal(p.num, '006'); assert.equal(p.total, 165)
})

t('Dracaufeu-ex 151 en français', () => {
	const r = matchCard(parseCardText('G MEW FR 006/165'), 'Dracaufeu-ex PV330', 'fr', index)
	assert.equal(r[0].card.i, 'sv03.5-006'); assert.equal(r[0].lang, 'fr'); assert.equal(r[0].card.n, 'Dracaufeu-ex')
})

t('même carte en anglais, langue imprimée prioritaire', () => {
	const r = matchCard(parseCardText('MEW EN 006/165'), 'Charizard ex', 'fr', index)
	assert.equal(r[0].card.i, 'sv03.5-006'); assert.equal(r[0].lang, 'en')
})

t('carte japonaise par code SV2a', () => {
	const r = matchCard(parseCardText('SV2a 201/165 SAR'), '', 'fr', index)
	assert.equal(r[0].card.i, 'SV2a-201'); assert.equal(r[0].lang, 'ja')
})

t('vieille carte sans code : numéro/total + nom', () => {
	const r = matchCard(parseCardText('4/102'), 'Charizard 120 HP', 'en', index)
	assert.ok(r.length > 0)
	assert.equal(r[0].card.i, 'base1-4', JSON.stringify(r.map((x) => [x.card.i, x.card.n, x.score])))
})

t('nom seul quand le numéro est illisible', () => {
	const r = matchCard(parseCardText(''), 'Pikachu', 'en', index)
	assert.ok(r.length > 0 && /Pikachu/.test(r[0].card.n))
})

t('ressemblance de nom tolérante aux fautes', () => {
	assert.ok(nameScore('Dracaufeu-ex', 'BASE Dracaufcu-ex PV 330') > 0.8)
})

t('carte FR en ne chargeant que le catalogue anglais (mêmes identifiants)', () => {
	const only = buildScanIndex(sets, { en: catalogs.en })
	const r = matchCard(parseCardText('G MEW FR 006/165'), '', 'en', only)
	assert.equal(r[0].card.i, 'sv03.5-006'); assert.equal(r[0].lang, 'fr')
})

t('Yu-Gi-Oh! : codes d\'impression', () => {
	assert.equal(codeKey('LOB-EN119'), codeKey('LOB-FR119'))
	assert.equal(codeKey('MRL-E129'), codeKey('MRL-F129'))
	const p = parseYgoText('LOB-FRI19')
	assert.equal(p.key, 'LOB-119'); assert.equal(p.lang, 'fr')
	assert.equal(parseYgoText('55144522').passcode, 55144522)
})

t('Magic : ligne de collection', () => {
	const a = parseMtgText('0107 M\nDMU • FR CHRIS RAHN')
	assert.equal(a.num, '107'); assert.equal(a.lang, 'fr'); assert.ok(a.codes.includes('DMU'))
	const b = parseMtgText('107/281 M\nDMU • EN')
	assert.equal(b.num, '107'); assert.equal(b.total, 281)
})

if (MTG && existsSync(join(MTG, 'catalog-en.json'))) {
	const ms = JSON.parse(readFileSync(join(MTG, 'sets.json'), 'utf8'))
	const mc = { en: JSON.parse(readFileSync(join(MTG, 'catalog-en.json'), 'utf8')), fr: JSON.parse(readFileSync(join(MTG, 'catalog-fr.json'), 'utf8')) }
	const mi = buildMtgIndex(ms, mc)
	t('Magic : Sheoldred par code + numéro (FR)', () => {
		const r = matchMtg(parseMtgText('0107 M\nDMU • FR'), '', 'fr', mi)
		assert.equal(r[0].card.i, 'dmu-107'); assert.equal(r[0].lang, 'fr'); assert.ok(r[0].score >= 3)
	})
	t('Magic : par le nom seul', () => {
		const r = matchMtg(parseMtgText(''), 'Sheoldred, the Apocalypse', 'en', mi)
		assert.ok(r.length && r[0].card.n === 'Sheoldred, the Apocalypse', JSON.stringify(r.slice(0, 2).map((x) => [x.card.i, x.score])))
	})
}
if (YGO && existsSync(join(YGO, 'catalog-en.json'))) {
	const ys = JSON.parse(readFileSync(join(YGO, 'sets.json'), 'utf8'))
	const yc = { en: JSON.parse(readFileSync(join(YGO, 'catalog-en.json'), 'utf8')), fr: JSON.parse(readFileSync(join(YGO, 'catalog-fr.json'), 'utf8')) }
	const yi = buildYgoIndex(yc)
	t('Yu-Gi-Oh! : Pot de Cupidité par code FR', () => {
		const r = matchYgo(parseYgoText('LOB-FR119'), '', 'fr', yi, ys)
		assert.ok(['LOB-EN119', 'LOB-119'].includes(r[0].card.i)); assert.equal(r[0].lang, 'fr')
	})
	t('Yu-Gi-Oh! : par passcode', () => {
		const r = matchYgo(parseYgoText('55144522'), 'Pot of Greed', 'en', yi, ys)
		assert.ok(r.length && r[0].card.pc === 55144522)
	})
}

t('One Piece : lecture du code', () => {
	assert.equal(parseOpText('OPO1-O25 SR').key, 'OP01-025')
	assert.equal(parseOpText('0P01-001 L').key, 'OP01-001')
	assert.equal(parseOpText('ST38 - 002 C').key, 'ST38-002')
	assert.equal(parseOpText('P-O75').key, 'P-075')
	assert.equal(parseOpText('rien').key, null)
})
if (OP && existsSync(join(OP, 'catalog-en.json'))) {
	const oi = buildOpIndex({ en: JSON.parse(readFileSync(join(OP, 'catalog-en.json'), 'utf8')) })
	t('One Piece : Roronoa Zoro OP01-025 par code', () => {
		const r = matchOp(parseOpText('OP01-025 SR'), '', 'en', oi)
		assert.equal(r[0].card.i, 'OP01-025'); assert.equal(r[0].card.n, 'Roronoa Zoro')
	})
	t('One Piece : version normale avant la parallèle', () => {
		const r = matchOp(parseOpText('OP01-024'), '', 'en', oi)
		assert.ok(r.length >= 2, JSON.stringify(r.map((x) => x.card.i)))
		assert.equal(r[0].card.i, 'OP01-024'); assert.ok(r.slice(1).some((x) => x.card.ed))
	})
	t('One Piece : par le nom seul', () => {
		const r = matchOp(parseOpText(''), 'Trafalgar Law', 'en', oi)
		assert.ok(r.length && r[0].card.n === 'Trafalgar Law')
	})
}

t('PV lus en haut à droite', () => {
	assert.equal(parseHp('PV 330'), 330); assert.equal(parseHp('HP12O'), 120); assert.equal(parseHp('Dracaufeu-ex PV330'), 330)
	assert.equal(parseHp('PV 35'), null); assert.equal(parseHp(''), null)
})
t('PV : départage deux cartes du même nom sans numéro lisible', () => {
	const withHp = matchCard({ ...parseCardText(''), hp: 330 }, 'Dracaufeu-ex', 'fr', index)
	assert.ok(withHp.length && withHp[0].card.hp === 330, JSON.stringify(withHp.slice(0, 3).map((r) => [r.card.i, r.card.hp, r.score])))
})

t('jeu deviné : un code et un numéro suffisent', () => {
	const codes = { pokemon: new Set(['MEW', 'SVI', 'PAR']), mtg: new Set(['DMU', 'BLB', 'ONE']) }
	const g = (bottom, mid = '') => guessGame({ bottom, mid }, codes)[0]?.game
	assert.equal(g('G MEW FR 006/165'), 'pokemon')
	assert.equal(g('©2023 Pokémon/Nintendo/Creatures/GAME FREAK 4/102'), 'pokemon')
	assert.equal(g('0107 M\nDMU • FR  Illus. Ryan Pancoast'), 'mtg')
	assert.equal(g('107/281 M\nDMU • EN'), 'mtg')
	assert.equal(g('55144522 ©1996 KAZUKI TAKAHASHI', 'LOB-FR119'), 'yugioh')
	assert.equal(g('', 'MRL-E129'), 'yugioh')
	assert.equal(g('SR OP01-025 ©EIICHIRO ODA'), 'onepiece')
	assert.equal(g('lorem ipsum'), undefined)
})

console.log(`\n${pass} tests réussis`)
