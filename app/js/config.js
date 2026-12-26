// Global settings. In the Android app (Capacitor), data is not bundled in the APK:
// it is downloaded from the GitHub Pages site, then cached.
const native = !!window.Capacitor?.isNativePlatform?.()
const REMOTE = 'https://thomascailly.github.io/tcg-scanner/data/'

export const CONFIG = {
	remoteData: REMOTE,
	dataBase: native ? REMOTE : './data/',
	adEveryScans: 30,      // at most one ad every 30 scanned cards…
	adSkipSeconds: 5,      // …that can be skipped after 5 seconds (web simulation)
	premiumPrice: '5,00 €',
	ocrGzip: true,         // compressed OCR model (eng.traineddata.gz)
	native,
}
