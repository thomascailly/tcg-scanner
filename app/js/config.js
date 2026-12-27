// Global settings. In the Android app (Capacitor), data is not bundled in the APK:
// it is downloaded from the GitHub Pages site, then cached.
const native = !!window.Capacitor?.isNativePlatform?.()
const REMOTE = 'https://thomascailly.github.io/tcg-scanner/data/'

export const CONFIG = {
	remoteData: REMOTE,
	privacyUrl: 'https://thomascailly.github.io/tcg-scanner/privacy.html',
	dataBase: native ? REMOTE : './data/',
	adEveryScans: 30,      // at most one ad every 30 scanned cards…
	adSkipSeconds: 5,      // …that can be skipped after 5 seconds (web simulation)
	premiumPrice: '5,00 €',
	// OCR model: compressed on the web (eng.traineddata.gz). Android's packaging drops files ending in
	// .gz from the APK, so the Android project gets it uncompressed (scripts/prepare-android.mjs).
	ocrGzip: !native,
	native,
}
