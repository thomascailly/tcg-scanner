// Tests de la lecture OCR et de la recherche de carte sur le vrai catalogue.
// Usage : node scripts/test-ocr-match.mjs build/data
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { parseCardText, buildScanIndex, matchCard, normNumber, nameScore } from '../app/js/ocr-match.js'

const DATA = process.argv[2] ?? 'build/data'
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

console.log(`\n${pass} tests réussis`)
