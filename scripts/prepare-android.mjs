/**
 * Prepares the Android project (Capacitor) from the web app in app/: run it before each Android build.
 *
 *   npm run android            prepare, then open Android Studio
 *   npm run android:prepare    prepare only (what GitHub Actions does before building the APK)
 *
 * What it does, every time (safe to run again, your own changes in android/ are kept):
 *  1. removes app/data if it is the local link to build/data (≈200 MB): the APK downloads the data
 *     from the website instead, so prices update every night without a new APK;
 *  2. creates android/ the first time (npx cap add android), then copies app/ into it (npx cap sync);
 *  3. puts the OCR model in uncompressed (Android drops .gz files), adds the camera permission, the
 *     booster icon and the dark background;
 *  4. sets the version from package.json: "version": "1.2.3" → versionName 1.2.3, versionCode 10203.
 *     Raise the version before each Play Store upload (Google refuses the same versionCode twice).
 */
import { execSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { existsSync, lstatSync, rmSync, readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: 'inherit' })
const MAIN = join(ROOT, 'android', 'app', 'src', 'main')

// 1. No local data inside the APK
const link = join(ROOT, 'app', 'data')
let st = null
try { st = lstatSync(link) } catch { /* no local data: nothing to do */ }
if (st?.isSymbolicLink()) { rmSync(link); console.log('app/data (lien local) retiré : l\'APK télécharge les données depuis le site') }
else if (st) console.warn('Attention : app/data est un vrai dossier, il serait copié dans l\'APK. Supprime-le si ce n\'est pas voulu.')

// 2. Native project
if (!existsSync(join(ROOT, 'android'))) run('npx cap add android')
run('npx cap sync android')

//    The OCR model: Android's packaging leaves .gz files out of the APK (the reader then never loads
//    and the scanner waits forever), so it goes in uncompressed; the APK is zipped anyway
const ocrDir = join(MAIN, 'assets', 'public', 'vendor', 'tesseract', 'lang')
const gz = join(ocrDir, 'eng.traineddata.gz')
if (existsSync(gz)) {
	writeFileSync(join(ocrDir, 'eng.traineddata'), gunzipSync(readFileSync(gz)))
	rmSync(gz)
	console.log('Modèle OCR décompressé pour l\'APK')
}

// 3. Google backup of the collection (no account in the app): Android copies the binders and settings
//    to the user's Google Drive about once a day and puts them back on a new phone
{
	const mp = join(MAIN, 'AndroidManifest.xml')
	let m = readFileSync(mp, 'utf8')
	if (!m.includes('android:dataExtractionRules')) {
		m = m.replace(/<application\b/, '<application\n        android:dataExtractionRules="@xml/data_extraction_rules"\n        android:fullBackupContent="@xml/backup_rules"')
		m = m.replace(/android:allowBackup="false"/, 'android:allowBackup="true"')
		writeFileSync(mp, m)
		console.log('Sauvegarde Google de la collection activée')
	}
}

//    Camera permission
const manifestPath = join(MAIN, 'AndroidManifest.xml')
let manifest = readFileSync(manifestPath, 'utf8')
if (!manifest.includes('android.permission.CAMERA')) {
	manifest = manifest.replace(/(<uses-permission android:name="android.permission.INTERNET"\s*\/>)/,
		'$1\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />')
	writeFileSync(manifestPath, manifest)
	console.log('Permission caméra ajoutée')
}

//    Icons (rendered from app/icons/logo.svg into resources/android/res) and their background colour
const copyTree = (from, to) => {
	for (const e of readdirSync(from, { withFileTypes: true })) {
		const a = join(from, e.name), b = join(to, e.name)
		if (e.isDirectory()) { mkdirSync(b, { recursive: true }); copyTree(a, b) } else copyFileSync(a, b)
	}
}
copyTree(join(ROOT, 'resources', 'android', 'res'), join(MAIN, 'res'))
//    Launch screen on Android 12+: the same dark background behind the icon
const stylesPath = join(MAIN, 'res', 'values', 'styles.xml')
let styles = readFileSync(stylesPath, 'utf8')
if (!styles.includes('windowSplashScreenBackground')) {
	styles = styles.replace('<item name="android:background">@drawable/splash</item>',
		'<item name="android:background">@drawable/splash</item>\n        <item name="windowSplashScreenBackground">#16181F</item>')
}
//    Behind the status bar and the gesture bar: the app's dark background (light icons: capacitor.config.json)
if (!styles.includes('android:windowBackground')) {
	styles = styles.replace('<item name="android:background">@null</item>',
		'<item name="android:background">@null</item>\n        <item name="android:windowBackground">#16181F</item>')
}
writeFileSync(stylesPath, styles)
const bgPath = join(MAIN, 'res', 'values', 'ic_launcher_background.xml')
writeFileSync(bgPath, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#16181F</color>\n</resources>\n')

//    Native card reading: ML Kit text recognition (on the phone, no network) and the app's own
//    Capacitor plugin (resources/android/java), registered in MainActivity
{
	const appId = JSON.parse(readFileSync(join(ROOT, 'capacitor.config.json'), 'utf8')).appId
	const javaDir = join(MAIN, 'java', ...appId.split('.'))
	mkdirSync(javaDir, { recursive: true })
	for (const f of readdirSync(join(ROOT, 'resources', 'android', 'java'))) copyFileSync(join(ROOT, 'resources', 'android', 'java', f), join(javaDir, f))
	const gp = join(ROOT, 'android', 'app', 'build.gradle')
	let gradle = readFileSync(gp, 'utf8')
	if (!gradle.includes('com.google.mlkit:text-recognition')) {
		gradle = gradle.replace(/dependencies \{/, "dependencies {\n    implementation 'com.google.mlkit:text-recognition:16.0.1'")
		writeFileSync(gp, gradle)
		console.log('Lecture native (ML Kit) ajoutée')
	}
}

// 4. Version
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
const [maj, min, pat] = version.split('.').map((x) => parseInt(x, 10) || 0)
const code = maj * 10000 + min * 100 + pat
const gradlePath = join(ROOT, 'android', 'app', 'build.gradle')
let gradle = readFileSync(gradlePath, 'utf8')
gradle = gradle.replace(/versionCode \d+/, `versionCode ${code}`).replace(/versionName "[^"]*"/, `versionName "${version}"`)
writeFileSync(gradlePath, gradle)

console.log(`\nProjet Android prêt : version ${version} (code ${code}).`)
console.log('Android Studio : npx cap open android, puis Run ▶ (téléphone branché en USB, débogage USB activé).')
