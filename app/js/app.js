import { CONFIG } from './config.js'
import { t, uiLang, setUiLang, UI_LANGS } from './i18n.js'
import { GAMES, GAME_IDS } from './games.js'
import {
	meta, loadMeta, loadGame, loadCatalog, game as G, findCard, setName, imageUrls, placeholder,
	priceOf, defaultVariant, variantsOf, variantLabel, trendOf, trendLabel, searchCards, historyOf,
	fmtEur, fmtUsd, fmtDay, fmtDate, pct, signedEur,
} from './data.js'
import { store, settings } from './store.js'
import { ads } from './ads.js'
import { drawChart } from './chart.js'
import { Scanner, readCard, photoToCard, getOcr } from './scan.js'

{
	const $ = (s, r = document) => r.querySelector(s)
	const $$ = (s, r = document) => [...r.querySelectorAll(s)]
	const view = $('#view')
	const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
	const CONDITIONS = ['NM', 'EX', 'GD', 'LP', 'PL', 'PO']

	const state = {
		game: settings.get('game', 'pokemon'),
		query: '',
		scanner: null,
		session: [],
		indexes: {},
		cleanup: null,
	}
	const cardLang = (g = state.game) => {
		const l = settings.get('lang.' + g, null)
		return GAMES[g].langs.includes(l) ? l : (GAMES[g].langs.includes(uiLang()) ? uiLang() : GAMES[g].langs[0])
	}
	const setCardLang = (l, g = state.game) => settings.set('lang.' + g, l)

	// ---------- small UI helpers ----------
	let toastTimer
	function toast(msg) {
		const el = $('#toast'); el.textContent = msg; el.classList.add('show')
		clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600)
	}
	const bytes = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' kB')

	/** <img> with a chain of sources, then a drawn placeholder. */
	function img(g, card, lang, size = 'low', cls = 'thumb') {
		const urls = imageUrls(g, card, lang, size)
		const ph = placeholder(g, card)
		const [first, ...rest] = urls.length ? urls : [ph]
		return `<img class="${cls}" loading="lazy" alt="" src="${esc(first)}" data-fb="${esc(rest.join('|'))}" data-ph="${esc(ph)}">`
	}
	document.addEventListener('error', (e) => {
		const el = e.target
		if (!(el instanceof HTMLImageElement) || !el.dataset.ph) return
		const rest = (el.dataset.fb ?? '').split('|').filter(Boolean)
		if (rest.length) { el.dataset.fb = rest.slice(1).join('|'); el.src = rest[0] }
		else if (el.src !== el.dataset.ph) { el.src = el.dataset.ph; el.dataset.ph = '' }
	}, true)

	const langChip = (l) => t('lang.short.' + l)
	function riskBadge(g, id, v) {
		const l = trendLabel(trendOf(g, id, v))
		return l?.cls ? `<span class="risk ${l.cls}">${esc(l.text)}</span>` : ''
	}
	function row(g, card, lang, { variant, qty, extra = '', href } = {}) {
		const s = G(g).sets[card.s]
		const v = variant ?? defaultVariant(g, card)
		const p = priceOf(g, card.i, v)
		const value = p.value != null ? p.value * (qty ?? 1) : null
		return `<li><a class="row" href="${href ?? `#/card/${g}/${lang}/${encodeURIComponent(card.i)}`}">
			${img(g, card, lang)}
			<span class="main"><b>${esc(card.n)}</b>
				<span class="sub"><span class="flag">${langChip(lang)}</span> ${esc(setName(s, lang))} · ${esc(GAMES[g].numberLabel(card, s))}${variant ? ' · ' + esc(variantLabel(g, variant)) : ''}</span>${extra}</span>
			<span class="price">${qty > 1 ? `<small>×${qty}</small>` : ''}${value == null && p.floor != null ? `<small>${t('price.from')}</small> ${fmtEur(p.floor)}` : fmtEur(value)}${riskBadge(g, card.i, v)}</span>
		</a></li>`
	}

	// ---------- header: game switch ----------
	function renderHeader() {
		$('#game-btn').innerHTML = `<span>${esc(GAMES[state.game].name)}</span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>`
		$('#game-btn').setAttribute('aria-label', t('game.pick') + ' : ' + GAMES[state.game].name)
		$$('.tabs [data-tab]').forEach((a) => { a.querySelector('span').textContent = t('tab.' + a.dataset.tab) })
		document.title = t('app.name')
		$('.brand b').textContent = t('app.name')
	}
	$('#game-btn').addEventListener('click', () => {
		openSheet(`<h2>${t('game.pick')}</h2><div class="choices">${GAME_IDS.map((g) => `<button class="choice" data-g="${g}" aria-pressed="${g === state.game}">${esc(GAMES[g].name)}</button>`).join('')}</div>`, (sh) => {
			$$('[data-g]', sh).forEach((b) => b.addEventListener('click', () => {
				state.game = b.dataset.g; settings.set('game', state.game); state.query = ''
				closeSheet(); renderHeader()
				if (location.hash.startsWith('#/scan')) route(); else location.hash = '#/'
				if (location.hash === '#/' || location.hash === '') route()
			}))
		})
	})

	function openSheet(html, bind) {
		const sh = $('#sheet')
		sh.innerHTML = `<div role="dialog" aria-modal="true">${html}</div>`
		sh.hidden = false
		sh.onclick = (e) => { if (e.target === sh) closeSheet() }
		bind?.(sh)
		sh.querySelector('button, select, input')?.focus()
	}
	function closeSheet() { const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = '' }

	// "98 649 cards, 59 386 with a French name": the catalog keeps every printing, and shows the
	// English name where the French one is not known
	function countLine(cards, lang) {
		const nf = (n) => n.toLocaleString(document.documentElement.lang === 'en' ? 'en-GB' : 'fr-FR')
		const named = cards.reduce((a, c) => a + (c.nf ? 0 : 1), 0)
		return named < cards.length
			? t('search.countNamed', { n: nf(cards.length), k: nf(named), lang: t('lang.' + lang).toLowerCase() })
			: t('search.count', { n: nf(cards.length), lang: t('lang.' + lang).toLowerCase() })
	}
	function langChips(onChange) {
		const g = GAMES[state.game]
		return `<div class="seg" role="group" aria-label="${t('cards.lang')}"><span class="seg-label">${t('cards.lang')}</span>${g.langs.map((l) =>
			`<button data-cl="${l}" aria-pressed="${l === cardLang()}">${langChip(l)}</button>`).join('')}</div>`
	}
	function bindLangChips(root, onChange) {
		$$('[data-cl]', root).forEach((b) => b.addEventListener('click', () => {
			setCardLang(b.dataset.cl)
			$$('[data-cl]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
			onChange?.(b.dataset.cl)
		}))
	}

	// ---------- search / home ----------
	async function viewSearch() {
		const g = state.game, lang = cardLang()
		view.innerHTML = `<p class="loading-line">${t('loading')}</p>`
		await loadCatalog(g, lang, (n) => { const el = $('.loading-line'); if (el) el.textContent = t('loading.catalog', { game: GAMES[g].name, size: bytes(n) }) })
		const cards = G(g).catalogs[lang]
		view.innerHTML = `
			<div class="searchbar">
				<label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
				<input id="q" type="search" autocomplete="off" placeholder="${esc(t(g === 'yugioh' ? 'search.placeholder.yugioh' : 'search.placeholder'))}" value="${esc(state.query)}" aria-label="${esc(t('search.placeholder'))}"></label>
				<div class="searchmeta">${langChips()}<span class="muted small">${countLine(cards, lang)}</span></div>
			</div>
			<div id="results"></div>`
		bindLangChips(view, () => viewSearch())
		const q = $('#q')
		const render = async () => {
			state.query = q.value
			const box = $('#results')
			if (!q.value.trim()) { box.innerHTML = await homeHtml(); return }
			const res = searchCards(g, lang, q.value)
			box.innerHTML = res.length
				? `<p class="muted small">${res.length === 60 ? t('search.first') : t('search.results', { n: res.length })}</p><ul class="rows">${res.map((c) => row(g, c, lang)).join('')}</ul>`
				: `<p class="empty">${t('search.none')}</p>`
		}
		let tm; q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(render, 120) })
		await render()
	}

	async function homeHtml() {
		const g = state.game, lang = cardLang()
		let html = ''
		const binders = await store.binders()
		const items = binders.flatMap((b) => b.items.map((it) => ({ ...it, binder: b.id })))
		if (items.length) {
			const st = await statsOf(items)
			html += `<section class="summary"><div><span class="muted small">${t('home.collection')}</span><b>${fmtEur(st.value)}</b></div>
				<span class="${st.change >= 0 ? 'up' : 'down'}">${t('home.change4w', { v: signedEur(st.change) })}</span></section>`
			const recent = items.filter((it) => it.game === g).sort((a, b) => b.addedAt - a.addedAt).slice(0, 5)
			const rows = []
			for (const it of recent) { await loadCatalog(it.game, it.lang); const c = findCard(it.game, it.lang, it.id); if (c) rows.push(row(it.game, c, it.lang, { variant: it.variant })) }
			if (rows.length) html += `<h2>${t('home.recent')}</h2><ul class="rows">${rows.join('')}</ul>`
		} else {
			html += `<p class="empty">${t('home.empty')} <a href="#/scan">${t('tab.scan')}</a></p>`
		}
		const scored = []
		for (const c of G(g).catalogs[lang]) {
			const v = defaultVariant(g, c); const tr = trendOf(g, c.i, v)
			if (!tr) continue
			const p = priceOf(g, c.i, v).value
			if (p >= 20) scored.push([c, tr, p])
		}
		const list = (title, arr, fmt) => arr.length ? `<h2>${title}</h2><p class="muted small h2sub">${t('home.risk.sub')}</p><ul class="rows">${arr.map(([c, tr]) => row(g, c, lang, { extra: fmt ? `<span class="sub">${fmt(tr)}</span>` : '' })).join('')}</ul>` : ''
		html += list(t('home.risk'), [...scored].sort((a, b) => b[1].down - a[1].down).slice(0, 6), (tr) => t('down30', { p: pct(tr.down) }))
		html += list(t('home.rise'), [...scored].sort((a, b) => b[1].up - a[1].up).slice(0, 6), (tr) => t('up30', { p: pct(tr.up) }))
		html += `<p class="muted small">${t('home.priceNote', { date: meta.rateDate })}</p>`
		return html
	}

	// ---------- card page ----------
	async function viewCard(g, lang, id) {
		if (!GAMES[g]) return viewSearch()
		await loadCatalog(g, lang)
		const card = findCard(g, lang, id)
		if (!card) { view.innerHTML = `<p class="empty">${t('card.notFound')}</p>`; return }
		const s = G(g).sets[card.s]
		const variants = variantsOf(card)
		let variant = defaultVariant(g, card)
		const other = g === 'pokemon' && s.rg === 'ja' ? null : GAMES[g].langs.find((l) => l !== lang && l !== 'ja')
		view.innerHTML = `
			<div class="card-head">
				${img(g, card, lang, 'high', 'card-img')}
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
				</section>` : `<p class="muted">${t('card.trend.none')}</p>`}`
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
		$$('[data-v]').forEach((b) => b.addEventListener('click', () => { variant = b.dataset.v; renderPrice(); renderChart() }))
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

	async function viewBinders() {
		const binders = await store.ensureDefault(t('binders.default'))
		const stats = await Promise.all(binders.map((b) => statsOf(b.items)))
		const total = stats.reduce((a, s) => a + s.value, 0)
		view.innerHTML = `
			<h1>${t('binders.title')}</h1>
			<dl class="kpis"><div><dt>${t('binders.total')}</dt><dd>${fmtEur(total)}</dd></div><div><dt>${t('binders.cards')}</dt><dd>${stats.reduce((a, s) => a + s.count, 0)}</dd></div><div><dt>${t('binders.count')}</dt><dd>${binders.length}</dd></div></dl>
			<ul class="rows">${binders.map((b, i) => `<li><a class="row plain" href="#/binder/${encodeURIComponent(b.id)}">
				<span class="main"><b>${esc(b.name)}</b><span class="sub">${stats[i].count} · ${t('binders.cards').toLowerCase()}${stats[i].priced < stats[i].count ? ' · ' + t('binders.noPrice', { n: stats[i].count - stats[i].priced }) : ''}</span></span>
				<span class="price">${fmtEur(stats[i].value)}<small class="${stats[i].change >= 0 ? 'up' : 'down'}">${t('binders.change', { v: signedEur(stats[i].change) })}</small></span></a></li>`).join('')}</ul>
			<form id="nb" class="inline"><input id="nb-name" type="text" placeholder="${t('binders.newPlaceholder')}" aria-label="${t('binders.new')}"><button class="btn primary">${t('binders.create')}</button></form>`
		$('#nb').addEventListener('submit', async (e) => {
			e.preventDefault()
			const name = $('#nb-name').value.trim(); if (!name) return
			const b = await store.create(name); location.hash = `#/binder/${encodeURIComponent(b.id)}`
		})
	}

	async function viewBinder(id) {
		const b = await store.binder(id)
		if (!b) { location.hash = '#/binders'; return }
		for (const k of new Set(b.items.map((i) => i.game + '|' + i.lang))) { const [g, l] = k.split('|'); await loadCatalog(g, l) }
		const st = await statsOf(b.items)
		let sort = settings.get('binderSort', 'value')
		const render = () => {
			const rows = b.items.map((it) => ({ it, card: findCard(it.game, it.lang, it.id), p: priceOf(it.game, it.id, it.variant).value ?? -1, tr: trendOf(it.game, it.id, it.variant) })).filter((r) => r.card)
			const by = { value: (a, c) => c.p * c.it.qty - a.p * a.it.qty, name: (a, c) => a.card.n.localeCompare(c.card.n), added: (a, c) => c.it.addedAt - a.it.addedAt, risk: (a, c) => (c.tr?.down ?? -1) - (a.tr?.down ?? -1) }
			rows.sort(by[sort])
			$('#items').innerHTML = rows.length ? rows.map(({ it, card }) => `${row(it.game, card, it.lang, { variant: it.variant, qty: it.qty, extra: `<span class="sub">${esc(GAMES[it.game].name)} · ${esc(it.condition)}</span>` })}
				<li class="qty"><span class="stepper small"><button data-dec="${esc(it.key)}" aria-label="${t('qty.less')}">−</button><span>${it.qty}</span><button data-inc="${esc(it.key)}" aria-label="${t('qty.more')}">+</button></span></li>`).join('') : `<li class="empty">${t('binder.empty')}</li>`
			$$('[data-dec],[data-inc]').forEach((btn) => btn.addEventListener('click', async () => {
				const key = btn.dataset.dec ?? btn.dataset.inc
				const it = b.items.find((x) => x.key === key)
				it.qty += btn.dataset.inc ? 1 : -1
				if (it.qty <= 0) b.items = b.items.filter((x) => x !== it)
				await store.save(b); viewBinder(id)
			}))
		}
		view.innerHTML = `
			<p class="crumb"><a href="#/binders">‹ ${t('binder.back')}</a></p>
			<h1>${esc(b.name)}</h1>
			<dl class="kpis"><div><dt>${t('binder.value')}</dt><dd>${fmtEur(st.value)}</dd></div><div><dt>${t('binder.4w')}</dt><dd class="${st.change >= 0 ? 'up' : 'down'}">${signedEur(st.change)}</dd></div><div><dt>${t('binders.cards')}</dt><dd>${st.count}</dd></div></dl>
			<div class="inline"><label class="small" for="sort">${t('binder.sort')}</label><select id="sort">${['value', 'name', 'added', 'risk'].map((k) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${t('binder.sort.' + k)}</option>`).join('')}</select></div>
			<ul class="rows" id="items"></ul>
			<details class="manage"><summary>${t('binder.manage')}</summary>
				<div class="inline"><input id="rn" type="text" value="${esc(b.name)}" aria-label="${t('binder.rename')}"><button class="btn" id="rn-ok">${t('binder.rename')}</button></div>
				<button class="btn danger" id="del">${t('binder.delete')}</button>
			</details>`
		$('#sort').addEventListener('change', (e) => { sort = e.target.value; settings.set('binderSort', sort); render() })
		$('#rn-ok').onclick = async () => { b.name = $('#rn').value.trim() || b.name; await store.save(b); toast(t('binder.renamed')); viewBinder(id) }
		$('#del').onclick = async () => {
			const btn = $('#del')
			if (btn.dataset.confirm) { await store.remove(b.id); toast(t('binder.deleted')); location.hash = '#/binders'; return }
			btn.dataset.confirm = '1'; btn.textContent = t('binder.deleteConfirm', { n: b.items.length })
		}
		render()
	}

	// ---------- scanner ----------
	async function scanIndex() {
		const g = state.game, lang = cardLang()
		const key = g + '|' + lang
		if (state.indexes[key]) return state.indexes[key]
		const langs = g === 'pokemon' && lang !== 'ja' ? [lang] : [lang]
		const cats = {}
		for (const l of langs) cats[l] = await loadCatalog(g, l)
		state.indexes = { [key]: GAMES[g].index(G(g).sets, cats) }   // keep only one index in memory
		return state.indexes[key]
	}

	async function viewScan() {
		const g = state.game
		const mode = settings.get('scanMode', 'check')
		const binders = await store.ensureDefault(t('binders.default'))
		let target = settings.get('lastBinder', binders[0].id)
		if (!binders.some((b) => b.id === target)) target = binders[0].id
		view.innerHTML = `
			<div class="scanbar">
				<div class="seg" role="group" aria-label="${t('scan.mode')}">
					<button data-mode="auto" aria-pressed="${mode === 'auto'}">${t('scan.mode.auto')}</button>
					<button data-mode="check" aria-pressed="${mode === 'check'}">${t('scan.mode.check')}</button>
				</div>
				${langChips()}
			</div>
			<p class="muted small" id="mode-help">${t(mode === 'auto' ? 'scan.mode.autoHelp' : 'scan.mode.checkHelp')}</p>
			<div class="cam" id="cam">
				<video playsinline muted autoplay></video>
				<div class="guide" id="guide" aria-hidden="true"></div>
				<span class="status" id="st">${t('scan.status.start')}</span>
				<span class="focus-dot" id="fdot" hidden></span>
			</div>
			<div class="camtools">
				<button class="tool" id="lens" hidden>${t('scan.lens')}</button>
				<label class="tool zoom" id="zoomw" hidden>${t('scan.zoom')} <input id="zoom" type="range" min="1" max="1" step="0.1" value="1"></label>
				<button class="tool" id="torch" hidden aria-pressed="false">${t('scan.torch')}</button>
				<label class="tool" for="photo">${t('scan.photo')}</label><input id="photo" type="file" accept="image/*" hidden>
			</div>
			<p class="muted small" id="hint">${t('scan.hint')}</p>
			<div class="inline"><label class="small" for="target">${t('scan.into')}</label><select id="target">${binders.map((b) => `<option value="${esc(b.id)}" ${b.id === target ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
			<section id="proposal" class="proposal" hidden aria-live="polite"></section>
			<section id="session"></section>`
		const st = $('#st')
		const status = (key) => { st.textContent = t('scan.status.' + key); st.dataset.k = key; if (key === 'blur') $('#hint').textContent = t('scan.focusHint') }
		$$('[data-mode]').forEach((b) => b.addEventListener('click', () => {
			settings.set('scanMode', b.dataset.mode)
			$$('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)))
			$('#mode-help').textContent = t(b.dataset.mode === 'auto' ? 'scan.mode.autoHelp' : 'scan.mode.checkHelp')
		}))
		bindLangChips(view, () => { state.indexes = {} })
		$('#target').addEventListener('change', (e) => { target = e.target.value; settings.set('lastBinder', target) })
		renderSession()

		const scanner = new Scanner({
			video: $('#cam video'), container: $('#cam'), guide: $('#guide'),
			onStatus: status,
			getIndex: scanIndex,
			getContext: () => ({ game: state.game, lang: cardLang() }),
			onResult: (r) => handleResult(r, { scanner, getTarget: () => target }),
		})
		state.scanner = scanner
		state.cleanup = () => { scanner.stop(); state.scanner = null }

		status('catalog')
		await scanIndex()
		status('ocr')
		await getOcr()
		status('start')
		try {
			await scanner.start(settings.get('camera', null) || undefined)
			status('looking')
			await setupCameraTools(scanner)
		} catch (e) {
			// A saved camera may have disappeared: retry with the default one
			try { settings.set('camera', null); await scanner.start(); status('looking'); await setupCameraTools(scanner) }
			catch { st.textContent = t('scan.noCamera') }
		}

		// Tap on the picture to focus there
		$('#cam').addEventListener('click', async (e) => {
			const r = e.currentTarget.getBoundingClientRect()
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
				const r = await readCard(card, state.game, cardLang(), await scanIndex())
				await handleResult({ ...r, picture: card, fromPhoto: true }, { scanner, getTarget: () => target })
			} finally {
				if (location.hash.startsWith('#/scan')) { try { await scanner.start(settings.get('camera', null) || undefined); status('looking') } catch { st.textContent = t('scan.noCamera') } }
			}
		})
		// Open the gallery picker without keeping the camera busy (saves memory on Android)
		$('label[for=photo]').addEventListener('click', () => scanner.stopStream())
	}

	async function setupCameraTools(scanner) {
		const cams = await scanner.cameras()
		if (cams.length > 1) {
			const lens = $('#lens'); lens.hidden = false
			lens.onclick = async () => {
				const cur = scanner.track?.getSettings?.().deviceId
				const i = cams.findIndex((c) => c.deviceId === cur)
				const next = cams[(i + 1) % cams.length]
				settings.set('camera', next.deviceId)
				await scanner.start(next.deviceId)
				setupZoomTorch(scanner)
				toast(`${t('scan.lens')} ${((i + 1) % cams.length) + 1}/${cams.length}`)
			}
		}
		setupZoomTorch(scanner)
	}
	function setupZoomTorch(scanner) {
		const caps = scanner.caps()
		const zw = $('#zoomw'), z = $('#zoom')
		if (caps.zoom && caps.zoom.max > caps.zoom.min) {
			zw.hidden = false
			z.min = caps.zoom.min; z.max = Math.min(caps.zoom.max, 8); z.step = caps.zoom.step || 0.1
			z.value = settings.get('zoom', caps.zoom.min)
			scanner.setZoom(Number(z.value))
			z.oninput = () => { scanner.setZoom(Number(z.value)); settings.set('zoom', Number(z.value)) }
		} else zw.hidden = true
		const tb = $('#torch')
		tb.hidden = !caps.torch
		tb.onclick = async () => { const on = tb.getAttribute('aria-pressed') !== 'true'; await scanner.setTorch(on); tb.setAttribute('aria-pressed', String(on)) }
	}

	/** Decides what to do with a recognized card: add it (auto mode, certain) or ask first. */
	async function handleResult(r, { scanner, getTarget }) {
		const top = r.results[0]
		const auto = settings.get('scanMode', 'check') === 'auto'
		if (auto && r.strong && !r.fromPhoto) { await addScanned(top, r, getTarget()); return }
		scanner.pause()
		await propose(r, getTarget)
		scanner.resume()
	}

	function resultLang(r, m) {
		const g = GAMES[state.game]
		if (state.game === 'pokemon' && m.lang === 'ja') return 'ja'
		return r.parsed?.lang && g.langs.includes(r.parsed.lang) ? r.parsed.lang : m.lang
	}

	async function addScanned(m, r, binderId) {
		const g = state.game, lang = resultLang(r, m)
		const variant = defaultVariant(g, m.card)
		const key = await store.addItem(binderId, { game: g, id: m.card.i, lang, variant, condition: 'NM', qty: 1 })
		ads.recordScan()
		navigator.vibrate?.(40)
		state.session.unshift({ uid: Date.now() + Math.random(), key, binderId, game: g, lang, card: m.card, variant, value: priceOf(g, m.card.i, variant).value })
		renderSession()
		toast(t('scan.added', { name: m.card.n }))
	}

	function propose(r, getTarget) {
		return new Promise((resolve) => {
			const box = $('#proposal')
			if (!box) return resolve()
			const g = state.game
			let i = 0
			const read = [r.texts?.code, r.texts?.name].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim()
			const shot = (() => { try { const c = document.createElement('canvas'); c.width = 126; c.height = 176; c.getContext('2d').drawImage(r.picture, 0, 0, 126, 176); return c.toDataURL('image/jpeg', 0.7) } catch { return '' } })()
			const render = () => {
				const m = r.results[i]
				box.hidden = false
				if (!m) {
					box.innerHTML = `<h2>${t('scan.notFound')}</h2><p class="ocr-raw">${esc(t('scan.read', { text: read || '—' }))}</p>
						<div class="actions"><a class="btn" href="#/" id="pr-search">${t('scan.searchInstead')}</a><button class="btn primary" id="pr-skip">${t('scan.skip')}</button></div>`
					$('#pr-skip').onclick = done
					$('#pr-search').onclick = () => { state.query = r.texts?.name?.trim() ?? ''; done() }
					return
				}
				const s = G(g).sets[m.card.s]
				const lang = resultLang(r, m)
				const v = defaultVariant(g, m.card)
				box.innerHTML = `
					<h2>${t('scan.found')}</h2>
					<div class="match">
						${shot ? `<img class="thumb" src="${shot}" alt="">` : ''}
						${img(g, m.card, lang, 'low')}
						<div><b>${esc(m.card.n)}</b><span class="sub"><span class="flag">${langChip(lang)}</span> ${esc(setName(s, lang))} · ${esc(GAMES[g].numberLabel(m.card, s))}</span>
							<span class="price">${fmtEur(priceOf(g, m.card.i, v).value)}</span></div>
					</div>
					${r.results.length > 1 ? `<p class="small muted">${t('scan.other')}</p><div class="seg wrap">${r.results.map((x, j) => j === i ? '' : `<button data-alt="${j}">${esc(x.card.n)} · ${esc(GAMES[g].numberLabel(x.card, G(g).sets[x.card.s]))}</button>`).join('')}</div>` : ''}
					<p class="ocr-raw">${esc(t('scan.read', { text: read || '—' }))}</p>
					<div class="actions"><button class="btn" id="pr-skip">${t('scan.skip')}</button><button class="btn primary" id="pr-ok">${t('scan.confirm')}</button></div>`
				$$('[data-alt]', box).forEach((b) => b.addEventListener('click', () => { i = Number(b.dataset.alt); render() }))
				$('#pr-ok').onclick = async () => { await addScanned(r.results[i], r, getTarget()); done() }
				$('#pr-skip').onclick = done
				$('#pr-ok').focus({ preventScroll: true })
			}
			const done = () => { box.hidden = true; box.innerHTML = ''; resolve() }
			render()
		})
	}

	function renderSession() {
		const box = $('#session'); if (!box) return
		if (!state.session.length) { box.innerHTML = ''; return }
		const total = state.session.reduce((a, s) => a + (s.value ?? 0), 0)
		box.innerHTML = `
			<div class="session-head"><h2>${t('scan.session', { n: state.session.length, v: fmtEur(total) })}</h2><button class="btn" id="sess-end">${t('scan.finish')}</button></div>
			<ul class="rows">${state.session.map((s) => `${row(s.game, s.card, s.lang, { variant: s.variant })}<li class="qty"><button class="btn small" data-undo="${s.uid}">${t('scan.undo')}</button></li>`).join('')}</ul>`
		$$('[data-undo]').forEach((b) => b.addEventListener('click', async () => {
			const s = state.session.find((x) => String(x.uid) === b.dataset.undo)
			await store.removeOne(s.binderId, s.key)
			state.session = state.session.filter((x) => x !== s); renderSession()
		}))
		$('#sess-end').onclick = endSession
	}
	// End of a session = natural break: the only moment an ad may show
	async function endSession() {
		state.session = []; renderSession()
		state.scanner?.pause()
		await ads.atNaturalBreak()
		state.scanner?.resume({ unlock: true })
	}

	// ---------- settings ----------
	async function viewSettings() {
		for (const g of GAME_IDS) await loadGame(g).catch(() => {})
		const lines = GAME_IDS.filter((g) => G(g)).map((g) => t('settings.data.game', { game: GAMES[g].name, usd: fmtDay(G(g).usdUpdated), eur: fmtDate(G(g).eurUpdated) }))
		const models = GAME_IDS.filter((g) => G(g)?.trendMeta?.metrics).map((g) => { const m = G(g).trendMeta.metrics.down; return t('settings.model', { game: GAMES[g].name, auc: m.auc_test, top: pct(m.top_decile_observed_rate), base: pct(m.base_rate_test) }) })
		view.innerHTML = `<div class="settings">
			<h1>${t('settings.title')}</h1>
			<section><h2>${t('settings.uiLang')}</h2><div class="seg">${UI_LANGS.map((l) => `<button data-ui="${l}" aria-pressed="${l === uiLang()}">${l === 'fr' ? 'Français' : 'English'}</button>`).join('')}</div></section>
			<section><h2>${t('settings.ads')}</h2>
				${ads.premium
					? `<p>${t('settings.ads.premium')}</p><button class="btn" id="unbuy">${t('settings.ads.reset')}</button>`
					: `<p>${t('settings.ads.rule', { s: CONFIG.adSkipSeconds, n: CONFIG.adEveryScans })}</p>
						<p class="muted small">${t('settings.ads.next', { n: Math.max(0, CONFIG.adEveryScans - ads.sinceLast), total: ads.totalScans })}</p>
						<button class="btn primary block" id="buy">${t('settings.ads.buy', { price: CONFIG.premiumPrice })}</button>
						<p class="muted small">${t('settings.ads.sim')}</p>`}
			</section>
			<section><h2>${t('settings.backup')}</h2><p>${t('settings.backup.text')}</p>
				<div class="inline wrap"><button class="btn" id="exp">${t('settings.export')}</button><button class="btn" id="copy">${t('settings.copy')}</button><label class="btn" for="imp-file">${t('settings.import')}</label><input type="file" id="imp-file" accept="application/json,.json" hidden></div>
				<details><summary class="small">${t('settings.paste')}</summary><textarea id="imp-text"></textarea><button class="btn" id="imp-go">${t('settings.importText')}</button></details>
			</section>
			<section><h2>${t('settings.data')}</h2>
				<p class="small">${t('settings.data.rate', { r: meta.usdPerEur, d: meta.rateDate, b: fmtDate(meta.built) })}</p>
				${lines.map((l) => `<p class="small">${esc(l)}</p>`).join('')}
				${models.map((l) => `<p class="small">${esc(l)}</p>`).join('')}
				<p class="small muted">${t('settings.sources')}</p>
			</section>
			<section><h2>${t('settings.reset')}</h2><button class="btn danger" id="wipe">${t('settings.wipe')}</button></section></div>`
		$$('[data-ui]').forEach((b) => b.addEventListener('click', () => { setUiLang(b.dataset.ui); renderHeader(); viewSettings() }))
		$('#buy')?.addEventListener('click', () => openSheet(`<h2>${t('buy.title')}</h2><p>${t('buy.text', { price: CONFIG.premiumPrice })}</p><p class="muted small">${t('buy.sim')}</p>
			<div class="actions"><button class="btn" id="b-x">${t('add.cancel')}</button><button class="btn primary" id="b-ok">${t('buy.ok')}</button></div>`, () => {
			$('#b-x').onclick = closeSheet
			$('#b-ok').onclick = async () => { await ads.buyPremium(); closeSheet(); toast(t('buy.done')); viewSettings() }
		}))
		$('#unbuy')?.addEventListener('click', () => { ads.resetPremium(); viewSettings() })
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
			toast(t('settings.wiped')); viewSettings()
		}
	}

	// ---------- router ----------
	async function route() {
		state.cleanup?.(); state.cleanup = null
		if (state.session.length && !location.hash.startsWith('#/scan')) { state.session = []; await ads.atNaturalBreak() }
		const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
		const tab = { '': 'search', card: 'search', scan: 'scan', binders: 'binders', binder: 'binders', settings: 'settings' }[parts[0]] ?? 'search'
		$$('.tabs a').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') })
		try {
			if (parts[0] === 'card') await viewCard(parts[1], parts[2], parts[3])
			else if (parts[0] === 'scan') await viewScan()
			else if (parts[0] === 'binders') await viewBinders()
			else if (parts[0] === 'binder') await viewBinder(parts[1])
			else if (parts[0] === 'settings') await viewSettings()
			else await viewSearch()
		} catch (e) {
			console.error(e)
			view.innerHTML = `<p class="empty">${esc(t('error.generic', { msg: e.message }))}</p>`
		}
		if (parts[0]) window.scrollTo(0, 0)
	}
	window.addEventListener('hashchange', route)

	// ---------- start: language on first launch ----------
	function welcome() {
		return new Promise((resolve) => {
			const el = $('#welcome')
			el.hidden = false
			el.innerHTML = `<div><div class="logo-big">${$('.brand svg').outerHTML}</div>
				<h1>Langue de l'appli · App language</h1>
				<div class="choices"><button class="choice" data-l="fr">Français</button><button class="choice" data-l="en">English</button></div>
				<p class="muted small">Modifiable dans Réglages · You can change it in Settings</p></div>`
			$$('[data-l]', el).forEach((b) => b.addEventListener('click', () => { setUiLang(b.dataset.l); el.hidden = true; el.innerHTML = ''; resolve() }))
			el.querySelector('button').focus()
		})
	}

	;(async () => {
		if (!uiLang()) await welcome()
		document.documentElement.lang = uiLang()
		renderHeader()
		try { await loadMeta() } catch { /* the app works with the built-in rate */ }
		route()
	})()
	if ('serviceWorker' in navigator && location.protocol === 'https:' && !CONFIG.native) navigator.serviceWorker.register('sw.js').catch(() => {})
	window.__app = { state, store, ads }
}
