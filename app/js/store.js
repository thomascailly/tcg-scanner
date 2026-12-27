// Stockage des classeurs et des réglages.
//
// Tout passe par ce module : le reste de l'appli ne sait pas où vivent les données.
// Aujourd'hui : IndexedDB sur le téléphone. Demain : la même interface, synchronisée avec un compte
// (voir sync-firebase.js) pour retrouver ses classeurs en changeant de téléphone.

const DB_NAME = 'classeur-tcg'
const VERSION = 1
let dbp = null
let memory = { binders: new Map() }   // repli si IndexedDB est indisponible (navigation privée…)

function open() {
	if (dbp) return dbp
	dbp = new Promise((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, VERSION)
			req.onupgradeneeded = () => {
				const d = req.result
				if (!d.objectStoreNames.contains('binders')) d.createObjectStore('binders', { keyPath: 'id' })
			}
			req.onsuccess = () => resolve(req.result)
			req.onerror = () => resolve(null)
		} catch { resolve(null) }
	})
	return dbp
}

async function tx(mode, fn) {
	const d = await open()
	if (!d) return fn(null)
	return new Promise((resolve, reject) => {
		const t = d.transaction('binders', mode)
		const st = t.objectStore('binders')
		let result
		Promise.resolve(fn(st)).then((r) => { result = r })
		t.oncomplete = () => resolve(result)
		t.onerror = () => reject(t.error)
	})
}
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

const listeners = new Set()
function migrate(it) {
	it.game ??= 'pokemon'
	if (!it.key.startsWith(it.game + '|')) it.key = it.game + '|' + it.key
}
const emit = () => listeners.forEach((f) => f())

export const store = {
	onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },

	async binders() {
		const list = await tx('readonly', (st) => (st ? reqP(st.getAll()) : [...memory.binders.values()]))
		// Binders saved before Magic and Yu-Gi-Oh were added only held Pokémon cards
		for (const b of list) b.items.forEach(migrate)
		return list.sort((a, b) => a.createdAt - b.createdAt)
	},
	async binder(id) {
		const b = await tx('readonly', (st) => (st ? reqP(st.get(id)) : memory.binders.get(id)))
		if (b) b.items.forEach(migrate)
		return b
	},
	async save(binder) {
		binder.updatedAt = Date.now()
		await tx('readwrite', (st) => (st ? reqP(st.put(binder)) : memory.binders.set(binder.id, binder)))
		emit(); sync.schedulePush()
		return binder
	},
	async remove(id) {
		await tx('readwrite', (st) => (st ? reqP(st.delete(id)) : memory.binders.delete(id)))
		emit(); sync.schedulePush()
	},
	async create(name) {
		return this.save({ id: crypto.randomUUID?.() ?? String(Date.now()), name, createdAt: Date.now(), items: [] })
	},
	async ensureDefault(name = 'Ma collection') {
		const list = await this.binders()
		return list.length ? list : [await this.create(name)]
	},
	/** Ajoute une carte (ou augmente la quantité si elle y est déjà avec la même langue, variante et état). */
	async addItem(binderId, item) {
		const b = await this.binder(binderId)
		item.game ??= 'pokemon'
		const key = `${item.game}|${item.lang}|${item.id}|${item.variant}|${item.condition}`
		const found = b.items.find((x) => x.key === key)
		if (found) found.qty += item.qty
		else b.items.push({ key, ...item, addedAt: Date.now() })
		await this.save(b)
		return key
	},
	/** Removes one copy (used by the scanner's "undo"). */
	async removeOne(binderId, key) {
		const b = await this.binder(binderId)
		const it = b?.items.find((x) => x.key === key)
		if (!it) return
		it.qty -= 1
		if (it.qty <= 0) b.items = b.items.filter((x) => x !== it)
		await this.save(b)
	},

	/** Export complet, pour sauvegarder ou changer de téléphone sans compte. */
	async exportAll() {
		return JSON.stringify({ app: 'classeur-tcg', version: 1, exportedAt: new Date().toISOString(), binders: await this.binders() })
	},
	async importAll(text, { replace = false } = {}) {
		const data = JSON.parse(text)
		if (data.app !== 'classeur-tcg' || !Array.isArray(data.binders)) throw new Error('Fichier non reconnu')
		if (replace) for (const b of await this.binders()) await this.remove(b.id)
		for (const b of data.binders) {
			if (!b.id || !Array.isArray(b.items)) continue
			await this.save({ ...b, items: b.items.filter((i) => i.id && i.lang && i.qty > 0).map((i) => ({ game: 'pokemon', ...i })) })
		}
		return data.binders.length
	},
}

// Réglages légers (langue, compteurs) : localStorage suffit
// The camera zoom setting was removed: forget a value saved by an earlier version
try { localStorage.removeItem('ct.zoom') } catch { /* stockage désactivé */ }

export const settings = {
	get(k, def) { try { const v = localStorage.getItem('ct.' + k); return v == null ? def : JSON.parse(v) } catch { return def } },
	set(k, v) { try { localStorage.setItem('ct.' + k, JSON.stringify(v)) } catch { /* stockage plein ou désactivé */ } },
}

/**
 * Scanner basket: scanned cards wait here until the user puts them in their collections.
 * Kept in localStorage so a closed tab or a phone call does not lose them.
 * Item: { uid, game, lang, id, variant, condition, qty, binderId, at }
 */
const cartListeners = new Set()
export const cart = {
	list() { return settings.get('cart', []) },
	count() { return this.list().reduce((a, x) => a + (x.qty ?? 1), 0) },
	onChange(fn) { cartListeners.add(fn); return () => cartListeners.delete(fn) },
	_save(list) { settings.set('cart', list); cartListeners.forEach((f) => f(list)) },
	add(item) {
		const it = { uid: crypto.randomUUID?.() ?? String(Date.now() + Math.random()), condition: 'NM', qty: 1, binderId: null, at: Date.now(), ...item }
		this._save([it, ...this.list()])
		return it
	},
	update(uid, patch) { this._save(this.list().map((x) => (x.uid === uid ? { ...x, ...patch } : x))) },
	setAllBinders(binderId) { this._save(this.list().map((x) => ({ ...x, binderId }))) },
	remove(uid) { this._save(this.list().filter((x) => x.uid !== uid)) },
	clear() { this._save([]) },
	/** Puts every card in its collection, then empties the basket. Returns the number of cards added. */
	async commit() {
		let n = 0
		for (const it of this.list()) {
			if (!it.binderId) continue
			await store.addItem(it.binderId, { game: it.game, id: it.id, lang: it.lang, variant: it.variant, condition: it.condition, qty: it.qty })
			n += it.qty
		}
		this._save(this.list().filter((x) => !x.binderId))
		return n
	},
}

/** Profile shown on the Profile page. The name is local until accounts arrive (see sync). */
export const profile = {
	name() { return settings.get('profileName', '') },
	setName(n) { settings.set('profileName', String(n ?? '').trim().slice(0, 40)) },
}

/**
 * Synchronisation avec un compte.
 * Interface attendue d'un adaptateur : { name, signIn(), signOut(), user(), push(binders), pull() -> binders }
 * Tant qu'aucun adaptateur n'est branché, rien ne sort du téléphone.
 */
export const sync = {
	adapter: null,
	timer: null,
	use(adapter) { this.adapter = adapter },
	schedulePush() {
		if (!this.adapter?.user?.()) return
		clearTimeout(this.timer)
		this.timer = setTimeout(async () => { this.adapter.push(await store.binders()).catch(console.warn) }, 2000)
	},
	async pullAndMerge() {
		if (!this.adapter?.user?.()) return
		const remote = await this.adapter.pull()
		for (const b of remote ?? []) {
			const local = await store.binder(b.id)
			if (!local || (b.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
				await tx('readwrite', (st) => (st ? reqP(st.put(b)) : memory.binders.set(b.id, b)))
			}
		}
		emit()
	},
}
