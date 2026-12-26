// What changes from one card game to another: languages, versions, images, where to read the card.
import {
	parseCardText, buildScanIndex, matchCard,
	parseMtgText, buildMtgIndex, matchMtg,
	parseYgoText, buildYgoIndex, matchYgo,
} from './ocr-match.js'

const tcgplayer = (tp, size) => tp ? `https://tcgplayer-cdn.tcgplayer.com/product/${tp}_${size === 'high' ? 'in_1000x1000' : '200w'}.jpg` : null
const firstTp = (card) => card.v?.find((v) => v.tp)?.tp

// Regions are fractions of the card [top, bottom, left, right]
export const GAMES = {
	pokemon: {
		id: 'pokemon', name: 'Pokémon', langs: ['fr', 'en', 'ja'],
		variants: { normal: ['Normale', 'Normal'], holo: ['Holo', 'Holo'], reverse: ['Reverse', 'Reverse holo'], firstEdition: ['1re édition', '1st edition'], unlimited: ['Unlimited', 'Unlimited'], wPromo: ['Promo W', 'W promo'] },
		eurFirst: true,
		images(card, set, lang, size) {
			const l = set.rg === 'ja' ? 'ja' : lang === 'ja' ? 'en' : lang
			const tc = (x) => `https://assets.tcgdex.net/${x}/${set.se}/${set.id}/${card.l}/${size === 'high' ? 'high' : 'low'}.webp`
			return [tc(l), l === 'fr' ? tc('en') : null, tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		ocr: { code: [[0.875, 0.995, 0, 1], [0.83, 0.96, 0, 1]], name: [0.025, 0.105, 0.04, 0.78] },
		index: (sets, catalogs) => buildScanIndex(sets, catalogs),
		parse: (texts) => parseCardText(texts.code),
		match: (parsed, name, lang, index) => matchCard(parsed, name, lang, index),
		numberLabel: (card, set) => `${card.l}${set.t ? '/' + set.t : ''}`,
	},
	mtg: {
		id: 'mtg', name: 'Magic', langs: ['fr', 'en'],
		variants: { normal: ['Non foil', 'Non-foil'], foil: ['Foil', 'Foil'], etched: ['Foil gravée', 'Etched foil'] },
		eurFirst: true,
		images(card, set, lang, size) {
			const id = card.im
			const sf = id ? `https://cards.scryfall.io/${size === 'high' ? 'normal' : 'small'}/front/${id[0]}/${id[1]}/${id}.jpg` : null
			return [sf, tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		ocr: { code: [[0.905, 0.99, 0.02, 0.62], [0.88, 0.995, 0, 1]], name: [0.035, 0.095, 0.06, 0.72] },
		index: (sets, catalogs) => buildMtgIndex(sets, catalogs),
		parse: (texts) => parseMtgText(texts.code),
		match: (parsed, name, lang, index) => matchMtg(parsed, name, lang, index),
		numberLabel: (card, set) => `${set.ab} ${card.l}`,
	},
	yugioh: {
		id: 'yugioh', name: 'Yu-Gi-Oh!', langs: ['fr', 'en'],
		variants: { '1st edition': ['1re édition', '1st Edition'], unlimited: ['Illimitée', 'Unlimited'], limited: ['Limitée', 'Limited'] },
		eurFirst: false,     // the Cardmarket price we have is per card, not per printing
		images(card, set, lang, size) {
			// YGOPRODeck asks not to hotlink its images: TCGplayer product images instead
			return [tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		ocr: { code: [[0.695, 0.775, 0.45, 0.98], [0.67, 0.80, 0.35, 1]], name: [0.03, 0.105, 0.05, 0.86], extra: [0.93, 0.985, 0.02, 0.45] },
		index: (sets, catalogs) => ({ ...buildYgoIndex(catalogs), sets }),
		parse: (texts) => {
			const p = parseYgoText(texts.code)
			if (!p.passcode && texts.extra) p.passcode = parseYgoText(texts.extra).passcode
			return p
		},
		match: (parsed, name, lang, index) => matchYgo(parsed, name, lang, index, index.sets),
		numberLabel: (card) => card.l,
	},
}
export const GAME_IDS = Object.keys(GAMES)
