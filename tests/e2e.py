"""End-to-end test in Chrome at phone size, with a fake camera filming a synthetic Pokémon card.

Usage: python3 tests/e2e.py            (serves ./app, which must contain data/ — see README)
"""
import subprocess, time, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, '..', 'app')
SHOTS = os.path.join(ROOT, 'shots'); os.makedirs(SHOTS, exist_ok=True)
URL = 'http://localhost:8765/'
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '--directory', APP], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, results = [], []


def check(label, cond, detail=''):
    results.append((label, bool(cond)))
    print(('ok  ' if cond else 'FAIL ') + label + (f' — {detail}' if detail and not cond else ''))


def session_count(page):
    return page.evaluate("document.querySelectorAll('#session [data-undo]').length")


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=[
            '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
            f'--use-file-for-fake-video-capture={ROOT}/camera.y4m'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, permissions=['camera'])
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        # No internet here: remote card images are blocked (the app falls back to drawn placeholders)
        page.route('**/*', lambda r: r.abort() if not r.request.url.startswith('http://localhost') else r.continue_())

        # First launch: language choice
        page.goto(URL)
        page.wait_for_selector('#welcome:not([hidden]) [data-l="fr"]', timeout=10000)
        check('language choice on first launch', page.locator('#welcome [data-l]').count() == 2)
        page.screenshot(path=f'{SHOTS}/0-welcome.png')
        page.click('#welcome [data-l="fr"]')
        page.wait_for_selector('#q', timeout=60000)
        check('French interface', page.locator('.tabs [data-tab=scan] span').inner_text() == 'Scanner')

        page.fill('#q', 'dracaufeu ex'); page.wait_for_timeout(500)
        names = page.locator('.row b').all_inner_texts()
        check('search "dracaufeu ex"', any('Dracaufeu-ex' in n for n in names), names[:5])
        page.fill('#q', '6/165'); page.wait_for_timeout(500)
        check('search by number 6/165', 'Dracaufeu-ex' in page.locator('.row b').all_inner_texts())

        page.goto(URL + '#/card/pokemon/fr/sv03.5-006')
        page.wait_for_selector('#chart path', timeout=20000)
        check('card page: title', page.locator('h1').inner_text() == 'Dracaufeu-ex')
        check('card page: Cardmarket price in euros', 'Cardmarket' in page.locator('.value').inner_text(), page.locator('.value').inner_text())
        check('card page: 30-day trend shown', page.locator('.trend .bars').count() == 1)
        page.screenshot(path=f'{SHOTS}/1-card.png', full_page=True)

        # Scanner, check mode: the fake camera films "Dracaufeu-ex  MEW FR 006/165"
        page.goto(URL + '#/scan')
        page.wait_for_function('document.querySelector("#cam video")?.videoWidth > 0', timeout=90000)
        t0 = time.time()
        page.wait_for_selector('#proposal:not([hidden]) #pr-ok', timeout=120000)
        prop = page.locator('#proposal').inner_text()
        check('check mode: card proposed without pressing anything', 'Dracaufeu-ex' in prop and 'FR' in prop, prop[:200])
        print(f'    (recognized after {time.time()-t0:.1f} s)')
        page.screenshot(path=f'{SHOTS}/2-proposal.png', full_page=True)
        page.click('#pr-ok')
        page.wait_for_selector('#session [data-undo]', timeout=5000)
        check('check mode: added after confirming', session_count(page) == 1)
        page.wait_for_timeout(5000)
        check('same card still in frame: not proposed again', page.locator('#proposal').is_hidden() and session_count(page) == 1)

        # Undo
        page.click('#session [data-undo]')
        page.wait_for_timeout(300)
        check('undo removes it', session_count(page) == 0)

        # Auto mode: added directly, once
        page.click('[data-mode=auto]')
        page.evaluate("window.__app.state.scanner.resume({ unlock: true })")
        page.wait_for_selector('#session [data-undo]', timeout=120000)
        check('auto mode: added with no confirmation', page.locator('#proposal').is_hidden())
        page.wait_for_timeout(6000)
        check('auto mode: no duplicate while the card stays', session_count(page) == 1, str(session_count(page)))
        page.screenshot(path=f'{SHOTS}/3-auto.png', full_page=True)

        # Imported photos always ask: old card without set code, Japanese card
        page.click('[data-mode=check]')
        for f, expect, lang in (('card_old.jpg', 'Charizard', 'EN'), ('card_ja.jpg', 'ピカチュウ', 'JA')):
            page.click(f'[data-cl="{lang.lower()}"]')
            page.set_input_files('#photo', os.path.join(ROOT, f))
            page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
            txt = page.locator('#proposal').inner_text()
            check(f'photo {f}: {expect}', expect in txt, txt[:200])
            page.click('#pr-skip')
            page.wait_for_timeout(500)
        page.click('[data-cl="fr"]')

        # Ad: 30 scans counted, end of session is a natural break
        page.evaluate("localStorage.setItem('ct.scansSinceAd', '30')")
        page.click('#sess-end')
        page.wait_for_selector('#ad:not([hidden])', timeout=5000)
        check('ad shown at the end of the session', page.locator('#ad .skip').is_disabled())
        page.screenshot(path=f'{SHOTS}/4-ad.png')
        page.wait_for_function('!document.querySelector("#ad .skip").disabled', timeout=8000)
        page.click('#ad .skip')
        check('ad skipped after 5 s', page.locator('#ad').is_hidden())

        # Magic
        page.goto(URL)
        page.wait_for_selector('#q')
        page.click('#game-btn'); page.click('[data-g=mtg]')
        page.wait_for_selector('#q'); page.wait_for_timeout(800)
        page.fill('#q', 'sheoldred'); page.wait_for_timeout(600)
        names = page.locator('.row b').all_inner_texts()
        check('Magic: search Sheoldred (French name)', any('Sheoldred' in n for n in names), names[:3])
        page.goto(URL + '#/scan')
        page.wait_for_function('window.__app.state.scanner?.running && document.querySelector("#cam video")?.videoWidth > 0', timeout=60000)
        page.evaluate("window.__app.state.scanner.pause()")
        page.set_input_files('#photo', os.path.join(ROOT, 'card_mtg.jpg'))
        page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
        txt = page.locator('#proposal').inner_text()
        check('Magic: photo recognized (DMU 107, FR)', 'Sheoldred' in txt and 'FR' in txt, txt[:200])
        page.screenshot(path=f'{SHOTS}/5-mtg.png', full_page=True)
        page.click('#pr-skip')

        # Yu-Gi-Oh!
        page.click('#game-btn'); page.click('[data-g=yugioh]')
        page.wait_for_function('window.__app.state.scanner?.running && document.querySelector("#cam video")?.videoWidth > 0', timeout=60000)
        page.evaluate("window.__app.state.scanner.pause()")
        page.set_input_files('#photo', os.path.join(ROOT, 'card_ygo.jpg'))
        page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
        txt = page.locator('#proposal').inner_text()
        check('Yu-Gi-Oh!: photo recognized (LOB-FR119)', 'Cupidit' in txt and 'FR' in txt, txt[:200])
        page.screenshot(path=f'{SHOTS}/6-ygo.png', full_page=True)
        page.click('#pr-skip')

        # English interface
        page.goto(URL + '#/settings')
        page.wait_for_selector('[data-ui=en]')
        page.click('[data-ui=en]')
        page.wait_for_timeout(300)
        check('English interface', page.locator('.tabs [data-tab=binders] span').inner_text() == 'Binders')
        page.screenshot(path=f'{SHOTS}/7-settings-en.png', full_page=True)
        page.goto(URL + '#/binders'); page.wait_for_selector('.kpis')
        check('binder holds the scanned card', '1' in page.locator('.kpis div').nth(1).inner_text(), page.locator('.kpis').inner_text())
        page.screenshot(path=f'{SHOTS}/8-binders.png', full_page=True)
        browser.close()
finally:
    srv.terminate()

real = [e for e in errors if 'net::ERR' not in e]
check('no JavaScript error', not real, real[:5])
print(f"\n{sum(r for _, r in results)}/{len(results)} checks passed")
sys.exit(0 if all(r for _, r in results) else 1)
