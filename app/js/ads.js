// Publicité et achat « sans pub ».
//
// Règle produit : une publicité au plus toutes les 30 cartes scannées, affichée seulement à une
// pause naturelle (fin d'une session de scan), jamais entre l'appui sur « scanner » et le résultat,
// pour respecter la politique Google Play sur les interstitiels inattendus.
//
// Sur le web, la publicité et l'achat sont simulés. Dans l'appli Android (Capacitor), brancher :
//  - @capacitor-community/admob   -> AdMob.prepareInterstitial / showInterstitial (+ consentement UMP)
//  - un plugin Google Play Billing (ex. cordova-plugin-purchase ou RevenueCat) pour le produit
//    non consommable « remove_ads » à 5 €, vérifié au démarrage (restauré automatiquement par Google).
import { CONFIG } from './config.js'
import { settings } from './store.js'

const $ad = () => document.getElementById('ad')

export const ads = {
	get premium() { return settings.get('premium', false) },
	get sinceLast() { return settings.get('scansSinceAd', 0) },
	get totalScans() { return settings.get('scansTotal', 0) },

	recordScan() {
		settings.set('scansSinceAd', this.sinceLast + 1)
		settings.set('scansTotal', this.totalScans + 1)
		// Dans l'appli native : précharger l'annonce un peu avant le seuil (ex. au 25e scan)
	},

	/** À appeler aux pauses naturelles. Renvoie une promesse résolue quand l'écran est libre. */
	async atNaturalBreak() {
		if (this.premium || this.sinceLast < CONFIG.adEveryScans) return false
		settings.set('scansSinceAd', 0)
		if (CONFIG.native && window.Capacitor?.Plugins?.AdMob) {
			const { AdMob } = window.Capacitor.Plugins
			try { await AdMob.prepareInterstitial({ adId: 'ca-app-pub-xxxxxxxx/yyyyyyyy' }); await AdMob.showInterstitial() } catch (e) { console.warn(e) }
			return true
		}
		await showSimulatedAd()
		return true
	},

	async buyPremium() {
		if (CONFIG.native) {
			// TODO appli Android : lancer l'achat Google Play du produit « remove_ads » puis l'acquitter.
			throw new Error('Achat natif pas encore branché')
		}
		settings.set('premium', true)
	},
	resetPremium() { settings.set('premium', false) },
}

function showSimulatedAd() {
	return new Promise((resolve) => {
		const el = $ad()
		let left = CONFIG.adSkipSeconds
		el.innerHTML = `
			<button class="btn skip" disabled>Passer dans ${left} s</button>
			<div class="creative"><div>Ton annonce ici<br><small style="font-size:15px;font-weight:600">Publicité simulée (prototype)</small></div></div>
			<p class="small" style="text-align:center;color:#c9d2e6;margin:0">Une publicité toutes les ${CONFIG.adEveryScans} cartes scannées. Supprime-les définitivement pour ${CONFIG.premiumPrice} dans Réglages.</p>`
		el.hidden = false
		const btn = el.querySelector('.skip')
		btn.focus()
		const timer = setInterval(() => {
			left--
			if (left > 0) { btn.textContent = `Passer dans ${left} s`; return }
			clearInterval(timer)
			btn.disabled = false; btn.textContent = 'Passer ›'; btn.focus()
		}, 1000)
		btn.onclick = () => { el.hidden = true; el.innerHTML = ''; resolve() }
	})
}
