#!/usr/bin/env python3
"""Smoke test of the Android app in an emulator (run by .github/workflows/android-smoke.yml).

Installs the debug APK, opens it, answers the camera permission prompt like a user would, and checks
through the WebView's DevTools socket that the scanner gets a live picture. Prints small screenshots
(JPEG, base64) between ===SHOT name=== and ===END=== so they can be read from the job log.

    python3 tests/android_smoke.py path/to/app-debug.apk
"""
import base64, io, json, re, subprocess, sys, time, urllib.request

import websocket  # websocket-client
from PIL import Image

PKG = 'fr.thomascailly.classeurtcg'
APK = sys.argv[1]


def adb(*args, binary=False, check=True):
	r = subprocess.run(['adb', *args], capture_output=True, check=False)
	if check and r.returncode:
		raise RuntimeError(f'adb {" ".join(args)}: {r.stderr.decode(errors="replace")}')
	return r.stdout if binary else r.stdout.decode(errors='replace')


def shot(name):
	png = adb('exec-out', 'screencap', '-p', binary=True)
	im = Image.open(io.BytesIO(png)).convert('RGB')
	im.save(f'/tmp/shot-{name}.png')
	small = im.resize((360, round(im.height * 360 / im.width)))
	buf = io.BytesIO()
	small.save(buf, 'JPEG', quality=72)
	print(f'===SHOT {name}===\n{base64.b64encode(buf.getvalue()).decode()}\n===END===', flush=True)


def screen_xml():
	adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml', check=False)
	return adb('shell', 'cat', '/sdcard/ui.xml', check=False)


def tap_bounds(m):
	x1, y1, x2, y2 = map(int, m.groups())
	adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))


def dismiss_anr():
	"""The emulator sometimes shows "Pixel Launcher isn't responding": answer Wait so it gets out of the way."""
	xml = screen_xml()
	m = re.search(r'resource-id="android:id/aerr_wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml) \
		or re.search(r'text="(?:Wait|Attendre)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml)
	if m:
		tap_bounds(m)
		print('system "not responding" dialog dismissed')
		time.sleep(1)
		return True
	return False


def tap_permission():
	"""Taps 'While using the app' / 'Allow' if the system permission dialog is showing."""
	dismiss_anr()
	xml = screen_xml()
	m = re.search(r'text="(?:While using the app|Pendant l\'utilisation de l\'appli)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml)
	if m:
		tap_bounds(m)
		return 'text'
	for rid in ('permission_allow_foreground_only_button', 'permission_allow_one_time_button', 'permission_allow_button'):
		m = re.search(r'resource-id="[^"]*' + rid + r'"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml)
		if m:
			x1, y1, x2, y2 = map(int, m.groups())
			adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))
			return rid
	return None


class Cdp:
	def __init__(self, url):
		self.ws = websocket.create_connection(url, timeout=30, suppress_origin=True)
		self.n = 0
		self.events = []

	def call(self, method, **params):
		self.n += 1
		me = self.n
		self.ws.send(json.dumps({'id': me, 'method': method, 'params': params}))
		while True:
			msg = json.loads(self.ws.recv())
			if msg.get('id') == me:
				if 'error' in msg:
					raise RuntimeError(f'{method}: {msg["error"]}')
				return msg.get('result', {})
			self.events.append(msg)

	def js(self, expr):
		r = self.call('Runtime.evaluate', expression=expr, returnByValue=True, awaitPromise=True)
		if 'exceptionDetails' in r:
			return {'error': r['exceptionDetails'].get('exception', {}).get('description') or r['exceptionDetails'].get('text')}
		return r.get('result', {}).get('value')

	def logs(self):
		out = []
		for e in self.events:
			p = e.get('params', {})
			if e.get('method') == 'Runtime.consoleAPICalled':
				out.append(f"console.{p.get('type')}: " + ' '.join(str(a.get('value', a.get('description', ''))) for a in p.get('args', [])))
			elif e.get('method') == 'Runtime.exceptionThrown':
				d = p.get('exceptionDetails', {})
				out.append('exception: ' + (d.get('exception', {}).get('description') or d.get('text', '')))
			elif e.get('method') == 'Log.entryAdded':
				en = p.get('entry', {})
				out.append(f"log.{en.get('level')}: {en.get('text')} {en.get('url', '')}")
		return out


def connect():
	for _ in range(90):
		pid = adb('shell', 'pidof', PKG, check=False).strip()
		socks = adb('shell', 'cat', '/proc/net/unix', check=False)
		name = next((s for s in re.findall(r'@(webview_devtools_remote_\d+)', socks) if pid and s.endswith('_' + pid)), None)
		if name:
			adb('forward', 'tcp:9222', 'localabstract:' + name)
			try:
				pages = json.load(urllib.request.urlopen('http://127.0.0.1:9222/json/list', timeout=5))
				page = next((p for p in pages if p.get('type') == 'page' and p.get('url', '').startswith('https://localhost')), None)
				if page:
					return Cdp(page['webSocketDebuggerUrl'])
			except Exception as e:  # noqa: BLE001 - the socket appears before the page is ready
				print('waiting for the page:', e)
		time.sleep(2)
	raise RuntimeError('WebView DevTools socket not found')


def main():
	print(adb('install', '-r', *(['-g'] if '--grant' in sys.argv else []), APK))
	adb('logcat', '-c', check=False)
	adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')
	cdp = connect()
	cdp.call('Runtime.enable')
	cdp.call('Log.enable')
	time.sleep(6)
	shot('1-welcome')
	print('welcome:', cdp.js("document.querySelector('#welcome')?.innerText?.slice(0, 300)"))
	# Get past the first-launch screen the way the app stores it
	cdp.js("localStorage.setItem('ct.uiLang', '\"fr\"'); localStorage.setItem('ct.profileName', '\"Testeur\"'); location.hash = '#/'; location.reload(); 1")
	time.sleep(10)
	shot('2-home')
	print('home:', cdp.js("document.querySelector('main')?.innerText?.slice(0, 400)"))
	cdp.js("location.hash = '#/scan'; 1")
	result = {}
	tapped = []
	for i in range(45):
		time.sleep(2)
		rid = tap_permission()
		if rid:
			tapped.append(rid)
			print('permission prompt answered:', rid)
		result = cdp.js("""(() => { const v = document.querySelector('#cam video'); const st = document.querySelector('#st');
			return { status: st?.textContent, k: st?.dataset.k, w: v?.videoWidth ?? 0, h: v?.videoHeight ?? 0, ready: v?.readyState ?? -1, hash: location.hash } })()""")
		print(f't={2 * (i + 1)}s', result, flush=True)
		if isinstance(result, dict) and result.get('w', 0) > 0 and i >= 5:
			break
	shot('3-scanner')
	print('page logs:')
	for line in cdp.logs()[-60:]:
		print('  ', line[:400])
	print('logcat:')
	print(adb('logcat', '-d', '-t', '400', check=False)[-12000:])
	ok = isinstance(result, dict) and result.get('w', 0) > 0
	print('RESULT', 'camera OK' if ok else 'camera FAILED', json.dumps(result), 'permission:', tapped)

	native_ok = check_native_reading(cdp)
	back_ok = check_back_button(cdp)

	# Google backup of the collection (no account): back up, wipe the app's data, restore, check
	backup_ok = check_backup(cdp)
	print('SUMMARY camera', ok, 'native reading', native_ok, 'back button', back_ok, 'backup', backup_ok)
	sys.exit(0 if ok and native_ok and back_ok and backup_ok is not False else 1)


def check_back_button(cdp):
	"""The phone's Back closes the open sheet first, then leaves the scanner."""
	dismiss_anr()
	cdp.js("document.querySelector('#find').click(); 1")
	time.sleep(1.5)
	opened = cdp.js("!document.querySelector('#sheet').hidden")
	adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
	time.sleep(1.5)
	after1 = cdp.js("({ sheetHidden: document.querySelector('#sheet').hidden, hash: location.hash })")
	adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
	time.sleep(2)
	after2 = cdp.js("({ hash: location.hash })")
	ok = bool(opened) and isinstance(after1, dict) and after1.get('sheetHidden') and after1.get('hash') == '#/scan' and isinstance(after2, dict) and after2.get('hash') != '#/scan'
	print('BACK', 'OK' if ok else 'FAILED', opened, after1, after2, flush=True)
	shot('3b-after-back')
	return ok


def check_native_reading(cdp):
	"""Reads the test card pictures with the app's own pipeline: ML Kit on the phone, then the matching."""
	import os
	here = os.path.dirname(os.path.abspath(__file__))
	print(cdp.js("window.__app.state.scanner?.pause(); 'paused'"))
	all_ok = True
	for f, expect in (('card_fr.jpg', 'Dracaufeu-ex'), ('card_mtg.jpg', 'Sheoldred'), ('card_ygo.jpg', 'Cupidit'), ('card_fr.jpg', 'Dracaufeu-ex')):
		b64 = base64.b64encode(open(os.path.join(here, f), 'rb').read()).decode()
		res = cdp.js("""(async () => {
			const s = await import('./js/scan.js')
			const blob = await (await fetch('data:image/jpeg;base64,%s')).blob()
			const card = await s.photoToCard(blob)
			const ctx = window.__app.state.scanner.getContext()
			const t0 = performance.now()
			const r = await s.readAny(card, ctx)
			return { native: s.usesNativeReader(), tesseractLoaded: !!window.Tesseract, ms: Math.round(performance.now() - t0), mlkitMs: s.ocrStats.nativeMs,
				game: r.game, top: r.results[0]?.card?.n, strong: r.strong, code: r.texts?.code, name: r.texts?.name }
		})()""" % b64)
		good = isinstance(res, dict) and res.get('native') and expect in (res.get('top') or '')
		all_ok = all_ok and bool(good)
		print(f'NATIVE {f}:', 'OK' if good else 'FAILED', json.dumps(res, ensure_ascii=False)[:400], flush=True)
	return all_ok


def check_backup(cdp):
	print(cdp.js("window.__app.store.create('Classeur sauvegardé').then(() => 'binder created')"))
	cdp.ws.close()
	# To the background, as a user would (a force-stopped app is skipped by the backup)
	adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
	time.sleep(3)
	print(adb('shell', 'bmgr', 'enable', 'true', check=False).strip())
	print(adb('shell', 'bmgr', 'transport', 'com.android.localtransport/.LocalTransport', check=False).strip())
	out = adb('shell', 'bmgr', 'backupnow', PKG, check=False)
	print('backupnow:', out.strip()[-300:])
	if 'Success' not in out:
		print('BACKUP SKIPPED: the emulator did not run the backup')
		return None
	print('data folders:', adb('shell', 'run-as', PKG, 'sh', '-c', 'du -sk app_webview/Default/* 2>/dev/null | sort -n | tail -8', check=False))
	adb('shell', 'pm', 'clear', PKG)
	sets = adb('shell', 'bmgr', 'list', 'sets', check=False)
	print('sets:', sets.strip())
	token = next(iter(re.findall(r'^\s*([0-9a-f]+)\s*:', sets, re.M)), None)
	r = subprocess.run(['adb', 'shell', 'bmgr', 'restore', *([token] if token else []), PKG], capture_output=True, text=True)
	print('restore:', (r.stdout + r.stderr).strip()[-400:])
	time.sleep(3)
	adb('shell', 'pm', 'grant', PKG, 'android.permission.CAMERA', check=False)
	adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')
	cdp2 = connect()
	cdp2.call('Runtime.enable')
	time.sleep(6)
	got = cdp2.js("(async () => ({ name: localStorage.getItem('ct.profileName'), binders: (await window.__app.store.binders()).map((b) => b.name) }))()")
	print('after restore:', got)
	ok = isinstance(got, dict) and got.get('name') == '"Testeur"' and 'Classeur sauvegardé' in (got.get('binders') or [])
	print('BACKUP', 'OK' if ok else 'FAILED')
	shot('4-after-restore')
	return ok


if __name__ == '__main__':
	main()
