// What changes from one card game to another: languages, versions, images, themes, where to read the card.
import {
	parseCardText, buildScanIndex, matchCard,
	parseMtgText, buildMtgIndex, matchMtg,
	parseYgoText, buildYgoIndex, matchYgo,
	parseOpText, buildOpIndex, matchOp,
} from './ocr-match.js'

const tcgplayer = (tp, size) => tp ? `https://tcgplayer-cdn.tcgplayer.com/product/${tp}_${size === 'high' ? 'in_1000x1000' : '200w'}.jpg` : null
const firstTp = (card) => card.v?.find((v) => v.tp)?.tp

// Themes: the tabs of a game page. Each game sorts its sets into themes; a theme is a key and a
// label [fr, en]. Pokémon uses its series names straight from the data.
const byName = (rules, fallback) => (set) => {
	const name = set.n?.en ?? set.n?.fr ?? set.id
	for (const [key, re] of rules) if (re.test(name) || re.test(set.id)) return key
	return typeof fallback === 'function' ? fallback(set) : fallback
}
const MTG_FRANCHISES = [
	['spiderman', /spider-?man/i], ['marvel', /marvel/i], ['finalfantasy', /final fantasy/i],
	['lotr', /lord of the rings|middle-earth/i], ['warhammer', /warhammer/i], ['doctorwho', /doctor who/i],
	['fallout', /fallout/i], ['assassin', /assassin/i], ['avatar', /avatar/i], ['jurassic', /jurassic/i],
	['tmnt', /ninja turtles/i], ['startrek', /star trek/i], ['sld', /secret lair|^sl[a-z0-9]?$/i],
]
const MTG_TYPES = {
	expansion: 'expansion', core: 'core', masters: 'masters', commander: 'commander', draft_innovation: 'draft',
	funny: 'funny', promo: 'promo', alchemy: 'other', token: 'other', memorabilia: 'other',
}

// Regions are fractions of the card [top, bottom, left, right]
export const GAMES = {
	pokemon: {
		id: 'pokemon', name: 'Pokémon', short: 'PK', langs: ['fr', 'en', 'ja'],
		variants: { normal: ['Normale', 'Normal'], holo: ['Holo', 'Holo'], reverse: ['Reverse', 'Reverse holo'], firstEdition: ['1re édition', '1st edition'], unlimited: ['Unlimited', 'Unlimited'], wPromo: ['Promo W', 'W promo'] },
		eurFirst: true,
		images(card, set, lang, size) {
			const l = set.rg === 'ja' ? 'ja' : lang === 'ja' ? 'en' : lang
			const tc = (x) => `https://assets.tcgdex.net/${x}/${set.se}/${set.id}/${card.l}/${size === 'high' ? 'high' : 'low'}.webp`
			return [tc(l), l === 'fr' ? tc('en') : null, tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		logos: (set, lang) => set.rg === 'ja' ? [] : [lang === 'fr' && set.n?.fr ? 'fr' : 'en', 'en'].filter((x, i, a) => a.indexOf(x) === i)
			.map((l) => `https://assets.tcgdex.net/${l}/${set.se}/${set.id}/logo.webp`),
		setLangs: (set) => (set.rg === 'ja' ? ['ja'] : set.n?.fr ? ['fr', 'en'] : ['en']),
		inLatest: (set) => set.rg !== 'ja',     // Japanese sets stay in their own tab
		theme: (set) => (set.rg === 'ja' ? 'ja' : set.se),
		themeLabel: (key, set, ui) => (key === 'ja' ? (ui === 'en' ? 'Japanese sets' : 'Extensions japonaises') : set.sn?.[ui] ?? set.sn?.en ?? key),
		ocr: { code: [[0.875, 0.995, 0, 1], [0.83, 0.96, 0, 1]], name: [0.025, 0.105, 0.04, 0.78], hp: [0.02, 0.105, 0.6, 0.93] },
		index: (sets, catalogs) => buildScanIndex(sets, catalogs),
		parse: (texts) => parseCardText(texts.code),
		match: (parsed, name, lang, index) => matchCard(parsed, name, lang, index),
		numberLabel: (card, set) => `${card.l}${set.t ? '/' + set.t : ''}`,
	},
	mtg: {
		id: 'mtg', name: 'Magic', short: 'MTG', langs: ['fr', 'en'],
		variants: { normal: ['Non foil', 'Non-foil'], foil: ['Foil', 'Foil'], etched: ['Foil gravée', 'Etched foil'] },
		eurFirst: true,
		images(card, set, lang, size) {
			const id = card.im
			const sf = id ? `https://cards.scryfall.io/${size === 'high' ? 'normal' : 'small'}/front/${id[0]}/${id[1]}/${id}.jpg` : null
			return [sf, tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		logos: (set) => [`https://svgs.scryfall.io/sets/${set.id}.svg`],
		logoIsIcon: true,
		setLangs: () => ['fr', 'en'],
		// Universes Beyond first (Marvel, Spider-Man…: what players look for), then the kind of product
		theme: byName(MTG_FRANCHISES, (set) => MTG_TYPES[set.st] ?? 'other'),
		themeLabel: (key, set, ui) => THEME_LABELS.mtg[key]?.[ui === 'en' ? 1 : 0] ?? key,
		// Kinds of product come after the releases and franchises, in this order
		themeTail: ['expansion', 'core', 'commander', 'masters', 'draft', 'sld', 'promo', 'funny', 'other'],
		/**
		 * Each recent release is a theme of its own (Reality Fracture: the set, its Commander decks, its
		 * promos), so are the Universes Beyond franchises; older sets go by kind (Extensions, Commander…).
		 */
		themeMap(sets, ui) {
			const cutoff = new Date(Date.now() - 3 * 365 * 86400000).toISOString().slice(0, 10)
			const franchise = byName(MTG_FRANCHISES, null)
			const heads = sets.filter((s) => (s.st === 'expansion' || s.st === 'core') && (s.d ?? '') >= cutoff && !franchise(s))
			const headIds = new Set(heads.map((h) => h.id))
			const byId = new Map(sets.map((s) => [s.id, s]))
			const name = (s) => s.n?.en ?? s.id
			return sets.map((s) => {
				const f = franchise(s) ?? (s.pa && byId.has(s.pa) ? franchise(byId.get(s.pa)) : null)
				if (f) return { key: f, label: THEME_LABELS.mtg[f][ui === 'en' ? 1 : 0] }
				let head = null
				for (let p = s, i = 0; p && i < 4; p = p.pa ? byId.get(p.pa) : null, i++) if (headIds.has(p.id)) { head = p; break }
				head ??= heads.find((h) => name(s).startsWith(name(h) + ' ') || s.id === 'p' + h.id) ?? null
				if (head) return { key: 'set-' + head.id, label: head.n?.[ui] ?? name(head) }
				const k = MTG_TYPES[s.st] ?? 'other'
				return { key: k, label: THEME_LABELS.mtg[k][ui === 'en' ? 1 : 0] }
			})
		},
		ocr: { code: [[0.905, 0.99, 0.02, 0.62], [0.88, 0.995, 0, 1]], name: [0.035, 0.095, 0.06, 0.72] },
		index: (sets, catalogs) => buildMtgIndex(sets, catalogs),
		parse: (texts) => parseMtgText(texts.code),
		match: (parsed, name, lang, index) => matchMtg(parsed, name, lang, index),
		numberLabel: (card, set) => `${set.ab} ${card.l}`,
	},
	yugioh: {
		id: 'yugioh', name: 'Yu-Gi-Oh!', short: 'YGO', langs: ['fr', 'en'],
		variants: { '1st edition': ['1re édition', '1st Edition'], unlimited: ['Illimitée', 'Unlimited'], limited: ['Limitée', 'Limited'] },
		eurFirst: false,     // the Cardmarket price we have is per card, not per printing
		images(card, set, lang, size) {
			// YGOPRODeck asks not to hotlink its images: TCGplayer product images instead
			return [tcgplayer(firstTp(card), size)].filter(Boolean)
		},
		logos: () => [],
		setLangs: () => ['fr', 'en'],
		theme: byName([
			['promo', /promo|promotional|shonen|jump|magazine|movie pack|mattel|mcdonald|advent|redemption|tokens|judge/i],
			['speed', /speed duel/i],
			['tins', /\btins?\b|mega pack|mega-pack/i],
			['structure', /structure deck|starter deck|god deck|demo deck|legendary .*decks?|hero decks|deck set/i],
			['legend', /battles of legend|legendary duelists|legendary collection|dragons of legend/i],
			['reprint', /rarity collection|25th anniversary|retro pack|date reprint|pot collection|maximum gold|ghosts from the past|premium gold|quarter century bonanza|anniversary pack|collector'?s/i],
			['tournament', /tournament|championship|prize|hobby league|champion pack|turbo pack|astral pack|star pack|\bots\b/i],
			['duelist', /duelist pack/i],
			['special', /special edition|deluxe edition|advanced edition|super edition|value box|\bse\b/i],
		], 'core'),
		themeLabel: (key, set, ui) => THEME_LABELS.yugioh[key]?.[ui === 'en' ? 1 : 0] ?? key,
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
	onepiece: {
		id: 'onepiece', name: 'One Piece', short: 'OP', langs: ['en'],
		variants: { normal: ['Normale', 'Normal'], foil: ['Foil', 'Foil'] },
		eurFirst: false,     // TCGplayer prices only for now
		images: (card, set, lang, size) => [tcgplayer(firstTp(card), size)].filter(Boolean),
		logos: () => [],
		setLangs: () => ['en'],
		theme: (set) => {
			const ab = String(set.ab ?? '').toUpperCase()
			if (/\b(RE|PRE|ANN)$/.test(ab)) return 'events'
			if (/^OP\d/.test(ab)) return 'boosters'
			if (/^EB\d/.test(ab)) return 'extra'
			if (/^PRB/.test(ab)) return 'premium'
			if (/^(ST|SD|LT)|-DD$/.test(ab)) return 'decks'
			if (/(^|-)PR$/.test(ab) || /promo/i.test(set.n?.en ?? '')) return 'promo'
			return 'other'
		},
		themeLabel: (key, set, ui) => THEME_LABELS.onepiece[key]?.[ui === 'en' ? 1 : 0] ?? key,
		// Bottom right: code and rarity; bottom centre: name
		ocr: { code: [[0.86, 0.995, 0.42, 1], [0.74, 1, 0, 1]], name: [0.80, 0.93, 0.06, 0.94] },
		index: (sets, catalogs) => buildOpIndex(catalogs),
		parse: (texts) => parseOpText(texts.code),
		match: (parsed, name, lang, index) => matchOp(parsed, name, lang, index),
		numberLabel: (card) => card.l + (card.ed ? ' · ' + card.ed : ''),
		histKey: (card) => card.i,
	},
}
export const GAME_IDS = Object.keys(GAMES)

const THEME_LABELS = {
	mtg: {
		spiderman: ['Spider-Man', 'Spider-Man'], marvel: ['Marvel', 'Marvel'], finalfantasy: ['Final Fantasy', 'Final Fantasy'],
		lotr: ['Le Seigneur des Anneaux', 'The Lord of the Rings'], warhammer: ['Warhammer 40,000', 'Warhammer 40,000'],
		doctorwho: ['Doctor Who', 'Doctor Who'], fallout: ['Fallout', 'Fallout'], assassin: ["Assassin's Creed", "Assassin's Creed"],
		avatar: ['Avatar', 'Avatar'], jurassic: ['Jurassic World', 'Jurassic World'], tmnt: ['Tortues Ninja', 'Ninja Turtles'],
		startrek: ['Star Trek', 'Star Trek'], sld: ['Secret Lair', 'Secret Lair'],
		expansion: ['Extensions', 'Expansions'], core: ['Éditions de base', 'Core sets'], masters: ['Masters et Remastered', 'Masters and Remastered'],
		commander: ['Commander', 'Commander'], draft: ['Draft spécial', 'Draft innovation'], funny: ['Un-sets et parodies', 'Un-sets'],
		promo: ['Promos', 'Promos'], other: ['Autres', 'Other'],
	},
	yugioh: {
		core: ['Boosters', 'Core sets'], structure: ['Decks', 'Decks'], speed: ['Speed Duel', 'Speed Duel'], tins: ['Tins et Mega Packs', 'Tins and Mega Packs'],
		legend: ['Légendaires', 'Legendary'], reprint: ['Rééditions', 'Reprints'], tournament: ['Tournois', 'Tournament packs'],
		duelist: ['Duelist Packs', 'Duelist Packs'], special: ['Éditions spéciales', 'Special editions'], promo: ['Promos', 'Promos'],
	},
	onepiece: {
		boosters: ['Boosters', 'Boosters'], extra: ['Extra Boosters', 'Extra Boosters'], premium: ['Premium Boosters', 'Premium Boosters'],
		decks: ['Decks', 'Decks'], events: ['Cartes d\'événement', 'Event cards'], promo: ['Promos', 'Promos'], other: ['Autres', 'Other'],
	},
}
