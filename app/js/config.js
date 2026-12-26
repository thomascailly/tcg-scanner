// Réglages globaux. Dans l'appli Android (Capacitor), les données ne sont pas embarquées dans l'APK :
// elles sont téléchargées depuis le site GitHub Pages, puis gardées en cache.
const native = !!window.Capacitor?.isNativePlatform?.()

export const CONFIG = {
	appName: 'Classeur TCG',
	// À remplacer par l'adresse GitHub Pages du dépôt une fois en ligne
	remoteData: 'https://thomascailly.github.io/tcg-scanner/data/',
	dataBase: native ? 'https://thomascailly.github.io/tcg-scanner/data/' : './data/',
	images: 'https://assets.tcgdex.net',
	adEveryScans: 30,      // une publicité au plus toutes les 30 cartes scannées…
	adSkipSeconds: 5,      // …que l'on peut passer après 5 secondes (simulation web)
	premiumPrice: '5,00 €',
	ocrGzip: true,         // modèle OCR compressé (eng.traineddata.gz)
	native,
}
