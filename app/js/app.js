import { CONFIG } from './config.js'
import {
	db, loadCore, loadCatalog, searchCards, imageUrl, imgFallback, setName, priceOf, defaultVariant, variantsOf,
	trendOf, trendLabel, REASONS, VARIANT_LABEL, fmtEur, fmtUsd, fmtDay, pct, historyOf, findCard,
} from './data.js'
import { store, settings } from './store.js'
import { ads } from './ads.js'
import { drawChart } from './chart.js'
import { buildScanIndex } from './ocr-match.js'
import { startCamera, stopCamera, setTorch, cropToGuide, cropPhoto, readCard, getOcr } from './scan.js'

{
	const $ = (s, r = document) => r.querySelector(s)
	const $$ = (s, r = document) => [...r.querySelectorAll(s)]
	const view = $('#view')
	const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
	const LANGS = { fr: 'Français', en: 'Anglais', ja: 'Japonais' }
	const CONDITIONS = [['NM', 'Near Mint'], ['EX', 'Excellent'], ['GD', 'Good'], ['LP', 'Light Played'], ['PL', 'Played'], ['PO', 'Poor']]

	const state = {
		lang: settings.get('lang', 'fr'),
		query: '',
		session: [],          // cartes de la session de scan en cours
		stream: null,
		scanIndex: null,
		cleanup: null,
	}

	// ---------- utilitaires d'interface ----------
	let toastTimer
	function toast(msg) {
		const t = $('#toast'); t.textContent = msg; t.classList.add('show')
		clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600)
	}
	function bytes(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' Mo' : Math.round(n / 1e3) + ' ko' }
	function setLang(lang) {
		state.lang = lang; settings.set('lang', lang)
		$$('.langs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)))
	}
	function thumb(card, lang, size = 'low', cls = 'thumb') {
		return `<img class="${cls}" loading="lazy" alt="" src="${esc(imageUrl(card, lang, size))}" data-fb>`
	}
	// Remplacement des images manquantes (délégué, car les images sont créées dynamiquement)
	document.addEventListener('error', (e) => { if (e.target.matches?.('img[data-fb]')) imgFallback(e.target) }, true)

	function riskBadge(cardId, variant) {
		const l = trendLabel(trendOf(cardId, variant))
		return l && l.cls ? `<span class="risk ${l.cls}">${esc(l.text)}</span>` : ''
	}
	function cardRow(card, lang, { variant, qty, href, extra = '' } = {}) {
		const s = db.sets[card.s]
		const v = variant ?? defaultVariant(card)
		const p = priceOf(card.i, v)
		return `<li><a class="item" href="${href ?? `#/card/${lang}/${encodeURIComponent(card.i)}`}">
			${thumb(card, lang)}
			<div><b>${esc(card.n)}</b>
				<div class="sub"><span class="flag">${lang.toUpperCase()}</span> ${esc(setName(s, lang))} · ${esc(card.l)}${s.t ? '/' + s.t : ''}${variant ? ' · ' + esc(VARIANT_LABEL[variant] ?? variant) : ''}</div>${extra}</div>
			<div class="price">${qty > 1 ? `<small>×${qty}</small>` : ''}${fmtEur(p.value != null ? p.value * (qty ?? 1) : null)}${p.source ? `<small>${p.source}</small>` : ''}${riskBadge(card.i, v)}</div>
		</a></li>`
	}

	// ---------- vues ----------
	async function viewSearch() {
		await loadCatalog(state.lang, (n) => { const m = $('#boot-msg'); if (m) m.textContent = `Catalogue ${LANGS[state.lang].toLowerCase()} : ${bytes(n)} reçus` })
		const cards = db.catalogs[state.lang]
		view.innerHTML = `
			<section class="hero">
				<h1>Retrouve n'importe quelle carte</h1>
				<p>${cards.length.toLocaleString('fr-FR')} cartes en ${LANGS[state.lang].toLowerCase()}, avec leur cote et leur tendance.</p>
				<label class="searchbox"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
				<input id="q" type="search" placeholder="Nom, extension ou numéro (ex. 6/165)" autocomplete="off" value="${esc(state.query)}" aria-label="Rechercher une carte"></label>
			</section>
			<div id="results"></div>`
		const q = $('#q')
		const render = () => {
			state.query = q.value
			const box = $('#results')
			if (!q.value.trim()) { box.innerHTML = homeLists(); return }
			const res = searchCards(state.lang, q.value)
			box.innerHTML = res.length
				? `<p class="muted small">${res.length === 60 ? '60 premiers résultats' : res.length + ' résultat' + (res.length > 1 ? 's' : '')}</p><ul class="list">${res.map((c) => cardRow(c, state.lang)).join('')}</ul>`
				: `<p class="empty">Aucune carte trouvée. Essaie un autre nom ou change de langue en haut.</p>`
		}
		let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 120) })
		render()
		if (!state.query) q.focus({ preventScroll: true })
	}

	function homeLists() {
		const cards = db.catalogs[state.lang]
		const scored = []
		for (const c of cards) {
			const v = defaultVariant(c); const t = trendOf(c.i, v); const p = priceOf(c.i, v).value
			if (t && p >= 20) scored.push([c, v, t, p])
		}
		const risky = [...scored].sort((a, b) => b[2].down - a[2].down).slice(0, 6)
		const rising = [...scored].sort((a, b) => b[2].up - a[2].up).slice(0, 6)
		const pricey = [...scored].sort((a, b) => b[3] - a[3]).slice(0, 6)
		const block = (title, list, kind) => list.length ? `<h2>${title}</h2><ul class="list">${list.map(([c, v, t]) =>
			cardRow(c, state.lang, { extra: `<div class="sub" style="white-space:normal">${kind === 'down' ? `Baisse > 10 % en 30 j : <b style="display:inline;color:var(--down)">${pct(t.down)}</b>` : kind === 'up' ? `Hausse > 10 % en 30 j : <b style="display:inline;color:var(--up)">${pct(t.up)}</b>` : ''}</div>` })).join('')}</ul>` : ''
		return `
			<div class="quick">
				<a href="#/scan"><b>Scanner</b><span class="muted small">Cadre une carte, elle est reconnue et cotée</span></a>
				<a href="#/binders"><b>Classeurs</b><span class="muted small">Range ta collection et suis sa valeur</span></a>
			</div>
			${block('Risque de décote le plus élevé (cartes à plus de 20 €)', risky, 'down')}
			${block('Hausse la plus probable', rising, 'up')}
			${block('Les plus chères', pricey, '')}
			<p class="muted small">Prix : Cardmarket quand il est disponible, sinon TCGplayer converti au taux BCE du ${esc(db.meta.rateDate ?? '')}.</p>`
	}

	async function viewCard(lang, id) {
		await loadCatalog(lang)
		const card = findCard(lang, id)
		if (!card) { view.innerHTML = `<p class="empty">Carte introuvable.</p>`; return }
		const s = db.sets[card.s]
		const variants = variantsOf(card)
		let variant = defaultVariant(card)
		// Noms dans les autres langues déjà chargées
		const otherLang = s.rg === 'ja' ? null : lang === 'fr' ? 'en' : 'fr'
		view.innerHTML = `
			<div class="card-head">
				<img class="card-img" alt="${esc(card.n)}" src="${esc(imageUrl(card, lang, 'high'))}" data-fb>
				<div>
					<p class="muted small" style="margin:0"><span class="flag">${lang.toUpperCase()}</span> ${esc(setName(s, lang))}</p>
					<h1>${esc(card.n)}</h1>
					<p class="muted small" id="othername" style="margin:-8px 0 8px"></p>
					<dl class="facts">
						<dt>Numéro</dt><dd>${esc(card.l)}${s.t ? ' / ' + s.t : ''}${s.ab ? ' · ' + esc(s.ab) : ''}</dd>
						${card.r ? `<dt>Rareté</dt><dd>${esc(card.r)}</dd>` : ''}
						${s.d ? `<dt>Sortie</dt><dd>${esc(new Date(s.d).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</dd>` : ''}
						${card.il ? `<dt>Illustration</dt><dd>${esc(card.il)}</dd>` : ''}
						${card.rm ? `<dt>Régulation</dt><dd>${esc(card.rm)}</dd>` : ''}
					</dl>
				</div>
			</div>
			${variants.length > 1 ? `<div class="row" style="margin-top:14px" role="group" aria-label="Variante">${variants.map((v) => `<button class="chip" data-v="${esc(v)}">${esc(VARIANT_LABEL[v] ?? v)}</button>`).join('')}</div>` : ''}
			<div id="pricebox"></div>
			<h2>Historique</h2>
			<div class="ranges" role="group" aria-label="Période">${[['3 mois', 91], ['6 mois', 182], ['1 an', 365], ['Tout', 99999]].map(([l, d], i) => `<button class="chip" data-r="${d}" aria-pressed="${i === 2}">${l}</button>`).join('')}</div>
			<div class="panel"><svg class="chart" id="chart" role="img" aria-label="Historique du prix"></svg><p class="muted small" id="chart-note" style="margin:6px 0 0"></p></div>
			<div class="sticky-add"><button class="btn accent block" id="add">Ajouter au classeur</button></div>`
		let range = 365
		let hist = {}
		const renderPrice = () => {
			$$('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === variant)))
			const p = priceOf(card.i, variant), t = trendOf(card.i, variant), l = trendLabel(t)
			const m = db.trendMeta
			$('#pricebox').innerHTML = `
				<h2>Cote</h2>
				<div class="prices">
					<div class="panel"><span class="muted small">Valeur estimée</span><div class="bigprice">${fmtEur(p.value)}</div>
						<p class="muted">${p.source === 'Cardmarket' ? 'Tendance Cardmarket' : p.source === 'TCGplayer' ? 'Prix TCGplayer converti' : 'Pas de prix connu'}</p></div>
					${p.cm ? `<div class="panel"><span class="muted small">Cardmarket (Europe)</span><p>Tendance <b>${fmtEur(p.cm.trend)}</b></p><p>Moyenne 7 j ${fmtEur(p.cm.avg7)} · 30 j ${fmtEur(p.cm.avg30)}</p><p>Dès ${fmtEur(p.cm.low)}</p></div>` : ''}
					${p.usd != null ? `<div class="panel"><span class="muted small">TCGplayer (États-Unis)</span><p>Marché <b>${fmtUsd(p.usd)}</b> ≈ ${fmtEur(p.usdAsEur)}</p><p class="muted">Relevé du ${fmtDay(p.usdDay)}</p></div>` : ''}
				</div>
				<h2>Tendance sur 30 jours</h2>
				${t ? `<div class="panel">
					<p style="margin:0 0 8px;font-weight:700" class="${l.cls}">${esc(l.text)}</p>
					<div class="trend">
						<div><span class="small">Baisse de plus de 10 %</span><div class="gauge"><i style="width:${Math.min(100, t.down * 100 / 0.4)}%;background:var(--down)"></i></div><b>${pct(t.down)}</b> <span class="muted small">(moyenne ${pct(m?.metrics?.down?.base_rate_test)})</span></div>
						<div><span class="small">Hausse de plus de 10 %</span><div class="gauge"><i style="width:${Math.min(100, t.up * 100 / 0.6)}%;background:var(--up)"></i></div><b>${pct(t.up)}</b> <span class="muted small">(moyenne ${pct(m?.metrics?.up?.base_rate_test)})</span></div>
					</div>
					${t.reasons.length ? `<ul class="reasons">${t.reasons.map((r) => `<li>${esc(REASONS[r] ?? r)}</li>`).join('')}</ul>` : ''}
					<details style="margin-top:10px"><summary class="small">Fiabilité du modèle</summary><p class="small muted">Testé sur toute l'année 2026 sans l'avoir vue à l'entraînement : parmi les 10 % de cartes jugées les plus à risque, ${pct(m?.metrics?.down?.top_decile_observed_rate)} ont réellement perdu plus de 10 % en 4 semaines, contre ${pct(m?.metrics?.down?.base_rate_test)} en moyenne. Indication statistique, pas un conseil d'investissement.</p></details>
				</div>` : `<p class="muted">Pas assez d'historique (ou carte à moins de 1 $) pour estimer une tendance.</p>`}`
		}
		const renderChart = () => {
			const h = hist[variant] ?? Object.values(hist)[0] ?? {}
			const useEur = (h.eur?.length ?? 0) >= 8
			const series = useEur ? h.eur : (h.usd ?? [])
			const last = series.length ? series[series.length - 1][0] : 0
			let vis = series.filter((p) => p[0] >= last - range)
			// Point d'ancrage au début de la période pour une courbe continue
			const before = series.filter((p) => p[0] < last - range).pop()
			if (before && range < 99999) vis = [[last - range, before[1]], ...vis]
			drawChart($('#chart'), vis, { currency: useEur ? 'EUR' : 'USD', fmt: (x) => (useEur ? fmtEur(x) : fmtUsd(x)).replace(/\s/g, '\u202f') })
			$('#chart-note').textContent = series.length
				? `${useEur ? 'Tendance Cardmarket en euros' : 'Prix de marché TCGplayer en dollars'} · ${vis.length} relevés · source : ${useEur ? 'archive Cardmarket du projet' : 'Rarebox Price History (TCGplayer via TCGCSV)'}`
				: "Pas d'historique pour cette carte."
		}
		$$('[data-v]').forEach((b) => b.addEventListener('click', () => { variant = b.dataset.v; renderPrice(); renderChart() }))
		$$('[data-r]').forEach((b) => b.addEventListener('click', () => { range = Number(b.dataset.r); $$('[data-r]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderChart() }))
		$('#add').addEventListener('click', () => addSheet(card, lang, variant))
		renderPrice()
		// Nom dans l'autre langue (catalogue chargé en arrière-plan)
		if (otherLang) loadCatalog(otherLang).then(() => {
			const n = findCard(otherLang, card.i)?.n
			const el = $('#othername'); if (el && n && n !== card.n) el.textContent = `${otherLang.toUpperCase()} : ${n}`
		}).catch(() => {})
		hist = await historyOf(card)
		renderChart()
		const ro = new ResizeObserver(() => renderChart()); ro.observe($('#chart'))
		state.cleanup = () => ro.disconnect()
	}

	async function addSheet(card, lang, variant, qty = 1) {
		const binders = await store.ensureDefault()
		const last = settings.get('lastBinder', binders[0].id)
		const sheet = $('#sheet')
		const variants = variantsOf(card)
		sheet.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="sh-t">
			<h2 id="sh-t" style="margin-top:0">Ajouter ${esc(card.n)}</h2>
			<label for="sh-b">Classeur</label>
			<select id="sh-b">${binders.map((b) => `<option value="${esc(b.id)}" ${b.id === last ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="__new">+ Nouveau classeur…</option></select>
			<input id="sh-new" type="text" placeholder="Nom du nouveau classeur" hidden style="margin-top:8px">
			<label>Variante</label>
			<div class="row" id="sh-v">${variants.map((v) => `<button class="chip" data-v="${esc(v)}" aria-pressed="${v === variant}">${esc(VARIANT_LABEL[v] ?? v)}</button>`).join('')}</div>
			<label for="sh-c">État</label>
			<select id="sh-c">${CONDITIONS.map(([k, l]) => `<option value="${k}">${k} — ${l}</option>`).join('')}</select>
			<label>Quantité</label>
			<div class="stepper"><button id="sh-m" aria-label="Moins">−</button><span id="sh-q">${qty}</span><button id="sh-p" aria-label="Plus">+</button></div>
			<div class="row" style="margin-top:20px"><button class="btn" id="sh-x">Annuler</button><button class="btn primary" id="sh-ok" style="flex:1">Ajouter</button></div>
		</div>`
		sheet.hidden = false
		let v = variant
		$$('#sh-v [data-v]').forEach((b) => b.addEventListener('click', () => { v = b.dataset.v; $$('#sh-v [data-v]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))) }))
		$('#sh-b').addEventListener('change', (e) => { $('#sh-new').hidden = e.target.value !== '__new'; if (!$('#sh-new').hidden) $('#sh-new').focus() })
		$('#sh-m').onclick = () => { qty = Math.max(1, qty - 1); $('#sh-q').textContent = qty }
		$('#sh-p').onclick = () => { qty++; $('#sh-q').textContent = qty }
		const close = () => { sheet.hidden = true; sheet.innerHTML = '' }
		$('#sh-x').onclick = close
		sheet.onclick = (e) => { if (e.target === sheet) close() }
		$('#sh-ok').onclick = async () => {
			let bid = $('#sh-b').value
			if (bid === '__new') bid = (await store.create($('#sh-new').value.trim() || 'Nouveau classeur')).id
			await store.addItem(bid, { id: card.i, lang, variant: v, condition: $('#sh-c').value, qty })
			settings.set('lastBinder', bid)
			close(); toast(`${card.n} ajoutée`)
		}
	}

	async function binderStats(b) {
		let value = 0, prev = 0, count = 0, priced = 0
		for (const it of b.items) {
			await loadCatalog(it.lang)
			count += it.qty
			const p = priceOf(it.id, it.variant).value
			if (p == null) continue
			priced += it.qty
			value += p * it.qty
			const t = trendOf(it.id, it.variant)
			prev += (t ? p / Math.exp(t.r4w) : p) * it.qty
		}
		return { value, change: value - prev, count, priced }
	}

	async function viewBinders() {
		const binders = await store.ensureDefault()
		const stats = await Promise.all(binders.map(binderStats))
		const total = stats.reduce((a, s) => a + s.value, 0)
		view.innerHTML = `
			<h1>Mes classeurs</h1>
			<div class="kpis"><div><b>${fmtEur(total)}</b><span>Valeur totale</span></div><div><b>${stats.reduce((a, s) => a + s.count, 0)}</b><span>Cartes</span></div><div><b>${binders.length}</b><span>Classeurs</span></div></div>
			<ul class="list">${binders.map((b, i) => `<li><a class="item" href="#/binder/${encodeURIComponent(b.id)}" style="grid-template-columns:minmax(0,1fr) auto">
				<div><b>${esc(b.name)}</b><div class="sub">${stats[i].count} carte${stats[i].count > 1 ? 's' : ''}${stats[i].priced < stats[i].count ? ` · ${stats[i].count - stats[i].priced} sans prix` : ''}</div></div>
				<div class="price">${fmtEur(stats[i].value)}<small style="color:${stats[i].change >= 0 ? 'var(--up)' : 'var(--down)'}">${stats[i].change >= 0 ? '+' : ''}${fmtEur(stats[i].change)} sur 4 sem.</small></div></a></li>`).join('')}</ul>
			<form id="nb" class="row"><input id="nb-name" type="text" placeholder="Nom du classeur (ex. Classeur 151)" style="flex:1" aria-label="Nom du nouveau classeur"><button class="btn primary">Créer</button></form>`
		$('#nb').addEventListener('submit', async (e) => {
			e.preventDefault()
			const name = $('#nb-name').value.trim(); if (!name) return
			const b = await store.create(name); location.hash = `#/binder/${encodeURIComponent(b.id)}`
		})
	}

	async function viewBinder(id) {
		const b = await store.binder(id)
		if (!b) { location.hash = '#/binders'; return }
		for (const l of new Set(b.items.map((i) => i.lang))) await loadCatalog(l)
		const st = await binderStats(b)
		let sort = settings.get('binderSort', 'value')
		const render = () => {
			const rows = b.items.map((it) => ({ it, card: findCard(it.lang, it.id), p: priceOf(it.id, it.variant).value ?? -1, t: trendOf(it.id, it.variant) }))
				.filter((r) => r.card)
			const by = { value: (a, c) => c.p * c.it.qty - a.p * a.it.qty, name: (a, c) => a.card.n.localeCompare(c.card.n), added: (a, c) => c.it.addedAt - a.it.addedAt, risk: (a, c) => (c.t?.down ?? -1) - (a.t?.down ?? -1) }
			rows.sort(by[sort])
			$('#items').innerHTML = rows.length ? rows.map(({ it, card }) => `<div style="position:relative">${cardRow(card, it.lang, { variant: it.variant, qty: it.qty, extra: `<div class="sub">${esc(it.condition)}</div>` })}
				<div class="row" style="justify-content:flex-end;margin:4px 0 6px">
					<div class="stepper"><button data-dec="${esc(it.key)}" aria-label="Retirer un exemplaire">−</button><span>${it.qty}</span><button data-inc="${esc(it.key)}" aria-label="Ajouter un exemplaire">+</button></div>
				</div></div>`).join('') : `<p class="empty">Classeur vide. Scanne des cartes ou ajoute-les depuis la recherche.</p>`
			$$('[data-dec],[data-inc]').forEach((btn) => btn.addEventListener('click', async () => {
				const key = btn.dataset.dec ?? btn.dataset.inc
				const it = b.items.find((x) => x.key === key)
				it.qty += btn.dataset.inc ? 1 : -1
				if (it.qty <= 0) b.items = b.items.filter((x) => x !== it)
				await store.save(b); viewBinder(id)
			}))
		}
		view.innerHTML = `
			<p style="margin:0"><a href="#/binders" class="muted small">‹ Classeurs</a></p>
			<h1>${esc(b.name)}</h1>
			<div class="kpis"><div><b>${fmtEur(st.value)}</b><span>Valeur</span></div><div><b style="color:${st.change >= 0 ? 'var(--up)' : 'var(--down)'}">${st.change >= 0 ? '+' : ''}${fmtEur(st.change)}</b><span>Sur 4 semaines</span></div><div><b>${st.count}</b><span>Cartes</span></div></div>
			<div class="row"><label class="small" for="sort">Trier par</label><select id="sort" style="width:auto;min-height:40px">${[['value', 'Valeur'], ['name', 'Nom'], ['added', 'Ajout récent'], ['risk', 'Risque de baisse']].map(([k, l]) => `<option value="${k}" ${k === sort ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
			<ul class="list" id="items"></ul>
			<details class="panel" style="margin-top:16px"><summary>Gérer ce classeur</summary>
				<div class="row" style="margin-top:10px"><input id="rn" type="text" value="${esc(b.name)}" aria-label="Nouveau nom" style="flex:1"><button class="btn" id="rn-ok">Renommer</button></div>
				<button class="btn danger" id="del" style="margin-top:10px">Supprimer le classeur</button>
			</details>`
		$('#sort').addEventListener('change', (e) => { sort = e.target.value; settings.set('binderSort', sort); render() })
		$('#rn-ok').onclick = async () => { b.name = $('#rn').value.trim() || b.name; await store.save(b); toast('Classeur renommé'); viewBinder(id) }
		$('#del').onclick = async () => {
			const btn = $('#del')
			if (btn.dataset.confirm) { await store.remove(b.id); toast('Classeur supprimé'); location.hash = '#/binders'; return }
			btn.dataset.confirm = '1'; btn.textContent = `Confirmer la suppression (${b.items.length} lignes)`
		}
		render()
	}

	// ---------- scanner ----------
	async function viewScan() {
		view.innerHTML = `
			<h1>Scanner</h1>
			<div class="cam" id="cam">
				<video playsinline muted autoplay></video>
				<div class="guide" id="guide" aria-hidden="true"></div>
				<span class="status" id="st" hidden></span>
			</div>
			<p class="muted small" style="text-align:center;margin:8px 0 0">Cadre la carte entière dans le gabarit, bien à plat et sans reflet</p>
			<div class="cam-controls">
				<button class="btn" id="torch" hidden aria-pressed="false">Lampe</button>
				<button class="shutter" id="shoot" aria-label="Scanner la carte"></button>
				<label class="btn" for="photo">Photo</label>
				<input id="photo" type="file" accept="image/*" capture="environment" hidden>
			</div>
			<div class="row" style="justify-content:center" role="group" aria-label="Langue de la carte">
				<span class="small muted">Carte en</span>${Object.entries(LANGS).map(([k, l]) => `<button class="chip" data-sl="${k}" aria-pressed="${k === state.lang}">${l}</button>`).join('')}
			</div>
			<div class="session" id="session"></div>`
		const status = (msg) => { const s = $('#st'); if (!s) return; s.hidden = !msg; s.textContent = msg }
		$$('[data-sl]').forEach((b) => b.addEventListener('click', () => { setLang(b.dataset.sl); $$('[data-sl]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))) }))
		renderSession()

		// Catalogues des trois langues + index de reconnaissance
		if (!state.scanIndex) {
			status('Préparation du catalogue…')
			for (const l of ['fr', 'en', 'ja']) await loadCatalog(l, (n) => status(`Catalogue ${l.toUpperCase()} : ${bytes(n)}`))
			state.scanIndex = buildScanIndex(db.sets, db.catalogs)
		}
		getOcr(status).catch((e) => status(e.message))
		const video = $('#cam video')
		try {
			state.stream = await startCamera(video)
			status('')
			const torchBtn = $('#torch')
			if (state.stream.getVideoTracks()[0]?.getCapabilities?.().torch) {
				torchBtn.hidden = false
				torchBtn.onclick = async () => { const on = torchBtn.getAttribute('aria-pressed') !== 'true'; await setTorch(state.stream, on); torchBtn.setAttribute('aria-pressed', String(on)) }
			}
		} catch (e) {
			status('Caméra indisponible : utilise le bouton Photo')
			$('#shoot').disabled = true
		}
		$('#shoot').addEventListener('click', async () => {
			if (!video.videoWidth) return
			const crop = cropToGuide(video, video.videoWidth, video.videoHeight, $('#cam'), $('#guide'))
			await processCrop(crop, status)
		})
		$('#photo').addEventListener('change', async (e) => {
			const f = e.target.files?.[0]; if (!f) return
			const img = new Image(); img.src = URL.createObjectURL(f)
			await img.decode()
			await processCrop(cropPhoto(img), status)
			URL.revokeObjectURL(img.src); e.target.value = ''
		})
		state.cleanup = () => { stopCamera(state.stream); state.stream = null }
	}

	async function processCrop(crop, status) {
		$('#shoot').disabled = true
		try {
			const t = document.createElement('canvas'); t.width = 126; t.height = 176
			t.getContext('2d').drawImage(crop, 0, 0, 126, 176)
			const r = await readCard(crop, state.lang, state.scanIndex, status)
			ads.recordScan()
			state.session.unshift({ uid: Date.now() + Math.random(), thumb: t.toDataURL('image/jpeg', 0.7), ...r, chosen: 0 })
			renderSession()
			toast(r.results.length ? `Reconnue : ${r.results[0].card.n}` : 'Carte non reconnue, réessaie ou choisis-la à la main')
		} catch (e) {
			console.error(e); status('Erreur de lecture : ' + e.message)
		} finally {
			const b = $('#shoot'); if (b) b.disabled = !state.stream
		}
	}

	function renderSession() {
		const box = $('#session'); if (!box) return
		if (!state.session.length) { box.innerHTML = `<p class="empty small">Les cartes scannées s'affichent ici. Tu pourras corriger la reconnaissance puis tout ajouter d'un coup.</p>`; return }
		box.innerHTML = `
			<h2>Session : ${state.session.length} carte${state.session.length > 1 ? 's' : ''}</h2>
			<ul class="list">${state.session.map((s) => {
				const r = s.results[s.chosen]
				return `<li class="panel" style="padding:10px">
					<div style="display:grid;grid-template-columns:52px minmax(0,1fr) auto;gap:12px;align-items:center">
						<img class="thumb" src="${s.thumb}" alt="Photo scannée">
						<div>${r ? `<b>${esc(r.card.n)}</b><div class="sub muted small"><span class="flag">${r.lang.toUpperCase()}</span> ${esc(setName(db.sets[r.card.s], r.lang))} · ${esc(r.card.l)}</div>` : '<b>Non reconnue</b>'}
							<div class="ocr-raw">Lu : ${esc(s.bottom || '—')} · ${esc(s.name || '—')}</div></div>
						<div class="price">${r ? fmtEur(priceOf(r.card.i, defaultVariant(r.card)).value) : ''}</div>
					</div>
					${s.results.length > 1 ? `<div class="alts"><span class="small muted">Autres :</span>${s.results.map((x, i) => i === s.chosen ? '' : `<button class="chip" data-pick="${s.uid}:${i}">${esc(x.card.n)} · ${esc(x.card.l)} <span class="flag">${x.lang.toUpperCase()}</span></button>`).join('')}</div>` : ''}
					<div class="row" style="margin-top:8px">${r ? `<a class="btn" href="#/card/${r.lang}/${encodeURIComponent(r.card.i)}">Voir</a>` : ''}<button class="btn danger" data-drop="${s.uid}">Retirer</button></div>
				</li>`
			}).join('')}</ul>
			<div class="row"><button class="btn primary" id="sess-add" style="flex:1">Ajouter les cartes reconnues au classeur</button><button class="btn" id="sess-end">Terminer</button></div>`
		$$('[data-pick]').forEach((b) => b.addEventListener('click', () => {
			const [uid, i] = b.dataset.pick.split(':'); const s = state.session.find((x) => String(x.uid) === uid); s.chosen = Number(i); renderSession()
		}))
		$$('[data-drop]').forEach((b) => b.addEventListener('click', () => { state.session = state.session.filter((x) => String(x.uid) !== b.dataset.drop); renderSession() }))
		$('#sess-add').onclick = async () => {
			const binders = await store.ensureDefault()
			const bid = settings.get('lastBinder', binders[0].id)
			const target = binders.find((b) => b.id === bid) ?? binders[0]
			let n = 0
			for (const s of state.session) {
				const r = s.results[s.chosen]; if (!r) continue
				await store.addItem(target.id, { id: r.card.i, lang: r.lang, variant: defaultVariant(r.card), condition: 'NM', qty: 1 }); n++
			}
			toast(`${n} carte${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''} à « ${target.name} »`)
			await endSession()
		}
		$('#sess-end').onclick = endSession
	}

	// Fin de session = pause naturelle : c'est le seul moment où une publicité peut apparaître
	async function endSession() {
		state.session = []
		renderSession()
		await ads.atNaturalBreak()
	}

	// ---------- réglages ----------
	async function viewSettings() {
		const m = db.trendMeta?.metrics
		view.innerHTML = `<div class="settings">
			<h1>Réglages</h1>
			<section class="panel">
				<h2>Publicité</h2>
				${ads.premium
					? `<p>Version sans publicité active. Merci !</p><button class="btn" id="unbuy">Réactiver les pubs (test)</button>`
					: `<p>Une publicité, que l'on peut passer après ${CONFIG.adSkipSeconds} s, s'affiche au plus toutes les ${CONFIG.adEveryScans} cartes scannées, à la fin d'une session de scan.</p>
						<p class="muted small">Prochaine possible dans ${Math.max(0, CONFIG.adEveryScans - ads.sinceLast)} scan(s) · ${ads.totalScans} scans au total</p>
						<button class="btn accent block" id="buy">Supprimer les publicités pour toujours : ${CONFIG.premiumPrice}</button>
						<p class="muted small">Prototype web : l'achat est simulé. Dans l'appli Android, il passera par Google Play et sera restauré sur un nouveau téléphone.</p>`}
			</section>
			<section class="panel">
				<h2>Sauvegarde et compte</h2>
				<p>Tes classeurs sont enregistrés sur ce téléphone. La connexion avec un compte Google, pour les retrouver sur un nouvel appareil, arrive avec l'appli Android. En attendant, exporte-les :</p>
				<div class="row"><button class="btn" id="exp">Exporter (fichier)</button><button class="btn" id="copy">Copier</button><label class="btn" for="imp-file">Importer un fichier</label><input type="file" id="imp-file" accept="application/json,.json" hidden></div>
				<details style="margin-top:10px"><summary class="small">Coller une sauvegarde</summary><textarea id="imp-text" aria-label="Sauvegarde à importer"></textarea><button class="btn" id="imp-go" style="margin-top:8px">Importer le texte</button></details>
			</section>
			<section class="panel">
				<h2>Données</h2>
				<p class="small">Prix TCGplayer : relevé du ${esc(db.meta.usdUpdated ?? '—')} · Cardmarket : ${esc(db.meta.eurUpdated ?? 'pas encore relevé (premier relevé au prochain job de nuit)')} · 1 € = ${db.meta.usdPerEur} $ (BCE, ${esc(db.meta.rateDate)}).</p>
				${m ? `<p class="small">Modèle de tendance testé sur 2026 (${db.trendMeta.test_rows.toLocaleString('fr-FR')} observations) : AUC ${m.down.auc_test} pour la baisse, ${m.up.auc_test} pour la hausse. Les 10 % de cartes jugées les plus à risque ont baissé de plus de 10 % dans ${pct(m.down.top_decile_observed_rate)} des cas, contre ${pct(m.down.base_rate_test)} en moyenne.</p>` : ''}
				<p class="small muted">Sources : catalogue <a href="https://www.tcgdex.dev">TCGdex</a> ; prix historiques <a href="https://github.com/novaoc/rarebox-price-history">Rarebox Price History</a>, construits à partir des données TCGplayer via <a href="https://tcgcsv.com">TCGCSV</a> ; guide de prix Cardmarket ; taux BCE. Appli non officielle, sans lien avec Nintendo, Creatures, GAME FREAK ou The Pokémon Company. Les cotes et tendances sont indicatives.</p>
			</section>
			<section class="panel">
				<h2>Réinitialiser</h2>
				<button class="btn danger" id="wipe">Effacer tous les classeurs de ce téléphone</button>
			</section></div>`
		$('#buy')?.addEventListener('click', async () => {
			const sheet = $('#sheet')
			sheet.innerHTML = `<div role="dialog" aria-modal="true"><h2 style="margin-top:0">Supprimer les publicités</h2><p>Achat unique de ${CONFIG.premiumPrice}, valable à vie.</p><p class="muted small">Simulation : aucun paiement n'est effectué dans ce prototype.</p><div class="row"><button class="btn" id="b-x">Annuler</button><button class="btn accent" id="b-ok" style="flex:1">Simuler l'achat</button></div></div>`
			sheet.hidden = false
			$('#b-x').onclick = () => { sheet.hidden = true }
			$('#b-ok').onclick = async () => { await ads.buyPremium(); sheet.hidden = true; toast('Publicités supprimées'); viewSettings() }
		})
		$('#unbuy')?.addEventListener('click', () => { ads.resetPremium(); viewSettings() })
		$('#exp').onclick = async () => {
			const blob = new Blob([await store.exportAll()], { type: 'application/json' })
			const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `classeur-tcg-${new Date().toLocaleDateString('fr-CA')}.json`; a.click()
			setTimeout(() => URL.revokeObjectURL(a.href), 2000)
		}
		$('#copy').onclick = async () => { try { await navigator.clipboard.writeText(await store.exportAll()); toast('Sauvegarde copiée') } catch { toast('Copie refusée par le navigateur') } }
		const doImport = async (text) => { try { const n = await store.importAll(text); toast(`${n} classeur(s) importé(s)`) } catch (e) { toast('Import impossible : ' + e.message) } }
		$('#imp-file').onchange = async (e) => { const f = e.target.files?.[0]; if (f) await doImport(await f.text()) }
		$('#imp-go').onclick = () => doImport($('#imp-text').value)
		$('#wipe').onclick = async () => {
			const btn = $('#wipe')
			if (!btn.dataset.confirm) { btn.dataset.confirm = '1'; btn.textContent = 'Confirmer : tout effacer'; return }
			for (const b of await store.binders()) await store.remove(b.id)
			toast('Classeurs effacés'); viewSettings()
		}
	}

	// ---------- routeur ----------
	async function route() {
		state.cleanup?.(); state.cleanup = null
		// Quitter le scanner avec une session en cours compte aussi comme une pause naturelle
		if (state.session.length && !location.hash.startsWith('#/scan')) { state.session = []; await ads.atNaturalBreak() }
		const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
		const tab = { '': 'search', card: 'search', scan: 'scan', binders: 'binders', binder: 'binders', settings: 'settings' }[parts[0]] ?? 'search'
		$$('.tabs a').forEach((a) => { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current') })
		try {
			if (parts[0] === 'card') await viewCard(parts[1], parts[2])
			else if (parts[0] === 'scan') await viewScan()
			else if (parts[0] === 'binders') await viewBinders()
			else if (parts[0] === 'binder') await viewBinder(parts[1])
			else if (parts[0] === 'settings') await viewSettings()
			else await viewSearch()
		} catch (e) {
			console.error(e)
			view.innerHTML = `<p class="empty">Erreur : ${esc(e.message)}</p>`
		}
		if (parts[0] !== '' && parts[0] !== undefined) window.scrollTo(0, 0)
	}

	$$('.langs button').forEach((b) => b.addEventListener('click', async () => {
		setLang(b.dataset.lang)
		if (!location.hash || location.hash === '#/' ) route()
		else if (location.hash.startsWith('#/scan')) $$('[data-sl]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.sl === state.lang)))
		else location.hash = '#/'
	}))
	window.addEventListener('hashchange', route)

	setLang(state.lang)
	loadCore().then(route).catch((e) => { $('#boot-msg').textContent = 'Impossible de charger les données : ' + e.message })
	if ('serviceWorker' in navigator && location.protocol === 'https:' && !CONFIG.native) navigator.serviceWorker.register('sw.js').catch(() => {})
	window.__app = { state, db, store, ads }
}
