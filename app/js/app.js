import { CONFIG } from './config.js'
import { t, uiLang, setUiLang, UI_LANGS } from './i18n.js'
import { GAMES, GAME_IDS } from './games.js'
import {
	meta, loadMeta, checkUpdate, loadSets, loadGame, loadCatalog, game as G, findCard, setName, imageUrls, placeholder,
	priceOf, defaultVariant, variantsOf, variantLabel, trendOf, trendLabel, searchCards, historyOf,
	setsByDate, themesOf, cardsOfSet, isUpcoming, loadShowcase, loadSetArt,
	fmtEur, fmtUsd, fmtDay, fmtDate, pct, signedEur,
} from './data.js'
import { store, settings, cart, profile } from './store.js'
import { ads } from './ads.js'
import { drawChart } from './chart.js'
import { Scanner, readAny, photoToCard, getOcr, usesNativeReader } from './scan.js'
import { nameScore } from './ocr-match.js'

{
	const $ = (s, r = document) => r.querySelector(s)
	const $$ = (s, r = document) => [...r.querySelectorAll(s)]
	const view = $('#view')
	const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
	const CONDITIONS = ['NM', 'EX', 'GD', 'LP', 'PL', 'PO']
	const ui = () => (uiLang() === 'en' ? 'en' : 'fr')

	const state = {
		scanGame: GAME_IDS.includes(settings.get('scanGame', null)) ? settings.get('scanGame') : (GAME_IDS.includes(settings.get('game', null)) ? settings.get('game') : 'pokemon'),
		query: '',
		scanner: null,
		indexes: {},
		indexOrder: [],
		codeSets: null,
		setArt: {},
		newSets: {},
		showcase: null,
		cleanup: null,
	}
	/** Card language for a game: the last one picked, else the interface language if the game has it. */
	const cardLang = (g) => {
		const l = settings.get('lang.' + g, null)
		return GAMES[g].langs.includes(l) ? l : (GAMES[g].langs.includes(uiLang()) ? uiLang() : GAMES[g].langs[0])
	}
	const setCardLang = (l, g) => settings.set('lang.' + g, l)

	// ---------- small UI helpers ----------
	let toastTimer
	function toast(msg) {
		const el = $('#toast'); el.textContent = msg; el.classList.add('show')
		clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600)
	}
	const bytes = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' kB')
	const nf = (n) => Number(n).toLocaleString(ui() === 'en' ? 'en-GB' : 'fr-FR')

	/** <img> with a chain of sources, then a drawn placeholder. */
	function img(g, card, lang, size = 'low', cls = 'thumb') {
		const urls = imageUrls(g, card, lang, size)
		const ph = placeholder(g, card)
		const [first, ...rest] = urls.length ? urls : [ph]
		return `<img class="${cls}" loading="lazy" alt="" src="${esc(first)}" data-fb="${esc(rest.join('|'))}" data-ph="${esc(ph)}">`
	}
	/** Holo, reverse and foil versions: an iridescent sheen over the picture, so the version shows at a glance. */
	const isFoil = (v) => /holo|reverse|foil|etched/i.test(v ?? '')
	function pic(g, card, lang, variant, { size = 'low', cls = 'thumb', shine = false } = {}) {
		const tag = img(g, card, lang, size, cls)
		if (!isFoil(variant)) return tag
		return `<span class="foil${/reverse/i.test(variant) ? ' rev' : ''}${shine ? ' shine' : ''}${cls === 'card-img' ? ' big' : ''}" data-foil="${esc(variant)}">${tag}</span>`
	}
	document.addEventListener('error', (e) => {
		const el = e.target
		if (!(el instanceof HTMLImageElement) || !el.dataset.ph) return
		const rest = (el.dataset.fb ?? '').split('|').filter(Boolean)
		if (rest.length) { el.dataset.fb = rest.slice(1).join('|'); el.src = rest[0] }
		else if (el.src !== el.dataset.ph) { el.classList.remove('icon'); el.classList.add('ph'); el.src = el.dataset.ph; el.dataset.ph = '' }
	}, true)

	/** Set logo (Pokémon logo, Magic set symbol), or its code drawn as text. */
	// Game colours (same as --pk, --mtg, --ygo, --op in the stylesheet), for drawn placeholders
	const GAME_INK = { pokemon: '#ffd23f', mtg: '#ff9f43', yugioh: '#a77bff', onepiece: '#22c7a9' }
	const BLANK_CARD = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 63 88'><rect width='63' height='88' rx='4' fill='#f5f6f8' fill-opacity='.6'/></svg>`)
	function setCode(g, set) {
		const txt = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 72 40'><rect width='72' height='40' rx='6' fill='#272b36'/><text x='36' y='25' font-family='sans-serif' font-size='12' font-weight='700' fill='${GAME_INK[g]}' text-anchor='middle'>${String(set.ab || set.id).replace(/[<&'"]/g, '').slice(0, 9)}</text></svg>`
		return 'data:image/svg+xml,' + encodeURIComponent(txt)
	}
	function setLogo(g, set, lang) {
		const ph = setCode(g, set)
		const urls = GAMES[g].logos(set, lang)
		const [first, ...rest] = urls.length ? urls : [ph]
		return `<img class="setlogo${GAMES[g].logoIsIcon && urls.length ? ' icon' : ''}" loading="lazy" alt="" src="${esc(first)}" data-fb="${esc(rest.join('|'))}" data-ph="${esc(ph)}">`
	}
	/** Picture of a set in the lists: the artwork of its most valuable card, framed on the illustration. */
	function setArt(g, set, lang) {
		const a = state.setArt[g]?.[set.id]
		if (!a) return setLogo(g, set, lang)
		const [art, first, ...rest] = a
		return `<span class="setart ${art ? 'art' : BADGE[g]}"><img loading="lazy" alt="" src="${esc(first)}" data-fb="${esc(rest.join('|'))}" data-ph="${esc(setCode(g, set))}"></span>`
	}
	async function ensureSetArt(games) {
		await Promise.all(games.filter((g) => !(g in state.setArt)).map((g) => loadSetArt(g).then((a) => { state.setArt[g] = a?.s ?? null })))
	}

	const langChip = (l) => t('lang.short.' + l)
	function riskBadge(g, id, v) {
		const l = trendLabel(trendOf(g, id, v))
		return l?.cls ? `<span class="risk ${l.cls}">${esc(l.text)}</span>` : ''
	}
	function priceHtml(p, qty = 1) {
		if (p.value == null && p.floor != null) return `<small>${t('price.from')}</small> ${fmtEur(p.floor)}`
		return fmtEur(p.value != null ? p.value * qty : null)
	}
	function row(g, card, lang, { variant, qty, extra = '', href } = {}) {
		const s = G(g).sets[card.s]
		const v = variant ?? defaultVariant(g, card)
		const p = priceOf(g, card.i, v)
		return `<li><a class="row" href="${href ?? `#/card/${g}/${lang}/${encodeURIComponent(card.i)}`}">
			${pic(g, card, lang, v)}
			<span class="main"><b>${esc(card.n)}</b>
				<span class="sub"><span class="flag">${langChip(lang)}</span> ${esc(setName(s, lang))} · ${esc(GAMES[g].numberLabel(card, s))}${variant ? ' · ' + esc(variantLabel(g, variant)) : ''}</span>${extra}</span>
			<span class="price">${qty > 1 ? `<small>×${qty}</small>` : ''}${priceHtml(p, qty ?? 1)}${riskBadge(g, card.i, v)}</span>
		</a></li>`
	}

	// ---------- header and tab bar ----------
	function renderHeader() {
		$$('.tabs [data-tab]').forEach((a) => { a.querySelector('span').textContent = t('tab.' + a.dataset.tab) })
		document.title = t('app.name')
		$('.brand b').textContent = t('app.name')
		renderCartBadge()
	}
	function renderCartBadge() {
		const n = cart.count()
		const b = $('#cart-dot')
		b.textContent = n > 99 ? '99+' : String(n)
		b.hidden = n === 0
		const bar = $('#cartbar')
		if (bar) renderCartBar()
	}
	cart.onChange(renderCartBadge)

	// ---------- Back button (Android) ----------
	// What opens over a page (a sheet, the scanner's proposal) adds a step to the history, so the
	// phone's Back closes it instead of leaving the page. Closed from a button, the step is taken back.
	const overlays = []
	let ownBacks = 0, pendingSteps = 0
	function pushOverlay(close) {
		overlays.push(close)
		// A step being taken back is still on its way: add the new one after it, or it would be the one undone
		if (ownBacks) pendingSteps++; else history.pushState({ overlay: overlays.length }, '')
	}
	function dropOverlay(close, { viaLink = false } = {}) {
		const i = overlays.lastIndexOf(close)
		if (i < 0) return
		overlays.splice(i, 1)
		if (!viaLink) { ownBacks++; history.back() }   // a link leaves the page anyway: keep its step
	}
	window.addEventListener('popstate', () => {
		if (ownBacks) {
			ownBacks--
			if (!ownBacks) for (; pendingSteps; pendingSteps--) history.pushState({ overlay: overlays.length }, '')
			return
		}
		overlays.pop()?.({ fromBack: true })
	})
	window.addEventListener('hashchange', () => { overlays.length = 0 })
	// In the APK, the App plugin hands the phone's Back to the page: one step back in the history
	// (which closes a sheet or the proposal first), and at the first page the app goes to the background.
	// The WebView's own canGoBack is not used: it skips the steps added without a tap (a page opened by
	// the app itself), so it can send the app away while a sheet is still open.
	const capApp = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.App : null
	capApp?.addListener('backButton', () => {
		let moved = false
		const mark = () => { moved = true }
		window.addEventListener('popstate', mark, { once: true })
		history.back()
		setTimeout(() => {
			window.removeEventListener('popstate', mark)
			if (!moved) (capApp.minimizeApp ?? capApp.exitApp).call(capApp)
		}, 350)
	})

	// The sheet open now: its close function (also run by Back) and what to do once it is closed
	let sheet = null
	function openSheet(html, bind, { onClose } = {}) {
		const sh = $('#sheet')
		const before = sheet
		sh.innerHTML = `<div role="dialog" aria-modal="true">${html}</div>`
		sh.hidden = false
		sh.onclick = (e) => { if (e.target === sh) closeSheet() }
		const close = () => { if (sheet?.close === close) { sheet = null; hideSheet() } onClose?.() }
		sheet = { close }
		if (before) {
			// One sheet replacing another keeps the same history step
			const i = overlays.lastIndexOf(before.close)
			if (i >= 0) overlays[i] = close; else pushOverlay(close)
			before.close()
		} else pushOverlay(close)
		bind?.(sh)
		sh.querySelector('button, select, input')?.focus()
	}
	function hideSheet() { const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = '' }
	function closeSheet() {
		const c = sheet?.close
		if (c) { dropOverlay(c); c() } else hideSheet()
	}

	/** Small sheet asking for a new binder name; resolves with the binder, or null. */
	function newBinderSheet() {
		return new Promise((resolve) => {
			openSheet(`<h2>${t('binders.new')}</h2>
				<label for="nb-n">${t('cart.newName')}</label><input id="nb-n" type="text" placeholder="${esc(t('binders.newPlaceholder'))}">
				<div class="actions"><button class="btn" id="nb-x">${t('add.cancel')}</button><button class="btn primary" id="nb-ok">${t('binders.create')}</button></div>`, () => {
				$('#nb-n').focus()
				$('#nb-x').onclick = () => { closeSheet(); resolve(null) }
				$('#nb-ok').onclick = async () => { const b = await store.create($('#nb-n').value.trim() || t('binders.new')); resolve(b); closeSheet() }
			}, { onClose: () => resolve(null) })
		})
	}

	// ---------- browse: games column, game page, set page ----------
	const BADGE = { pokemon: 'pk', mtg: 'mtg', yugioh: 'ygo', onepiece: 'op' }
	/** A game's badge: the artwork of a well-known card of that game (picked each night), on the game's
	 *  colour; its letters show if the picture cannot load. */
	function gameBadge(g, cls = '') {
		const b = state.showcase?.games?.[g]?.badge
		const pic = b ? `<i style="background-image:url('${esc(b.url)}');background-size:${esc(b.crop[0])};background-position:${esc(b.crop[1])} ${esc(b.crop[2])}"></i>` : ''
		return `<span class="badge ${BADGE[g]}${cls ? ' ' + cls : ''}" aria-hidden="true">${GAMES[g].short}${pic}</span>`
	}
	async function ensureShowcase() { state.showcase ??= await loadShowcase(); return state.showcase }
	function rail(active) {
		const item = (id, label, badge) => `<a href="#/g/${id}" ${active === id ? 'aria-current="page"' : ''}>${badge}<span>${esc(label)}</span></a>`
		const grid = `<span class="badge all" aria-hidden="true"><svg viewBox="0 0 20 20"><rect x="2" y="2" width="7" height="7" rx="1.5"/><rect x="11" y="2" width="7" height="7" rx="1.5"/><rect x="2" y="11" width="7" height="7" rx="1.5"/><rect x="11" y="11" width="7" height="7" rx="1.5"/></svg></span>`
		return `<nav class="rail" aria-label="${t('browse.sagas')}">
			${item('all', t('browse.all'), grid)}
			${GAME_IDS.map((g) => item(g, GAMES[g].name, gameBadge(g))).join('')}
		</nav>`
	}
	function setRow(g, x, lang, { showGame = false } = {}) {
		const s = x.s
		const sub = [showGame ? GAMES[g].name : '', s.d ? fmtDate(s.d) : '', s.t ? t(s.t === 1 ? 'browse.setCount1' : 'browse.setCount', { n: nf(s.t) }) : ''].filter(Boolean).join(' · ')
		return `<li><a class="setrow" href="#/set/${g}/${encodeURIComponent(s.id)}">${setArt(g, s, lang)}
			<span class="main"><b>${esc(setName(s, lang))}</b><span class="sub">${esc(sub)}</span></span>
			${isUpcoming(s) ? `<span class="tag">${t('browse.upcoming')}</span>` : state.newSets[g + ':' + s.id] ? `<span class="tag new">${t('browse.new')}</span>` : ''}</a></li>`
	}

	/**
	 * Sets that came into the app since the last visit (shown as new for 14 days): the set lists of
	 * the recent months are remembered per game; on the first visit of a game nothing is new.
	 */
	function noteNewSets(all) {
		const today = new Date().toISOString().slice(0, 10)
		const cutoff = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10)
		const known = settings.get('knownSets', {}) ?? {}
		const fresh = Object.fromEntries(Object.entries(settings.get('newSets', {}) ?? {}).filter(([, d]) => Date.now() - Date.parse(d) < 14 * 864e5))
		const added = []
		for (const [g, sets] of Object.entries(all)) {
			if (!sets) continue
			const ids = sets.filter((x) => !x.d || x.d >= cutoff).map((x) => x.id)
			if (known[g]) {
				const before = new Set(known[g])
				for (const x of sets) if (ids.includes(x.id) && !before.has(x.id) && !fresh[g + ':' + x.id]) { fresh[g + ':' + x.id] = today; added.push({ g, s: x }) }
			}
			known[g] = ids
		}
		settings.set('knownSets', known); settings.set('newSets', fresh)
		state.newSets = fresh
		return added
	}

	async function viewBrowse(g = settings.get('browseGame', 'all'), tab = null) {
		if (g !== 'all' && !GAMES[g]) g = 'all'
		settings.set('browseGame', g)
		await ensureShowcase()
		view.innerHTML = `<div class="browse">${rail(g)}<section class="browse-main" id="bm"><p class="loading-line">${t('browse.loadingSets')}</p></section></div>`
		const main = $('#bm')
		if (g === 'all') return browseAll(main)
		return browseGame(main, g, tab)
	}

	async function browseAll(main) {
		const lang = ui()
		// Only the set lists (small files): prices and catalogs load when a set is opened
		const all = {}
		await Promise.all([...GAME_IDS.map((g) => loadSets(g).then((s) => { all[g] = s }).catch(() => null)), ensureSetArt(GAME_IDS)])
		const games = GAME_IDS.filter((g) => all[g])
		const show = (await ensureShowcase())?.games ?? {}
		const tiles = games.map((g) => {
			const cards = all[g].reduce((a, s) => a + (s.t || 0), 0)
			// Three of the game's most valuable recent cards, fanned like the logo; blank cards if none
			const picks = (show[g]?.cards ?? []).filter((c) => all[g][c.s]).slice(0, 3)
			const fan = picks.length === 3
				? picks.map((c) => {
					const s = all[g][c.s], urls = GAMES[g].images(c, s, cardLangFor(g, s), 'low')
					return `<img class="fanimg" loading="lazy" alt="" src="${esc(urls[0] ?? BLANK_CARD)}" data-fb="${esc(urls.slice(1).join('|'))}" data-ph="${BLANK_CARD}">`
				}).join('')
				: '<i class="fanimg"></i><i class="fanimg"></i><i class="fanimg"></i>'
			return `<li><a class="gametile ${BADGE[g]}" href="#/g/${g}">
				<span class="fan" aria-hidden="true">${fan}</span>
				<span class="gt-text"><b>${esc(GAMES[g].name)}</b><span class="sub">${t('browse.nCards', { n: nf(cards) })}</span><span class="sub">${t('browse.nSets', { n: nf(all[g].length) })}</span></span></a></li>`
		}).join('')
		const added = noteNewSets(Object.fromEntries(games.map((g) => [g, all[g]])))
		if (added.length) toast(t(added.length === 1 ? 'browse.added1' : 'browse.added', { n: added.length, names: added.slice(0, 3).map(({ g, s }) => setName(s, cardLangFor(g, s))).join(', ') }))
		const pick = (filter, n) => games.flatMap((g) => setsByDate(g, all[g]).filter((x) => filter(g, x) && (GAMES[g].inLatest?.(x.s) ?? true)).slice(0, n).map((x) => ({ g, x })))
		const latest = pick((g, x) => !isUpcoming(x.s), 8).sort((a, b) => (b.x.s.d ?? '').localeCompare(a.x.s.d ?? '')).slice(0, 12)
		// New in the app (since the last visit), then the sets announced, soonest first
		const fresh = pick((g, x) => state.newSets[g + ':' + x.s.id], 20).sort((a, b) => (b.x.s.d ?? '9').localeCompare(a.x.s.d ?? '9')).slice(0, 8)
		const soon = games.flatMap((g) => setsByDate(g, all[g]).filter((x) => isUpcoming(x.s) && (GAMES[g].inLatest?.(x.s) ?? true)).map((x) => ({ g, x })))
			.sort((a, b) => a.x.s.d.localeCompare(b.x.s.d)).slice(0, 8)
		const list = (items) => `<ul class="sets">${items.map(({ g, x }) => setRow(g, x, cardLangFor(g, x.s), { showGame: true })).join('')}</ul>`
		main.innerHTML = `<h1>${t('browse.allTitle')}</h1>
			<ul class="gametiles">${tiles}</ul>
			${fresh.length ? `<h2>${t('browse.newTitle')}</h2>${list(fresh)}` : ''}
			<h2>${t('browse.latestAll')}</h2>
			${list(latest)}
			${soon.length ? `<h2>${t('browse.soonTitle')}</h2>${list(soon)}` : ''}`
	}
	/** Language used to show a set: the chosen card language when the set exists in it. */
	function cardLangFor(g, set) {
		const langs = GAMES[g].setLangs(set)
		const l = cardLang(g)
		return langs.includes(l) ? l : langs.includes(ui()) ? ui() : langs[0]
	}

	async function browseGame(main, g, tab) {
		let sets
		try { [sets] = await Promise.all([loadSets(g), ensureSetArt([g])]) } catch (e) { main.innerHTML = `<p class="empty">${esc(t('error.load', { msg: e.message }))}</p>`; return }
		noteNewSets({ [g]: sets })
		const themes = themesOf(g, ui(), sets)
		const tabs = [['latest', t('browse.tab.latest')], ...themes.map((th) => [th.key, th.label]), ['trends', t('browse.tab.trends')]]
		if (!tabs.some(([k]) => k === tab)) tab = settings.get('tab.' + g, 'latest')
		if (!tabs.some(([k]) => k === tab)) tab = 'latest'
		settings.set('tab.' + g, tab)
		const ph = g === 'yugioh' ? t('browse.searchYgo') : g === 'onepiece' ? t('browse.searchOp') : t('browse.search', { game: GAMES[g].name })
		main.innerHTML = `
			<div class="gamehead"><h1>${esc(GAMES[g].name)}</h1></div>
			<label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
				<input id="q" type="search" autocomplete="off" placeholder="${esc(ph)}" value="${esc(state.query)}" aria-label="${esc(ph)}"></label>
			<div class="pills" role="tablist" id="pills">${tabs.map(([k, label]) => `<button role="tab" data-tab="${esc(k)}" aria-selected="${k === tab}">${esc(label)}</button>`).join('')}</div>
			<div id="tabbody"></div>`
		const body = $('#tabbody')
		const showTab = async (k) => {
			tab = k; settings.set('tab.' + g, k)
			$$('#pills [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === k)))
			if (k === 'trends') { body.innerHTML = `<p class="loading-line">${t('loading')}</p>`; body.innerHTML = await trendsHtml(g); return }
			const list = k === 'latest' ? setsByDate(g, sets).filter((x) => GAMES[g].inLatest?.(x.s) ?? true) : themes.find((th) => th.key === k)?.sets ?? []
			let shown = k === 'latest' ? 30 : 200
			const render = () => {
				body.innerHTML = `<ul class="sets">${list.slice(0, shown).map((x) => setRow(g, x, cardLangFor(g, x.s))).join('')}</ul>
					${list.length > shown ? `<button class="btn block" id="more">${t('browse.more', { n: list.length - shown })}</button>` : ''}`
				$('#more')?.addEventListener('click', () => { shown += 60; render() })
			}
			render()
			history.replaceState(null, '', `#/g/${g}/${encodeURIComponent(k)}`)
		}
		$$('#pills [data-tab]').forEach((b) => b.addEventListener('click', () => { state.query = ''; $('#q').value = ''; showTab(b.dataset.tab) }))
		$('#pills [aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' })

		// Search inside the game, in the chosen card language
		const q = $('#q')
		const lang = cardLang(g)
		const search = async () => {
			state.query = q.value
			if (!q.value.trim()) return showTab(tab)
			body.innerHTML = `<p class="loading-line">${t('loading')}</p>`
			await loadCatalog(g, lang, (n) => { const el = body.querySelector('.loading-line'); if (el) el.textContent = t('loading.catalog', { game: GAMES[g].name, size: bytes(n) }) })
			if (q.value !== state.query) return
			const res = searchCards(g, lang, q.value)
			body.innerHTML = res.length
				? `<p class="muted small">${res.length === 60 ? t('search.first') : t('search.results', { n: res.length })}</p><ul class="rows">${res.map((c) => row(g, c, lang)).join('')}</ul>`
				: `<p class="empty">${t('search.none')}</p>`
		}
		let tm; q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(search, 150) })
		if (state.query) await search(); else await showTab(tab)
	}

	async function trendsHtml(g) {
		const lang = cardLang(g)
		await loadGame(g)
		await loadCatalog(g, lang)
		const scored = []
		for (const c of G(g).catalogs[lang]) {
			const v = defaultVariant(g, c); const tr = trendOf(g, c.i, v)
			if (!tr) continue
			const p = priceOf(g, c.i, v).value
			if (p >= 20) scored.push([c, tr, p])
		}
		if (!scored.length) return `<p class="empty">${t(G(g).trendMeta?.disabled ? 'card.trend.weak' : 'card.trend.none')}</p>`
		const list = (title, arr, fmt) => `<h2>${title}</h2><p class="muted small h2sub">${t('home.risk.sub')}</p>
			<ul class="rows">${arr.map(([c, tr]) => row(g, c, lang, { extra: `<span class="sub">${fmt(tr)}</span>` })).join('')}</ul>`
		return list(t('home.risk'), [...scored].sort((a, b) => b[1].down - a[1].down).slice(0, 10), (tr) => t('down30', { p: pct(tr.down) }))
			+ list(t('home.rise'), [...scored].sort((a, b) => b[1].up - a[1].up).slice(0, 10), (tr) => t('up30', { p: pct(tr.up) }))
			+ `<p class="muted small">${t('home.priceNote', { date: meta.rateDate })}</p>`
	}

	async function viewSet(g, setId) {
		if (!GAMES[g]) return viewBrowse()
		view.innerHTML = `<div class="browse">${rail(g)}<section class="browse-main" id="bm"><p class="loading-line">${t('loading')}</p></section></div>`
		const main = $('#bm')
		try { await loadGame(g) } catch (e) { main.innerHTML = `<p class="empty">${esc(t('error.load', { msg: e.message }))}</p>`; return }
		const si = G(g).sets.findIndex((s) => s.id === setId)
		const s = G(g).sets[si]
		if (!s) { main.innerHTML = `<p class="empty">${t('card.notFound')}</p>`; return }
		const langs = GAMES[g].setLangs(s)
		let lang = cardLangFor(g, s)
		let { sort, dir } = settings.get('setSort', { sort: 'number', dir: 'asc' })
		const tab = settings.get('tab.' + g, 'latest')
		main.innerHTML = `
			<p class="crumb"><a href="#/g/${g}/${encodeURIComponent(tab)}">‹ ${esc(GAMES[g].name)}</a></p>
			<div class="sethead">${setLogo(g, s, lang)}<div><h1 id="setname">${esc(setName(s, lang))}</h1>
				<p class="muted small">${esc([s.ab, s.d ? fmtDate(s.d) : '', s.t ? t(s.t === 1 ? 'browse.setCount1' : 'browse.setCount', { n: nf(s.t) }) : ''].filter(Boolean).join(' · '))}</p></div></div>
			<div class="setctl">
				${langs.length > 1 ? `<div class="seg" role="group" aria-label="${t('browse.lang')}">${langs.map((l) => `<button data-l="${l}" aria-pressed="${l === lang}">${langChip(l)}</button>`).join('')}</div>` : `<span class="flag">${langChip(lang)}</span>`}
				<label class="small inline-label">${t('browse.sort')} <select id="sort">${['number', 'price', 'name'].map((k) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${t('browse.sort.' + k)}</option>`).join('')}</select></label>
				<button class="tool" id="dir" aria-label="${t('browse.sort')}">${t(dir === 'asc' ? 'browse.asc' : 'browse.desc')}</button>
			</div>
			${g === 'onepiece' ? `<p class="muted small">${t('browse.onlyEn')}</p>` : ''}
			<p class="muted small" id="setvalue"></p>
			<ul class="cardgrid" id="grid"></ul>
			<div id="gridmore"></div>`
		let shown = 120
		const render = async () => {
			$('#grid').innerHTML = `<li class="loading-line">${t('loading')}</li>`
			await loadCatalog(g, lang)
			const cards = cardsOfSet(g, lang, si, sort, dir)
			const total = cards.reduce((a, c) => a + (priceOf(g, c.i, defaultVariant(g, c)).value ?? 0), 0)
			$('#setvalue').textContent = cards.length ? t('browse.setValue', { v: fmtEur(total) }) : ''
			$('#setname').textContent = setName(s, lang)
			if (!cards.length) { $('#grid').innerHTML = `<li class="empty">${t('browse.setEmpty')}</li>`; $('#gridmore').innerHTML = ''; return }
			$('#grid').innerHTML = cards.slice(0, shown).map((c) => {
				const p = priceOf(g, c.i, defaultVariant(g, c))
				return `<li><a href="#/card/${g}/${lang}/${encodeURIComponent(c.i)}">${img(g, c, lang, 'low', 'gimg')}
					<b>${esc(c.n)}</b><span class="sub">${esc(GAMES[g].numberLabel(c, s))}</span><span class="price">${priceHtml(p)}</span></a></li>`
			}).join('')
			$('#gridmore').innerHTML = cards.length > shown ? `<button class="btn block" id="more">${t('browse.more', { n: cards.length - shown })}</button>` : ''
			$('#more')?.addEventListener('click', () => { shown += 120; render() })
		}
		$$('[data-l]', main).forEach((b) => b.addEventListener('click', () => {
			lang = b.dataset.l; setCardLang(lang, g)
			$$('[data-l]', main).forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
			render()
		}))
		$('#sort').addEventListener('change', (e) => { sort = e.target.value; settings.set('setSort', { sort, dir }); render() })
		$('#dir').addEventListener('click', () => {
			dir = dir === 'asc' ? 'desc' : 'asc'; settings.set('setSort', { sort, dir })
			$('#dir').textContent = t(dir === 'asc' ? 'browse.asc' : 'browse.desc'); render()
		})
		await render()
	}

	async function viewCard(g, lang, id) {
		if (!GAMES[g]) return viewBrowse()
		await loadCatalog(g, lang)
		const card = findCard(g, lang, id)
		if (!card) { view.innerHTML = `<p class="empty">${t('card.notFound')}</p>`; return }
		const s = G(g).sets[card.s]
		const variants = variantsOf(card)
		let variant = defaultVariant(g, card)
		const other = g === 'pokemon' && s.rg === 'ja' ? null : GAMES[g].langs.find((l) => l !== lang && l !== 'ja')
		view.innerHTML = `
			<p class="crumb"><a href="#/set/${g}/${encodeURIComponent(s.id)}">‹ ${esc(setName(s, lang))}</a></p>
			<div class="card-head">
				<div id="cardpic">${pic(g, card, lang, variant, { size: 'high', cls: 'card-img', shine: true })}</div>
				<div>
					<p class="muted small"><span class="flag">${langChip(lang)}</span> ${esc(GAMES[g].name)} · ${esc(setName(s, lang))}</p>
					<h1>${esc(card.n)}</h1>
					<p class="muted small" id="othername"></p>
					<dl class="facts">
						<dt>${t(g === 'yugioh' ? 'card.code' : 'card.number')}</dt><dd>${esc(GAMES[g].numberLabel(card, s))}</dd>
						${card.r ? `<dt>${t('card.rarity')}</dt><dd>${esc(t('rarity.' + card.r, {}, card.r))}</dd>` : ''}
						${s.d ? `<dt>${t('card.release')}</dt><dd>${esc(fmtDate(s.d))}</dd>` : ''}
						${card.il ? `<dt>${t('card.artist')}</dt><dd>${esc(card.il)}</dd>` : ''}
						${card.rm ? `<dt>${t('card.regulation')}</dt><dd>${esc(card.rm)}</dd>` : ''}
					</dl>
				</div>
			</div>
			${variants.length > 1 ? `<div class="seg wrap" role="group" aria-label="${t('card.variant')}">${variants.map((v) => `<button data-v="${esc(v)}">${esc(variantLabel(g, v))}</button>`).join('')}</div>` : ''}
			<div id="pricebox"></div>
			<h2>${t('card.history')}</h2>
			<div class="seg" role="group">${[['3m', 91], ['6m', 182], ['1y', 365], ['all', 99999]].map(([k, d]) => `<button data-r="${d}" aria-pressed="${d === 365}">${t('card.range.' + k)}</button>`).join('')}</div>
			<figure class="chartbox"><svg class="chart" id="chart" role="img" aria-label="${t('card.history')}"></svg><figcaption class="muted small" id="chart-note"></figcaption></figure>
			<div class="sticky-add"><button class="btn primary block" id="add">${t('card.add')}</button></div>`
		let range = 365, hist = {}
		const renderPrice = () => {
			$$('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === variant)))
			const p = priceOf(g, card.i, variant), tr = trendOf(g, card.i, variant), l = trendLabel(tr)
			const m = G(g).trendMeta?.metrics
			$('#pricebox').innerHTML = `
				<section class="value">
					<div><span class="muted small">${t('card.value')}</span><b class="bigprice">${p.value == null && p.floor != null ? `<small>${t('price.from')}</small> ${fmtEur(p.floor)}` : fmtEur(p.value)}</b>
						<span class="muted small">${t(p.source === 'cm' ? 'card.source.cm' : p.source === 'tcg' ? 'card.source.tcg' : p.floor != null ? 'card.source.floor' : 'card.source.none')}</span></div>
					<dl class="facts">
						${p.cm && !p.cm.all ? `<dt>Cardmarket</dt><dd>${t('card.cm.trend', { v: fmtEur(p.cm.trend) })}${p.cm.avg30 != null ? ' · ' + t('card.cm.avg', { a7: fmtEur(p.cm.avg7), a30: fmtEur(p.cm.avg30) }) : ''}${p.cm.low != null ? ' · ' + t('card.cm.low', { v: fmtEur(p.cm.low) }) : ''}</dd>` : ''}
						${p.cm?.all ? `<dt>Cardmarket</dt><dd>${t('card.cm.all', { v: fmtEur(p.cm.trend) })}</dd>` : ''}
						${p.usd != null ? `<dt>TCGplayer</dt><dd>${t('card.tcg.market', { usd: fmtUsd(p.usd), eur: fmtEur(p.usdAsEur) })} · ${t('card.tcg.date', { date: fmtDay(p.usdDay) })}</dd>` : ''}
					</dl>
				</section>
				<h2>${t('card.trend')}</h2>
				${tr ? `<section class="trend">
					<p class="trend-label ${l.cls}">${esc(l.text)}</p>
					<div class="bars">
						<div><span class="small">${t('card.trend.down')}</span><span class="bar"><i style="width:${Math.min(100, tr.down * 250)}%" class="down-bg"></i></span><b>${pct(tr.down)}</b><span class="muted small">${t('card.trend.avg', { p: pct(m?.down?.base_rate_test) })}</span></div>
						<div><span class="small">${t('card.trend.up')}</span><span class="bar"><i style="width:${Math.min(100, tr.up * 170)}%" class="up-bg"></i></span><b>${pct(tr.up)}</b><span class="muted small">${t('card.trend.avg', { p: pct(m?.up?.base_rate_test) })}</span></div>
					</div>
					${tr.reasons.length ? `<ul class="reasons">${tr.reasons.map((r) => `<li>${esc(t('reason.' + r))}</li>`).join('')}</ul>` : ''}
					<details><summary class="small">${t('card.trend.reliability')}</summary><p class="small muted">${t('card.trend.reliabilityText', { top: pct(m?.down?.top_decile_observed_rate), base: pct(m?.down?.base_rate_test) })}</p></details>
				</section>` : `<p class="muted">${t(G(g).trendMeta?.disabled ? 'card.trend.weak' : 'card.trend.none')}</p>`}`
		}
		const renderChart = () => {
			const h = hist[variant] ?? Object.values(hist)[0] ?? {}
			const useEur = (h.eur?.length ?? 0) >= 8
			const series = useEur ? h.eur : (h.usd ?? [])
			const last = series.length ? series[series.length - 1][0] : 0
			let vis = series.filter((x) => x[0] >= last - range)
			const before = series.filter((x) => x[0] < last - range).pop()
			if (before && range < 99999) vis = [[last - range, before[1]], ...vis]
			drawChart($('#chart'), vis, { empty: t('card.chart.empty'), fmt: (x) => (useEur ? fmtEur(x) : fmtUsd(x)).replace(/\s/g, '\u202f') })
			$('#chart-note').textContent = series.length ? `${t(useEur ? 'card.chart.eur' : 'card.chart.usd')} · ${t('card.chart.points', { n: vis.length })}` : t('card.chart.none')
		}
		$$('[data-v]').forEach((b) => b.addEventListener('click', () => {
			variant = b.dataset.v; renderPrice(); renderChart()
			$('#cardpic').innerHTML = pic(g, card, lang, variant, { size: 'high', cls: 'card-img', shine: true })
		}))
		$$('[data-r]').forEach((b) => b.addEventListener('click', () => { range = Number(b.dataset.r); $$('[data-r]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderChart() }))
		$('#add').addEventListener('click', () => addSheet(g, card, lang, variant))
		renderPrice()
		if (other) loadCatalog(g, other).then(() => {
			const n = findCard(g, other, card.i)?.n
			const el = $('#othername'); if (el && n && n !== card.n) el.textContent = t('card.otherName', { lang: langChip(other), name: n })
		}).catch(() => {})
		hist = await historyOf(g, card)
		renderChart()
		const ro = new ResizeObserver(() => renderChart()); ro.observe($('#chart'))
		state.cleanup = () => ro.disconnect()
	}

	async function addSheet(g, card, lang, variant, qty = 1) {
		const binders = await store.ensureDefault(t('binders.default'))
		const last = settings.get('lastBinder', binders[0].id)
		let v = variant
		openSheet(`
			<h2>${t('add.title', { name: esc(card.n) })}</h2>
			<label for="sh-b">${t('add.binder')}</label>
			<select id="sh-b">${binders.map((b) => `<option value="${esc(b.id)}" ${b.id === last ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="__new">${t('add.newBinder')}</option></select>
			<input id="sh-new" type="text" placeholder="${t('add.newName')}" hidden>
			${variantsOf(card).length > 1 ? `<label>${t('card.variant')}</label><div class="seg wrap" id="sh-v">${variantsOf(card).map((x) => `<button data-v="${esc(x)}" aria-pressed="${x === v}">${esc(variantLabel(g, x))}</button>`).join('')}</div>` : ''}
			<label for="sh-c">${t('add.condition')}</label>
			<select id="sh-c">${CONDITIONS.map((k) => `<option value="${k}">${k} · ${t('cond.' + k)}</option>`).join('')}</select>
			<label>${t('add.qty')}</label>
			<div class="stepper"><button id="sh-m" aria-label="${t('qty.less')}">−</button><span id="sh-q">${qty}</span><button id="sh-p" aria-label="${t('qty.more')}">+</button></div>
			<div class="actions"><button class="btn" id="sh-x">${t('add.cancel')}</button><button class="btn primary" id="sh-ok">${t('add.ok')}</button></div>`, (sh) => {
			$$('#sh-v [data-v]', sh).forEach((b) => b.addEventListener('click', () => { v = b.dataset.v; $$('#sh-v [data-v]', sh).forEach((x) => x.setAttribute('aria-pressed', String(x === b))) }))
			$('#sh-b').addEventListener('change', (e) => { $('#sh-new').hidden = e.target.value !== '__new'; if (!$('#sh-new').hidden) $('#sh-new').focus() })
			$('#sh-m').onclick = () => { qty = Math.max(1, qty - 1); $('#sh-q').textContent = qty }
			$('#sh-p').onclick = () => { qty++; $('#sh-q').textContent = qty }
			$('#sh-x').onclick = closeSheet
			$('#sh-ok').onclick = async () => {
				let bid = $('#sh-b').value
				if (bid === '__new') bid = (await store.create($('#sh-new').value.trim() || t('binders.new'))).id
				await store.addItem(bid, { game: g, id: card.i, lang, variant: v, condition: $('#sh-c').value, qty })
				settings.set('lastBinder', bid)
				closeSheet(); toast(t('add.done', { name: card.n }))
			}
		})
	}

	// ---------- binders ----------
	async function statsOf(items) {
		let value = 0, prev = 0, count = 0, priced = 0
		for (const it of items) {
			await loadGame(it.game)
			count += it.qty
			const p = priceOf(it.game, it.id, it.variant).value
			if (p == null) continue
			priced += it.qty
			value += p * it.qty
			const tr = trendOf(it.game, it.id, it.variant)
			prev += (tr ? p / Math.exp(tr.r4w) : p) * it.qty
		}
		return { value, change: value - prev, count, priced }
	}

	/** The binder's most valuable cards (unit price, one per entry), for the preview on the binders page. */
	function topItems(items, n = 4) {
		return items.map((it) => ({ it, p: priceOf(it.game, it.id, it.variant).value }))
			.sort((a, b) => (b.p ?? -1) - (a.p ?? -1) || b.it.addedAt - a.it.addedAt).slice(0, n)
	}

	async function viewBinders() {
		const binders = await store.ensureDefault(t('binders.default'))
		const stats = await Promise.all(binders.map((b) => statsOf(b.items)))
		const total = stats.reduce((a, s) => a + s.value, 0)
		const tops = binders.map((b) => topItems(b.items))
		const slots = (n) => '<span class="peek"><span class="slot wait"></span></span>'.repeat(n)
		view.innerHTML = `
			<h1>${t('binders.title')}</h1>
			<dl class="kpis"><div><dt>${t('binders.total')}</dt><dd>${fmtEur(total)}</dd></div><div><dt>${t('binders.cards')}</dt><dd>${stats.reduce((a, s) => a + s.count, 0)}</dd></div><div><dt>${t('binders.count')}</dt><dd>${binders.length}</dd></div></dl>
			<ul class="rows binders">${binders.map((b, i) => `<li><a class="bcard" href="#/binder/${encodeURIComponent(b.id)}">
				<span class="bhead">
					<span class="main"><b>${esc(b.name)}</b><span class="sub">${stats[i].count} · ${t('binders.cards').toLowerCase()}${stats[i].priced < stats[i].count ? ' · ' + t('binders.noPrice', { n: stats[i].count - stats[i].priced }) : ''}</span></span>
					<span class="price">${fmtEur(stats[i].value)}<small class="${stats[i].change >= 0 ? 'up' : 'down'}">${t('binders.change', { v: signedEur(stats[i].change) })}</small></span>
				</span>
				${tops[i].length ? `<span class="bpeek" data-peek="${i}" aria-hidden="true">${slots(4)}</span><span class="sr" data-peek-sr="${i}"></span>` : `<span class="bempty">${t('binders.emptyPeek')}</span>`}
			</a></li>`).join('')}</ul>
			<form id="nb" class="inline"><input id="nb-name" type="text" placeholder="${t('binders.newPlaceholder')}" aria-label="${t('binders.new')}"><button class="btn primary">${t('binders.create')}</button></form>`
		$('#nb').addEventListener('submit', async (e) => {
			e.preventDefault()
			const name = $('#nb-name').value.trim(); if (!name) return
			const b = await store.create(name); location.hash = `#/binder/${encodeURIComponent(b.id)}`
		})
		// The pictures need the card lists of their game and language: the page shows first, the previews follow
		const lists = new Set(tops.flat().map((r) => r.it.game + '|' + r.it.lang))
		await Promise.all([...lists].map((k) => { const [g, l] = k.split('|'); return loadCatalog(g, l).catch(() => {}) }))
		tops.forEach((top, i) => {
			const box = view.querySelector(`[data-peek="${i}"]`)
			if (!box) return
			const shown = top.map((r) => ({ ...r, card: findCard(r.it.game, r.it.lang, r.it.id) })).filter((r) => r.card)
			box.innerHTML = shown.map(({ it, card, p }) => `<span class="peek">${pic(it.game, card, it.lang, it.variant)}<small>${p != null ? fmtEur(p) : '—'}${it.qty > 1 ? ` ×${it.qty}` : ''}</small></span>`).join('')
				+ '<span class="peek"><span class="slot"></span></span>'.repeat(4 - shown.length)
			const sr = view.querySelector(`[data-peek-sr="${i}"]`)
			if (sr) sr.textContent = t('binders.topSr', { names: shown.map((r) => r.card.n).join(', ') })
		})
	}

	const BINDER_SORTS = ['value', 'valueAsc', 'name', 'added', 'risk']
	const VIEW_ICON = {
		list: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="4" height="5" rx="1"/><rect x="3" y="14.5" width="4" height="5" rx="1"/><path d="M10 7h11M10 17h11"/></svg>',
		cards: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7.5" height="10" rx="1.2"/><rect x="13.5" y="3" width="7.5" height="10" rx="1.2"/><rect x="3" y="15" width="7.5" height="6" rx="1.2"/><rect x="13.5" y="15" width="7.5" height="6" rx="1.2"/></svg>',
	}

	async function viewBinder(id) {
		const b = await store.binder(id)
		if (!b) { location.hash = '#/binders'; return }
		await ensureShowcase().catch(() => {})
		for (const k of new Set(b.items.map((i) => i.game + '|' + i.lang))) { const [g, l] = k.split('|'); await loadCatalog(g, l) }
		const st = await statsOf(b.items)
		let sort = settings.get('binderSort', 'value')
		if (!BINDER_SORTS.includes(sort)) sort = 'value'
		let mode = settings.get('binderView', 'list') === 'cards' ? 'cards' : 'list'
		const games = GAME_IDS.filter((g) => b.items.some((it) => it.game === g))
		let only = settings.get('binderGame.' + id, 'all')
		if (!games.includes(only)) only = 'all'
		const countOf = (items) => items.reduce((a, it) => a + it.qty, 0)

		const render = async () => {
			const items = only === 'all' ? b.items : b.items.filter((it) => it.game === only)
			const rows = items.map((it) => ({ it, card: findCard(it.game, it.lang, it.id), p: priceOf(it.game, it.id, it.variant).value, tr: trendOf(it.game, it.id, it.variant) })).filter((r) => r.card)
			// Value: the price of one card, highest or lowest first; cards without a price always last
			const byValue = (dir) => (a, c) => (a.p == null) - (c.p == null) || dir * ((a.p ?? 0) - (c.p ?? 0)) || dir * (a.p ?? 0) * (a.it.qty - c.it.qty) || a.card.n.localeCompare(c.card.n)
			const by = {
				value: byValue(-1), valueAsc: byValue(1),
				name: (a, c) => a.card.n.localeCompare(c.card.n), added: (a, c) => c.it.addedAt - a.it.addedAt,
				risk: (a, c) => (c.tr?.down ?? -1) - (a.tr?.down ?? -1),
			}
			rows.sort(by[sort])
			const fst = only === 'all' ? null : await statsOf(items)
			$('#bsum').textContent = fst ? t('binder.filtered', { game: GAMES[only].name, n: nf(fst.count), v: fmtEur(fst.value) }) : ''
			const list = $('#items')
			list.className = mode === 'cards' ? 'cardgrid binder-cards' : 'rows'
			if (!rows.length) { list.innerHTML = `<li class="empty">${t('binder.empty')}</li>`; return }
			list.innerHTML = mode === 'cards'
				? rows.map(({ it, card, p }) => {
					const s = G(it.game).sets[card.s]
					return `<li><a href="#/card/${it.game}/${it.lang}/${encodeURIComponent(card.i)}">
						<span class="gpic">${pic(it.game, card, it.lang, it.variant, { cls: 'gimg' })}${it.qty > 1 ? `<span class="qtybadge">×${it.qty}</span>` : ''}</span>
						<b>${esc(card.n)}</b><span class="sub"><span class="flag">${langChip(it.lang)}</span> ${esc(GAMES[it.game].numberLabel(card, s))}</span>
						<span class="price">${p != null ? fmtEur(p) : priceHtml(priceOf(it.game, card.i, it.variant))}</span></a></li>`
				}).join('')
				: rows.map(({ it, card }) => `${row(it.game, card, it.lang, { variant: it.variant, qty: it.qty, extra: `<span class="sub">${esc(GAMES[it.game].name)} · ${esc(it.condition)}</span>` })}
				<li class="qty"><span class="stepper small"><button data-dec="${esc(it.key)}" aria-label="${t('qty.less')}">−</button><span>${it.qty}</span><button data-inc="${esc(it.key)}" aria-label="${t('qty.more')}">+</button></span></li>`).join('')
			$$('[data-dec],[data-inc]').forEach((btn) => btn.addEventListener('click', async () => {
				const key = btn.dataset.dec ?? btn.dataset.inc
				const it = b.items.find((x) => x.key === key)
				it.qty += btn.dataset.inc ? 1 : -1
				if (it.qty <= 0) b.items = b.items.filter((x) => x !== it)
				await store.save(b); viewBinder(id)
			}))
		}
		const pill = (k, label, n, badge = '') => `<button data-only="${k}" aria-pressed="${k === only}">${badge}${esc(label)}<small>${nf(n)}</small></button>`
		view.innerHTML = `
			<p class="crumb"><a href="#/binders">‹ ${t('binder.back')}</a></p>
			<h1>${esc(b.name)}</h1>
			<dl class="kpis"><div><dt>${t('binder.value')}</dt><dd>${fmtEur(st.value)}</dd></div><div><dt>${t('binder.4w')}</dt><dd class="${st.change >= 0 ? 'up' : 'down'}">${signedEur(st.change)}</dd></div><div><dt>${t('binders.cards')}</dt><dd>${st.count}</dd></div></dl>
			${games.length > 1 ? `<div class="pills bgames" role="group" aria-label="${t('binder.games')}">${pill('all', t('browse.all'), st.count)}${games.map((g) => pill(g, GAMES[g].name, countOf(b.items.filter((it) => it.game === g)), gameBadge(g))).join('')}</div>` : ''}
			<div class="btools">
				<label class="small inline-label">${t('binder.sort')} <select id="sort">${BINDER_SORTS.map((k) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${t('binder.sort.' + k)}</option>`).join('')}</select></label>
				<span class="seg viewseg" role="group" aria-label="${t('binder.view')}">${['list', 'cards'].map((k) => `<button data-view="${k}" aria-pressed="${k === mode}" aria-label="${t('binder.view.' + k)}" title="${t('binder.view.' + k)}">${VIEW_ICON[k]}</button>`).join('')}</span>
			</div>
			<p class="muted small" id="bsum"></p>
			<ul class="rows" id="items"></ul>
			<details class="manage"><summary>${t('binder.manage')}</summary>
				<div class="inline"><input id="rn" type="text" value="${esc(b.name)}" aria-label="${t('binder.rename')}"><button class="btn" id="rn-ok">${t('binder.rename')}</button></div>
				<button class="btn danger" id="del">${t('binder.delete')}</button>
			</details>`
		$('#sort').addEventListener('change', (e) => { sort = e.target.value; settings.set('binderSort', sort); render() })
		$$('[data-view]').forEach((btn) => btn.addEventListener('click', () => {
			mode = btn.dataset.view; settings.set('binderView', mode)
			$$('[data-view]').forEach((x) => x.setAttribute('aria-pressed', String(x === btn))); render()
		}))
		$$('[data-only]').forEach((btn) => btn.addEventListener('click', () => {
			only = btn.dataset.only; settings.set('binderGame.' + id, only)
			$$('[data-only]').forEach((x) => x.setAttribute('aria-pressed', String(x === btn))); render()
		}))
		$('#rn-ok').onclick = async () => { b.name = $('#rn').value.trim() || b.name; await store.save(b); toast(t('binder.renamed')); viewBinder(id) }
		$('#del').onclick = async () => {
			const btn = $('#del')
			if (btn.dataset.confirm) { await store.remove(b.id); toast(t('binder.deleted')); location.hash = '#/binders'; return }
			btn.dataset.confirm = '1'; btn.textContent = t('binder.deleteConfirm', { n: b.items.length })
		}
		render()
	}

	// ---------- scanner ----------
	// The game and the language are found on the card itself. One recognition index per game is built
	// when a card of that game shows up; the last two stay in memory (a phone has little of it).
	async function scanIndex(g, { ja = false } = {}) {
		const lang = cardLang(g)
		const key = g + '|' + lang + (ja ? '|ja' : '')
		if (state.indexes[key]) { state.indexOrder = [key, ...state.indexOrder.filter((k) => k !== key)]; return state.indexes[key] }
		await loadGame(g)
		const cats = { [lang]: await loadCatalog(g, lang) }
		if (ja && lang !== 'ja') cats.ja = await loadCatalog(g, 'ja')
		state.indexes[key] = GAMES[g].index(G(g).sets, cats)
		state.indexOrder = [key, ...state.indexOrder.filter((k) => k !== key)]
		for (const k of state.indexOrder.slice(2)) delete state.indexes[k]
		state.indexOrder = state.indexOrder.slice(0, 2)
		return state.indexes[key]
	}
	/** Set codes of Pokémon and Magic, to tell their cards apart (both print a code and a number bottom left). */
	async function scanCodeSets() {
		if (state.codeSets) return state.codeSets
		const out = { pokemon: new Set(), mtg: new Set() }
		const [pk, mtg] = await Promise.all([loadSets('pokemon').catch(() => []), loadSets('mtg').catch(() => [])])
		for (const x of pk) for (const c of [x.ab, x.abfr]) if (c) out.pokemon.add(c.toUpperCase().replace(/[^A-Z0-9]/g, ''))
		for (const x of mtg) out.mtg.add(x.id.toUpperCase())
		state.codeSets = out
		return out
	}

	const ICON = {
		torch: '<svg viewBox="0 0 24 24"><path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z"/></svg>',
		lens: '<svg viewBox="0 0 24 24"><path d="M3 8h3.5L8 5.5h8L17.5 8H21v11H3z"/><path d="M8.8 13.2a3.3 3.3 0 0 1 6-1.6"/><path d="M15.2 13.8a3.3 3.3 0 0 1-6 1.6"/><path d="M14.9 9.6v2h-2M9.1 17.4v-2h2"/></svg>',
		photo: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5.5-5.5L6 20"/></svg>',
		search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
	}

	// Auto mode (cards straight to the basket) is hidden for now: every card is checked first
	const SHOW_AUTO_MODE = false

	async function viewScan() {
		const mode = settings.get('scanMode', 'check')
		const pick = ['auto', ...GAME_IDS].includes(settings.get('scanPick', 'auto')) ? settings.get('scanPick', 'auto') : 'auto'
		// The camera must not wait for the network: the game buttons get their artwork when it arrives
		if (!state.showcase) ensureShowcase().then(() => $$('.gamepick [data-sg]').forEach((b) => { if (GAME_IDS.includes(b.dataset.sg)) b.innerHTML = gameBadge(b.dataset.sg) })).catch(() => {})
		// Everything on one screen: mode, picture with its buttons and the game choice, then the basket bar
		view.innerHTML = `
			<div class="scanpage">
				${SHOW_AUTO_MODE ? `<div class="scanbar">
					<div class="seg" role="group" aria-label="${t('scan.mode')}">
						<button data-mode="auto" aria-pressed="${mode === 'auto'}">${t('scan.mode.auto')}</button>
						<button data-mode="check" aria-pressed="${mode === 'check'}">${t('scan.mode.check')}</button>
					</div>
				</div>` : ''}
				<div class="cam" id="cam">
					<video playsinline muted autoplay></video>
					<div class="guide" id="guide" aria-hidden="true"></div>
					<span class="status" id="st">${t('scan.status.start')}</span>
					<span class="focus-dot" id="fdot" hidden></span>
					<span class="diag" id="diag" hidden></span>
					<div class="camtools">
						<button class="iconbtn" id="find" aria-label="${t('scan.search')}" title="${t('scan.search')}">${ICON.search}</button>
						<button class="iconbtn" id="torch" hidden aria-pressed="false" aria-label="${t('scan.torch')}" title="${t('scan.torch')}">${ICON.torch}</button>
						<button class="iconbtn" id="lens" hidden aria-label="${t('scan.lens')}" title="${t('scan.lens')}">${ICON.lens}</button>
						<label class="iconbtn" for="photo" aria-label="${t('scan.photo')}" title="${t('scan.photo')}">${ICON.photo}</label><input id="photo" type="file" accept="image/*" hidden>
					</div>
					<div class="gamepick" role="group" aria-label="${t('scan.game')}">
						<button data-sg="auto" aria-pressed="${pick === 'auto'}">${t('scan.gameAuto')}</button>
						${GAME_IDS.map((g) => `<button data-sg="${g}" aria-pressed="${pick === g}" aria-label="${esc(GAMES[g].name)}" title="${esc(GAMES[g].name)}">${gameBadge(g)}</button>`).join('')}
					</div>
				</div>
				<div id="camerr" class="camerr" hidden></div>
				<div id="cartbar" class="cartbar"></div>
			</div>
			<section id="proposal" class="proposal" hidden aria-live="polite"></section>`
		const st = $('#st')
		let focusTipShown = false
		const status = (key, game) => {
			st.textContent = t('scan.status.' + key, { game: game ? GAMES[game].name : '' }); st.dataset.k = key
			if (key === 'blur' && !focusTipShown) { focusTipShown = true; toast(t('scan.focusHint')) }
		}
		$$('[data-mode]').forEach((b) => b.addEventListener('click', () => {
			settings.set('scanMode', b.dataset.mode)
			$$('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
			toast(t(b.dataset.mode === 'auto' ? 'scan.mode.autoHelp' : 'scan.mode.checkHelp'))
		}))
		// Game picked by hand: only that game is read (faster); Auto finds it on the card
		$$('[data-sg]').forEach((b) => b.addEventListener('click', async () => {
			const g = b.dataset.sg
			settings.set('scanPick', g)
			$$('[data-sg]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
			if (g !== 'auto') {
				state.scanGame = g; settings.set('scanGame', g)
				const scanning = scanner.running && !scanner.paused
				if (scanning) scanner.pause()
				status('catalog', g)
				try { await scanIndex(g) } catch { /* retried at the next read */ }
				if (scanning) { scanner.resume({ unlock: true }); status('looking') }
			}
		}))
		renderCartBar()

		const scanner = new Scanner({
			video: $('#cam video'), container: $('#cam'), guide: $('#guide'),
			onStatus: status,
			getContext: () => {
				const p = settings.get('scanPick', 'auto')
				return {
					only: GAME_IDS.includes(p) ? p : null,
					sticky: GAME_IDS.includes(p) ? p : state.scanGame, lang: cardLang, codeSets: state.codeSets, onStatus: status,
					getIndex: (g, o) => scanIndex(g, o),
				}
			},
			onResult: (r) => handleResult(r, { scanner }),
			// Reading times, when asked for in Profile: to see where a phone is slow
			onTiming: ({ ms, reads, game, found }) => {
				const d = $('#diag'); if (!d || !settings.get('scanDiag', false)) return
				d.hidden = false
				d.textContent = t('scan.diag', { ms: (ms / 1000).toLocaleString(ui() === 'en' ? 'en-GB' : 'fr-FR', { maximumFractionDigits: 2 }) + ' s', n: reads, game: found && game ? GAMES[game].name : t('scan.diag.none'), engine: usesNativeReader() ? t('scan.engine.native') : 'Tesseract' })
			},
		})
		state.scanner = scanner
		$('#find').addEventListener('click', () => scanSearch(scanner))
		state.cleanup = () => { scanner.stop(); state.scanner = null }
		const here = () => location.hash.startsWith('#/scan') && state.scanner === scanner

		// The picture first: the catalog and the reader load while the user frames the card
		const camOk = await startCamera(scanner, status)
		if (!here()) return

		// Each time the scanner opens: is a newer nightly build online? If so, reload catalogs and prices
		const updated = await checkUpdate()
		if (updated) { forgetLoaded(); lastCheck = Date.now(); toast(t('scan.updated', { date: fmtDate(updated) })) }
		if (!here()) return
		try {
			const first = GAME_IDS.includes(pick) ? pick : state.scanGame
			if (camOk) status('catalog', first)
			await Promise.all([scanIndex(first), scanCodeSets()])
			if (camOk) status('ocr')
			await getOcr()
		} catch (e) {
			if (here()) { st.textContent = t('error.load', { msg: e.message }); console.warn(e) }
			return
		}
		if (!here()) return
		if (camOk) { status('looking'); scanner.run() }

		// Tap on the picture to focus there
		$('#cam video').addEventListener('click', async (e) => {
			const r = $('#cam').getBoundingClientRect()
			const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
			const dot = $('#fdot'); dot.style.left = x * 100 + '%'; dot.style.top = y * 100 + '%'; dot.hidden = false
			setTimeout(() => { dot.hidden = true }, 900)
			await scanner.focusAt(x, y)
		})

		$('#photo').addEventListener('change', async (e) => {
			const f = e.target.files?.[0]; e.target.value = ''
			if (!f) return
			scanner.stop()
			status('reading')
			try {
				const card = await photoToCard(f)
				const r = await readAny(card, scanner.getContext())
				await handleResult({ ...r, picture: card, fromPhoto: true }, { scanner })
			} finally {
				if (here() && await startCamera(scanner, status)) { status('looking'); scanner.run() }
			}
		})
		// Open the gallery picker without keeping the camera busy (saves memory on Android)
		$('label[for=photo]').addEventListener('click', () => scanner.stopStream())
	}

	/** Search by hand from the scanner, when a card will not scan fast enough: tap a result, it goes to the basket. */
	function scanSearch(scanner) {
		const wasPaused = scanner.paused
		scanner.pause()
		let g = GAME_IDS.includes(settings.get('scanPick', 'auto')) ? settings.get('scanPick') : state.scanGame
		let tm = null, found = []
		const close = () => closeSheet()
		openSheet(`<h2>${t('scan.search')}</h2>
			<div class="pills" role="group" aria-label="${t('scan.game')}">${GAME_IDS.map((x) => `<button data-ssg="${x}" aria-pressed="${x === g}">${esc(GAMES[x].name)}</button>`).join('')}</div>
			<label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg><input id="sq" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(t('scan.searchPh'))}" aria-label="${esc(t('scan.search'))}"></label>
			<p class="muted small" id="sinfo">${t('scan.searchHint')}</p>
			<ul class="rows" id="sres"></ul>
			<div class="actions"><button class="btn" id="sx">${t('scan.searchClose')}</button></div>`, (sh) => {
			sh.onclick = (e) => { if (e.target === sh) close() }
			const q = $('#sq'), list = $('#sres'), info = $('#sinfo')
			const run = async () => {
				const text = q.value.trim()
				if (!text) { list.innerHTML = ''; info.textContent = t('scan.searchHint'); return }
				const lang = cardLang(g)
				if (!G(g)?.catalogs?.[lang]) info.textContent = t('scan.searchLoading', { game: GAMES[g].name })
				try { await loadCatalog(g, lang) } catch (e) { info.textContent = t('error.load', { msg: e.message }); return }
				if (q.value.trim() !== text || !$('#sres')) return
				found = searchCards(g, lang, text, 30)
				info.textContent = found.length ? t('scan.searchHint') : t('search.none')
				list.innerHTML = found.map((c, i) => {
					const s = G(g).sets[c.s], v = defaultVariant(g, c)
					return `<li><button class="row pick" data-pick="${i}">${pic(g, c, lang, v)}
						<span class="main"><b>${esc(c.n)}</b><span class="sub">${esc(setName(s, lang))} · ${esc(GAMES[g].numberLabel(c, s))}</span></span>
						<span class="price">${priceHtml(priceOf(g, c.i, v))}</span></button></li>`
				}).join('')
				$$('[data-pick]', list).forEach((b) => b.addEventListener('click', () => {
					const c = found[Number(b.dataset.pick)]
					state.scanGame = g; settings.set('scanGame', g)
					toCart(g, { card: c }, cardLang(g))
					close()
				}))
			}
			q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(run, 180) })
			$$('[data-ssg]', sh).forEach((b) => b.addEventListener('click', () => {
				g = b.dataset.ssg
				$$('[data-ssg]', sh).forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
				run(); q.focus()
			}))
			$('#sx').onclick = close
			setTimeout(() => q.focus(), 50)
		}, { onClose: () => { clearTimeout(tm); if (!wasPaused) scanner.resume() } })
	}

	/**
	 * Starts the camera; on failure says why and how to fix it. Returns true when the picture is live.
	 * The first time (no lens saved), the back lenses are compared and the best one for close-ups is kept.
	 */
	async function startCamera(scanner, status) {
		const box = $('#camerr'), st = $('#st')
		if (!box) return false
		box.hidden = true
		try {
			try { await scanner.start(settings.get('camera', null) || undefined) }
			catch (e) {
				if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') throw e
				// A saved camera may have disappeared, or the phone refuses the size asked: plainer request
				settings.set('camera', null)
				await scanner.start(undefined, { plain: true })
			}
			// Once per phone (also after this update, even if a lens was picked by hand before); a later
			// choice with the lens button is kept
			if (!settings.get('cameraPicked', false)) {
				settings.set('cameraPicked', true)
				status?.('lens')
				const ranked = await scanner.rankCameras().catch(() => [])
				if (ranked.length > 1) { settings.set('camera', ranked[0].deviceId); toast(t('scan.lensPicked')) }
				if (!scanner.stream) await scanner.start(settings.get('camera', null) || undefined)
			}
			await setupCameraTools(scanner)
			return true
		} catch (e) {
			console.warn('camera', e?.name, e?.message)
			if (!box.isConnected) return false
			const key = e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied'
				: e?.name === 'NotReadableError' || e?.name === 'AbortError' ? 'busy'
				: e?.name === 'NotFoundError' || e?.message === 'no camera' ? 'none' : 'other'
			st.textContent = t('scan.cam.' + key + '.short')
			box.hidden = false
			box.innerHTML = `<p>${esc(t('scan.cam.' + key, { err: [e?.name, e?.message].filter(Boolean).join(' : ') }))}</p>
				<button class="btn" id="camretry">${t('scan.cam.retry')}</button>`
			$('#camretry').onclick = async () => { if (await startCamera(scanner, status)) { $('#st').textContent = t('scan.status.looking'); scanner.run() } }
			return false
		}
	}

	async function setupCameraTools(scanner) {
		const cams = await scanner.cameras()
		const lens = $('#lens')
		if (!lens) return
		lens.hidden = cams.length < 2
		lens.onclick = async () => {
			const cur = scanner.track?.getSettings?.().deviceId
			const i = cams.findIndex((c) => c.deviceId === cur)
			const next = cams[(i + 1) % cams.length]
			settings.set('camera', next.deviceId)
			await scanner.start(next.deviceId)
			setupTorch(scanner)
			toast(t('scan.lensN', { i: ((i + 1) % cams.length) + 1, n: cams.length }))
		}
		setupTorch(scanner)
	}
	function setupTorch(scanner) {
		const caps = scanner.caps()
		const tb = $('#torch')
		if (!tb) return
		tb.hidden = !caps.torch
		tb.setAttribute('aria-pressed', 'false')
		tb.onclick = async () => { const on = tb.getAttribute('aria-pressed') !== 'true'; await scanner.setTorch(on); tb.setAttribute('aria-pressed', String(on)) }
	}

	/** Decides what to do with a recognized card: straight to the basket (auto mode, certain) or ask first. */
	async function handleResult(r, { scanner }) {
		const top = r.results[0]
		if (r.game && top) { state.scanGame = r.game; settings.set('scanGame', r.game) }
		const auto = SHOW_AUTO_MODE && settings.get('scanMode', 'check') === 'auto'
		if (auto && r.strong && !r.fromPhoto) { toCart(r.game, top, await detectLang(r, top)); return }
		scanner.pause()
		await propose(r)
		scanner.resume()
	}

	/**
	 * Language of a recognized card: printed on it (set code line), else the name read on it compared
	 * with the names in each language, else the one used last for that game.
	 */
	async function detectLang(r, m) {
		const g = r.game, s = G(g).sets[m.card.s], langs = GAMES[g].setLangs(s)
		if (g === 'pokemon' && m.lang === 'ja') return 'ja'
		if (r.parsed?.lang && langs.includes(r.parsed.lang)) return r.parsed.lang
		const name = r.texts?.name
		if (name && langs.length > 1) {
			const scores = []
			for (const l of langs) {
				try { await loadCatalog(g, l) } catch { continue }
				const c = findCard(g, l, m.card.i)
				if (c) scores.push([l, nameScore(c.n, name)])
			}
			scores.sort((a, b) => b[1] - a[1])
			if (scores[0] && scores[0][1] >= 0.6 && scores[0][1] - (scores[1]?.[1] ?? 0) >= 0.15) return scores[0][0]
		}
		return langs.includes(m.lang) ? m.lang : langs.includes(cardLang(g)) ? cardLang(g) : langs[0]
	}

	function toCart(g, m, lang, variant = defaultVariant(g, m.card)) {
		cart.add({ game: g, id: m.card.i, lang, variant, binderId: settings.get('lastBinder', null) })
		ads.recordScan()
		navigator.vibrate?.(40)
		toast(t('cart.added', { name: findCard(g, lang, m.card.i)?.n ?? m.card.n }))
	}

	function propose(r) {
		return new Promise((resolve) => {
			const box = $('#proposal')
			if (!box) return resolve()
			const g = r.game
			let i = 0, lang = null, variant = null, seq = 0, closed = false
			const read = [r.texts?.code, r.texts?.name].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim()
			const shot = (() => { try { const c = document.createElement('canvas'); c.width = 126; c.height = 176; c.getContext('2d').drawImage(r.picture, 0, 0, 126, 176); return c.toDataURL('image/jpeg', 0.7) } catch { return '' } })()
			$('#cartbar')?.setAttribute('data-under', '1')
			const q = (sel) => box.querySelector(sel)
			const render = async () => {
				const my = ++seq
				const m = r.results[i]
				box.hidden = false
				if (!m) {
					box.innerHTML = `<h2>${t('scan.notFound')}</h2><p class="ocr-raw">${esc(t('scan.read', { text: read || '—' }))}</p>
						<div class="actions"><a class="btn" href="#/g/${state.scanGame}" id="pr-search">${t('scan.searchInstead')}</a><button class="btn primary" id="pr-skip">${t('scan.skip')}</button></div>`
					q('#pr-skip').onclick = done
					q('#pr-search').onclick = () => { state.query = r.texts?.name?.trim() ?? ''; done({ viaLink: true }) }
					return
				}
				const s = G(g).sets[m.card.s]
				lang ??= await detectLang(r, m)
				const langs = GAMES[g].setLangs(s)
				// Name and set name in the language shown (the catalog of that language may need loading)
				try { await loadCatalog(g, lang) } catch { /* shown with the names read */ }
				if (closed || my !== seq) return    // closed, or another choice made meanwhile
				const c = findCard(g, lang, m.card.i) ?? m.card
				const variants = variantsOf(c)
				if (!variants.includes(variant)) variant = defaultVariant(g, c)
				const v = variant
				box.innerHTML = `
					<h2>${t('scan.found')}</h2>
					<div class="match">
						${shot ? `<img class="thumb" src="${shot}" alt="${esc(t('scan.yourCard'))}">` : ''}
						${pic(g, c, lang, v, { cls: 'thumb', shine: true })}
						<div><b>${esc(c.n)}</b><span class="sub">${esc(GAMES[g].name)} · ${esc(setName(s, lang))} · ${esc(GAMES[g].numberLabel(c, s))}</span>
							<span class="price">${priceHtml(priceOf(g, c.i, v))}</span></div>
					</div>
					${langs.length > 1 ? `<div class="langpick"><span class="small muted">${t('scan.cardLangIs')}</span><div class="seg" role="group" aria-label="${t('scan.cardLangIs')}">${langs.map((l) => `<button data-lang="${l}" aria-pressed="${l === lang}">${esc(t('lang.name.' + l))}</button>`).join('')}</div></div>` : ''}
					${variants.length > 1 ? `<div class="langpick"><span class="small muted">${t('card.variant')}</span><div class="seg" role="group" aria-label="${t('card.variant')}">${variants.map((x) => `<button data-var="${esc(x)}" aria-pressed="${x === v}">${esc(variantLabel(g, x))}</button>`).join('')}</div></div>` : ''}
					${r.results.length > 1 ? `<p class="small muted">${t('scan.other')}</p><div class="seg wrap">${r.results.map((x, j) => j === i ? '' : `<button data-alt="${j}">${esc(x.card.n)} · ${esc(GAMES[g].numberLabel(x.card, G(g).sets[x.card.s]))}</button>`).join('')}</div>` : ''}
					<p class="ocr-raw">${esc(t('scan.read', { text: read || '—' }))}</p>
					<div class="actions"><button class="btn" id="pr-skip">${t('scan.skip')}</button><button class="btn primary" id="pr-ok">${t('scan.toCart')}</button></div>`
				$$('[data-alt]', box).forEach((b) => b.addEventListener('click', () => { i = Number(b.dataset.alt); lang = null; variant = null; render() }))
				// Holo, reverse or normal: hard to see on a photo, so asked here
				$$('[data-var]', box).forEach((b) => b.addEventListener('click', () => { variant = b.dataset.var; render() }))
				// Wrong language: fix it here, and remember it for the next cards of this game
				$$('[data-lang]', box).forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; setCardLang(lang, g); render() }))
				q('#pr-ok').onclick = () => { toCart(g, r.results[i], lang, variant); done() }
				q('#pr-skip').onclick = done
				q('#pr-ok').focus({ preventScroll: true })
			}
			const finish = () => { if (closed) return; closed = true; box.hidden = true; box.innerHTML = ''; $('#cartbar')?.removeAttribute('data-under'); resolve() }
			const onBack = () => finish()          // Back = Skip
			pushOverlay(onBack)
			const done = ({ viaLink = false } = {}) => { dropOverlay(onBack, { viaLink }); finish() }
			render()
		})
	}

	async function cartValue(items) {
		let v = 0
		for (const it of items) {
			try { await loadGame(it.game) } catch { continue }
			v += (priceOf(it.game, it.id, it.variant).value ?? 0) * (it.qty ?? 1)
		}
		return v
	}
	/** Under the camera: the last card added (with Undo), the basket count and value, the way to the basket. */
	async function renderCartBar() {
		const bar = $('#cartbar'); if (!bar) return
		const items = cart.list()
		if (!items.length) { bar.innerHTML = `<span class="muted small">${t('cart.barEmpty')}</span>`; return }
		const last = items[0]
		const v = await cartValue(items)
		let c = null
		try { await loadCatalog(last.game, last.lang); c = findCard(last.game, last.lang, last.id) } catch { /* no picture */ }
		if (!$('#cartbar')) return
		bar.innerHTML = `${c ? pic(last.game, c, last.lang, last.variant) : ''}
			<span class="cb-text"><b>${esc(cart.count() === 1 ? t('cart.barCount1') : t('cart.barCount', { n: nf(cart.count()) }))}</b><span class="small muted">${fmtEur(v)}</span></span>
			<button class="btn small" id="undo">${t('cart.undo')}</button>
			<a class="btn primary small" href="#/cart">${t('cart.open')}</a>`
		$('#undo').onclick = () => { cart.remove(last.uid); toast(t('cart.undone', { name: c?.n ?? '' })) }
	}

	// ---------- basket ----------
	/** Language of a basket line: a small picker when the set exists in several languages. */
	function langCtl(it, s) {
		const langs = s ? GAMES[it.game].setLangs(s) : [it.lang]
		if (langs.length < 2) return `<span class="flag">${langChip(it.lang)}</span>`
		return `<select class="chipsel" data-lang="${esc(it.uid)}" aria-label="${t('scan.cardLangIs')}">${langs.map((l) => `<option value="${l}" ${l === it.lang ? 'selected' : ''}>${langChip(l)}</option>`).join('')}</select>`
	}
	/** Version of a basket line (normal, holo, reverse…): a small picker when the card has several. */
	function varCtl(it, c) {
		const vs = variantsOf(c)
		if (vs.length < 2) return ''
		return `<select class="chipsel" data-var="${esc(it.uid)}" aria-label="${t('card.variant')}">${vs.map((v) => `<option value="${esc(v)}" ${v === it.variant ? 'selected' : ''}>${esc(variantLabel(it.game, v))}</option>`).join('')}</select>`
	}
	async function viewCart() {
		const binders = await store.ensureDefault(t('binders.default'))
		const ids = new Set(binders.map((b) => b.id))
		// No binder yet (first scan) or one deleted since: the last binder used, else the first one
		const last = settings.get('lastBinder', null)
		const fallback = ids.has(last) ? last : binders[0].id
		for (const it of cart.list()) if (!it.binderId || !ids.has(it.binderId)) cart.update(it.uid, { binderId: fallback })
		const items = cart.list()
		if (!items.length) {
			view.innerHTML = `<h1>${t('cart.title')}</h1><p class="empty">${t('cart.empty')}</p><a class="btn primary block" href="#/scan">${t('tab.scan')}</a>`
			return
		}
		view.innerHTML = `<h1>${t('cart.title')}</h1><p class="loading-line">${t('loading')}</p>`
		for (const k of new Set(items.map((i) => i.game + '|' + i.lang))) { const [g, l] = k.split('|'); try { await loadCatalog(g, l) } catch { /* shown without details */ } }
		const options = (sel) => `<option value="" ${sel ? '' : 'selected'}>${t('cart.pick')}</option>${binders.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="__new">+ ${t('cart.newBinder')}…</option>`
		const total = await cartValue(items)
		const missing = items.filter((i) => !i.binderId).length
		view.innerHTML = `
			<h1>${t('cart.title')}</h1>
			<p class="muted">${t('cart.bar', { n: cart.count(), v: fmtEur(total) })}</p>
			<div class="inline"><label class="small" for="allb">${t('cart.allInto')}</label><select id="allb">${options(null)}</select></div>
			<ul class="cartlist">${items.map((it) => {
				const c = findCard(it.game, it.lang, it.id)
				const s = c ? G(it.game).sets[c.s] : null
				const p = c ? priceOf(it.game, it.id, it.variant) : { value: null }
				return `<li class="cartline">
					${c ? `<a href="#/card/${it.game}/${it.lang}/${encodeURIComponent(it.id)}">${pic(it.game, c, it.lang, it.variant)}</a>` : '<span class="thumb"></span>'}
					<div class="main">
						<b>${esc(c?.n ?? it.id)}</b>
						<span class="sub">${langCtl(it, s)} ${c ? varCtl(it, c) : ''} ${esc(GAMES[it.game].name)}${s ? ' · ' + esc(setName(s, it.lang)) + ' · ' + esc(GAMES[it.game].numberLabel(c, s)) : ''}</span>
						<span class="price">${priceHtml(p, it.qty ?? 1)}</span>
						<label class="small inline-label">${t('cart.into')} <select data-b="${esc(it.uid)}">${options(it.binderId)}</select></label>
					</div>
					<button class="btn small" data-rm="${esc(it.uid)}">${t('cart.remove')}</button>
				</li>`
			}).join('')}</ul>
			<div class="sticky-add">
				${missing ? `<p class="small down">${t('cart.missing', { n: missing })}</p>` : ''}
				<button class="btn primary block" id="validate" ${missing ? 'disabled' : ''}>${t('cart.validate', { n: cart.count() })}</button>
			</div>
			<div class="actions"><a class="btn" href="#/scan">${t('cart.continue')}</a><button class="btn danger" id="clear">${t('cart.clear')}</button></div>`
		const pick = async (value) => (value === '__new' ? (await newBinderSheet())?.id ?? null : value || null)
		// The language can still be fixed here (scanned in auto mode, language not printed on the card)
		$$('select[data-var]').forEach((sel) => sel.addEventListener('change', () => { cart.update(sel.dataset.var, { variant: sel.value }); viewCart() }))
		$$('[data-lang]').forEach((sel) => sel.addEventListener('change', async () => {
			const it = cart.list().find((x) => x.uid === sel.dataset.lang)
			cart.update(sel.dataset.lang, { lang: sel.value })
			if (it) setCardLang(sel.value, it.game)
			viewCart()
		}))
		$('#allb').addEventListener('change', async (e) => {
			const id = await pick(e.target.value)
			if (id) { cart.setAllBinders(id); settings.set('lastBinder', id) }
			viewCart()
		})
		$$('[data-b]').forEach((sel) => sel.addEventListener('change', async () => {
			const id = await pick(sel.value)
			cart.update(sel.dataset.b, { binderId: id })
			if (id) settings.set('lastBinder', id)
			viewCart()
		}))
		$$('[data-rm]').forEach((b) => b.addEventListener('click', () => { cart.remove(b.dataset.rm); viewCart() }))
		$('#validate').addEventListener('click', async () => {
			$('#validate').disabled = true
			const n = await cart.commit()
			// Filing the basket closes a scanning session: the one moment an ad may show
			await ads.atNaturalBreak()
			toast(t('cart.done', { n }))
			location.hash = '#/binders'
		})
		$('#clear').addEventListener('click', () => {
			const btn = $('#clear')
			if (!btn.dataset.confirm) { btn.dataset.confirm = '1'; btn.textContent = t('cart.clearConfirm'); return }
			cart.clear(); toast(t('cart.cleared')); viewCart()
		})
	}

	// ---------- profile (account, collection value, then the settings) ----------
	async function viewProfile() {
		await ensureShowcase()
		const binders = await store.binders()
		const items = binders.flatMap((b) => b.items)
		for (const g of new Set(items.map((i) => i.game))) await loadGame(g).catch(() => {})
		const st = await statsOf(items)
		const perGame = GAME_IDS.map((g) => ({ g, items: items.filter((i) => i.game === g) })).filter((x) => x.items.length)
		const perGameStats = await Promise.all(perGame.map(async (x) => ({ ...x, st: await statsOf(x.items) })))
		const name = profile.name()
		const lines = GAME_IDS.filter((g) => G(g)).map((g) => t('settings.data.game', { game: GAMES[g].name, usd: fmtDay(G(g).usdUpdated), eur: fmtDate(G(g).eurUpdated) }))
		const models = GAME_IDS.filter((g) => G(g)?.trendMeta?.metrics).map((g) => { const m = G(g).trendMeta.metrics.down; return t('settings.model', { game: GAMES[g].name, auc: m.auc_test, top: pct(m.top_decile_observed_rate), base: pct(m.base_rate_test) }) })
		view.innerHTML = `<div class="settings">
			<section class="profilehead">
				<span class="avatar" aria-hidden="true">${esc((name || '?').slice(0, 1).toUpperCase())}</span>
				<div><h1>${esc(name || t('profile.noName'))}</h1><p class="muted small">${t('profile.local')}</p></div>
			</section>
			<form id="pf" class="inline"><input id="pf-name" type="text" maxlength="40" value="${esc(name)}" placeholder="${esc(t('profile.namePh'))}" aria-label="${esc(t('profile.name'))}"><button class="btn">${t('profile.save')}</button></form>
			<dl class="kpis">
				<div><dt>${t('profile.total')}</dt><dd>${fmtEur(st.value)}</dd></div>
				<div><dt>${t('profile.cards')}</dt><dd>${nf(st.count)}</dd></div>
				<div><dt>${t('profile.binders')}</dt><dd>${nf(binders.length)}</dd></div>
			</dl>
			${perGameStats.length ? `<h2>${t('profile.byGame')}</h2><ul class="rows">${perGameStats.map(({ g, st: s }) => `<li><a class="row plain" href="#/binders">
				${gameBadge(g)}
				<span class="main"><b>${esc(GAMES[g].name)}</b><span class="sub">${t('profile.count', { n: nf(s.count) })}</span></span>
				<span class="price">${fmtEur(s.value)}<small class="${s.change >= 0 ? 'up' : 'down'}">${t('binders.change', { v: signedEur(s.change) })}</small></span></a></li>`).join('')}</ul>` : ''}
			<h2 class="section-title">${t('profile.settings')}</h2>
			<section><h3>${t('settings.uiLang')}</h3><div class="seg">${UI_LANGS.map((l) => `<button data-ui="${l}" aria-pressed="${l === uiLang()}">${l === 'fr' ? 'Français' : 'English'}</button>`).join('')}</div></section>
			<section><h3>${t('settings.ads')}</h3>
				${ads.premium
					? `<p>${t('settings.ads.premium')}</p><button class="btn" id="unbuy">${t('settings.ads.reset')}</button>`
					: `<p>${t('settings.ads.rule', { s: CONFIG.adSkipSeconds, n: CONFIG.adEveryScans })}</p>
						<p class="muted small">${t('settings.ads.next', { n: Math.max(0, CONFIG.adEveryScans - ads.sinceLast), total: ads.totalScans })}</p>
						<button class="btn primary block" id="buy">${t('settings.ads.buy', { price: CONFIG.premiumPrice })}</button>
						<p class="muted small">${t('settings.ads.sim')}</p>`}
			</section>
			<section><h3>${t('settings.backup')}</h3><p>${t('settings.backup.text')}</p>
				<div class="inline wrap"><button class="btn" id="exp">${t('settings.export')}</button><button class="btn" id="copy">${t('settings.copy')}</button><label class="btn" for="imp-file">${t('settings.import')}</label><input type="file" id="imp-file" accept="application/json,.json" hidden></div>
				<details><summary class="small">${t('settings.paste')}</summary><textarea id="imp-text"></textarea><button class="btn" id="imp-go">${t('settings.importText')}</button></details>
			</section>
			<section><h3>${t('scan.title')}</h3><label class="check"><input type="checkbox" id="diag-on" ${settings.get('scanDiag', false) ? 'checked' : ''}> ${t('settings.diag')}</label></section>
			<section><h3>${t('settings.privacy')}</h3><p><a href="${CONFIG.privacyUrl}" target="_blank" rel="noopener">${t('settings.privacy.link')}</a></p></section>
			<section><h3>${t('settings.data')}</h3>
				<p class="small">${t('settings.data.rate', { r: meta.usdPerEur, d: meta.rateDate, b: fmtDate(meta.built) })}</p>
				${lines.map((l) => `<p class="small">${esc(l)}</p>`).join('')}
				${models.map((l) => `<p class="small">${esc(l)}</p>`).join('')}
				<p class="small muted">${t('settings.sources')}</p>
				<button class="btn" id="upd">${t('settings.checkUpdate')}</button>
			</section>
			<section><h3>${t('settings.reset')}</h3><button class="btn danger" id="wipe">${t('settings.wipe')}</button></section></div>`
		$('#pf').addEventListener('submit', (e) => { e.preventDefault(); profile.setName($('#pf-name').value); toast(t('profile.saved')); viewProfile() })
		$$('[data-ui]').forEach((b) => b.addEventListener('click', () => { setUiLang(b.dataset.ui); renderHeader(); viewProfile() }))
		$('#buy')?.addEventListener('click', () => openSheet(`<h2>${t('buy.title')}</h2><p>${t('buy.text', { price: CONFIG.premiumPrice })}</p><p class="muted small">${t('buy.sim')}</p>
			<div class="actions"><button class="btn" id="b-x">${t('add.cancel')}</button><button class="btn primary" id="b-ok">${t('buy.ok')}</button></div>`, () => {
			$('#b-x').onclick = closeSheet
			$('#b-ok').onclick = async () => { await ads.buyPremium(); closeSheet(); toast(t('buy.done')); viewProfile() }
		}))
		$('#unbuy')?.addEventListener('click', () => { ads.resetPremium(); viewProfile() })
		$('#diag-on').addEventListener('change', (e) => settings.set('scanDiag', e.target.checked))
		$('#upd').onclick = async () => {
			const btn = $('#upd'); btn.disabled = true; btn.textContent = t('scan.status.checking')
			const updated = await refreshData({ announce: false }).catch(() => null)
			toast(updated ? t('scan.updated', { date: fmtDate(updated) }) : t('settings.upToDate', { date: fmtDate(meta.built) }))
			if (!updated && btn.isConnected) { btn.disabled = false; btn.textContent = t('settings.checkUpdate') }
		}
		$('#exp').onclick = async () => {
			const blob = new Blob([await store.exportAll()], { type: 'application/json' })
			const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `classeur-tcg-${new Date().toLocaleDateString('fr-CA')}.json`; a.click()
			setTimeout(() => URL.revokeObjectURL(a.href), 2000)
		}
		$('#copy').onclick = async () => { try { await navigator.clipboard.writeText(await store.exportAll()); toast(t('settings.copied')) } catch { toast(t('settings.copyFail')) } }
		const doImport = async (text) => { try { toast(t('settings.imported', { n: await store.importAll(text) })) } catch (e) { toast(t('settings.importFail', { msg: e.message })) } }
		$('#imp-file').onchange = async (e) => { const f = e.target.files?.[0]; if (f) await doImport(await f.text()) }
		$('#imp-go').onclick = () => doImport($('#imp-text').value)
		$('#wipe').onclick = async () => {
			const btn = $('#wipe')
			if (!btn.dataset.confirm) { btn.dataset.confirm = '1'; btn.textContent = t('settings.wipeConfirm'); return }
			for (const b of await store.binders()) await store.remove(b.id)
			toast(t('settings.wiped')); viewProfile()
		}
	}

	// ---------- new data: each night's build brings new sets, new cards and prices ----------
	// The scanner checks when it opens; the app also checks when it comes back to the screen (at most
	// every 30 minutes) and every 6 hours while it stays open. A new build reloads the current page,
	// unless a sheet or the scanner is in use.
	let lastCheck = Date.now()
	function forgetLoaded() { state.indexes = {}; state.indexOrder = []; state.codeSets = null; state.showcase = null; state.setArt = {} }
	async function refreshData({ announce = true } = {}) {
		lastCheck = Date.now()
		const updated = await checkUpdate()
		if (!updated) return null
		forgetLoaded()
		if (announce) toast(t('scan.updated', { date: fmtDate(updated) }))
		if (!overlays.length && !/^#\/(scan|cart)/.test(location.hash)) await route()
		return updated
	}
	document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastCheck > 30 * 60e3) refreshData() })
	setInterval(() => { if (!document.hidden && Date.now() - lastCheck > 6 * 3600e3) refreshData() }, 15 * 60e3)

	// ---------- router ----------
	async function route() {
		state.cleanup?.(); state.cleanup = null
		const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
		const tab = { '': 'search', g: 'search', set: 'search', card: 'search', scan: 'scan', cart: 'scan', binders: 'binders', binder: 'binders', profile: 'profile', settings: 'profile' }[parts[0]] ?? 'search'
		$$('.tabs a').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') })
		if (parts[0] !== 'g' && parts[0] !== 'card') state.query = ''
		try {
			if (parts[0] === 'card') await viewCard(parts[1], parts[2], parts[3])
			else if (parts[0] === 'g') await viewBrowse(parts[1], parts[2])
			else if (parts[0] === 'set') await viewSet(parts[1], parts[2])
			else if (parts[0] === 'scan') await viewScan()
			else if (parts[0] === 'cart') await viewCart()
			else if (parts[0] === 'binders') await viewBinders()
			else if (parts[0] === 'binder') await viewBinder(parts[1])
			else if (parts[0] === 'profile' || parts[0] === 'settings') await viewProfile()
			else await viewBrowse()
		} catch (e) {
			console.error(e)
			view.innerHTML = `<p class="empty">${esc(t('error.generic', { msg: e.message }))}</p>`
		}
		if (parts[0] && parts[0] !== 'g') window.scrollTo(0, 0)
	}
	window.addEventListener('hashchange', route)

	/** First launch: the app language, then the account name. Someone who already chose the language only gets the name. */
	function welcome() {
		return new Promise((resolve) => {
			const el = $('#welcome')
			el.hidden = false
			const logo = `<div class="logo-big">${$('.brand svg')?.outerHTML ?? ''}</div>`
			const askName = () => {
				el.innerHTML = `<form id="wname">${logo}
					<h1>${t('welcome.name')}</h1>
					<input id="wn" type="text" maxlength="40" autocomplete="nickname" autocapitalize="words" placeholder="${esc(t('welcome.namePh'))}" value="${esc(profile.name())}">
					<p class="muted small">${t('welcome.nameHelp')}</p>
					<button class="btn primary block" id="wgo" disabled>${t('welcome.go')}</button></form>`
				const input = $('#wn', el), go = $('#wgo', el)
				const check = () => { go.disabled = input.value.trim().length < 2 }
				input.addEventListener('input', check); check()
				$('#wname', el).addEventListener('submit', (e) => {
					e.preventDefault()
					if (input.value.trim().length < 2) return
					profile.setName(input.value)
					el.hidden = true; el.innerHTML = ''; resolve()
				})
				input.focus()
			}
			if (uiLang()) return askName()
			el.innerHTML = `<div>${logo}
				<h1>Langue de l'appli<br><span class="muted">App language</span></h1>
				<div class="choices"><button class="choice" data-l="fr">Français</button><button class="choice" data-l="en">English</button></div></div>`
			$$('[data-l]', el).forEach((b) => b.addEventListener('click', () => { setUiLang(b.dataset.l); askName() }))
			el.querySelector('button').focus()
		})
	}

	;(async () => {
		if (!uiLang() || !profile.name()) await welcome()
		document.documentElement.lang = uiLang()
		renderHeader()
		try { await loadMeta() } catch { /* the app works with the built-in rate */ }
		route()
	})()
	if ('serviceWorker' in navigator && location.protocol === 'https:' && !CONFIG.native) navigator.serviceWorker.register('sw.js').catch(() => {})
	window.__app = { state, store, ads }
}
