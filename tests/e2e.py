"""End-to-end test in Chrome at phone size, with a fake camera filming a synthetic Pokémon card.
Covers browsing (games column, themes, set pages), the scanner basket, the database check and the profile.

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


def cart_count(page):
    return page.evaluate("JSON.parse(localStorage.getItem('ct.cart') || '[]').length")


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
        page.wait_for_selector('#welcome #wn', timeout=5000)
        check('account name asked right after the language', page.locator('#wgo').is_disabled())
        page.fill('#wn', 'Totoo')
        page.screenshot(path=f'{SHOTS}/0-name.png')
        page.click('#wgo')

        # Browse: games column, "all games" page first
        page.wait_for_selector('.gametile', timeout=60000)
        check('French interface, Profile tab', page.locator('.tabs [data-tab=profile] span').inner_text() == 'Profil')
        check('games column: All + 4 games', page.locator('.rail a').count() == 5, page.locator('.rail').inner_text())
        check('all games page lists One Piece', 'One Piece' in page.locator('.gametiles').inner_text())
        check('each game tile shows three cards', page.locator('.gametile').count() == 4 and page.locator('.gametile .fanimg').count() == 12)
        check('no card-language chips at the top', page.locator('[data-cl]').count() == 0)
        page.screenshot(path=f'{SHOTS}/1-all.png')

        page.click('.rail a[href="#/g/pokemon"]')
        page.wait_for_selector('#pills [data-tab=latest]', timeout=20000)
        pills = page.locator('#pills button').all_inner_texts()
        check('game page tabs: latest releases, then themes', pills[0] == 'Dernières sorties' and 'Écarlate et Violet' in pills, pills[:6])
        check('latest releases: no Japanese set', not any('\u30a0' <= ch <= '\u30ff' for ch in page.locator('#tabbody').inner_text()))
        page.click('#pills [data-tab=sv]')
        page.wait_for_timeout(300)
        check('theme tab lists its sets', '151' in page.locator('#tabbody .setrow b').all_inner_texts())
        page.fill('#q', 'dracaufeu ex'); page.wait_for_timeout(1500)
        names = page.locator('.row b').all_inner_texts()
        check('search inside Pokémon', any('Dracaufeu-ex' in n for n in names), names[:5])
        page.fill('#q', '6/165'); page.wait_for_timeout(800)
        check('search by number 6/165', 'Dracaufeu-ex' in page.locator('.row b').all_inner_texts())
        page.fill('#q', ''); page.wait_for_timeout(500)

        # Set page: language and order
        page.goto(URL + '#/set/pokemon/sv03.5')
        page.wait_for_selector('.cardgrid a', timeout=30000)
        check('set page: cards in number order', page.locator('.cardgrid b').first.inner_text() == 'Bulbizarre', page.locator('.cardgrid b').first.inner_text())
        page.click('.setctl [data-l=en]'); page.wait_for_timeout(800)
        check('set page: English names', page.locator('.cardgrid b').first.inner_text() == 'Bulbasaur', page.locator('.cardgrid b').first.inner_text())
        page.click('.setctl [data-l=fr]'); page.wait_for_timeout(500)
        page.select_option('#sort', 'price'); page.click('#dir'); page.wait_for_timeout(800)
        def eur(x):
            import re
            m = re.search(r'([\d\s\u202f\u00a0]+,\d+)', x)
            return float(m.group(1).replace('\u202f', '').replace('\u00a0', '').replace(' ', '').replace(',', '.')) if m else -1
        prices = [eur(x) for x in page.locator('.cardgrid .price').all_inner_texts()[:6]]
        check('set page: price, descending', prices == sorted(prices, reverse=True) and prices[0] > 50, prices)
        page.screenshot(path=f'{SHOTS}/2-set.png')
        page.select_option('#sort', 'number'); page.click('#dir')

        page.goto(URL + '#/card/pokemon/fr/sv03.5-006')
        page.wait_for_selector('#chart path', timeout=20000)
        check('card page: title', page.locator('h1').inner_text() == 'Dracaufeu-ex')
        check('card page: Cardmarket price in euros', 'Cardmarket' in page.locator('.value').inner_text(), page.locator('.value').inner_text())
        check('card page: back to its set', '151' in page.locator('.crumb').inner_text())

        # One Piece
        page.goto(URL + '#/set/onepiece/op01')
        page.wait_for_selector('.cardgrid a', timeout=30000)
        check('One Piece set page', 'Roronoa Zoro' in page.locator('.cardgrid').inner_text())
        page.goto(URL + '#/card/onepiece/en/OP01-025')
        page.wait_for_selector('#chart path', timeout=20000)
        check('One Piece card: price and history', 'TCGplayer' in page.locator('.value').inner_text())

        # Scanner, check mode: the fake camera films "Dracaufeu-ex  MEW FR 006/165"
        page.evaluate("localStorage.setItem('ct.scanDiag', 'true')")
        page.goto(URL + '#/scan')
        page.wait_for_function('document.querySelector("#cam video")?.videoWidth > 0', timeout=90000)
        check('scanner: Auto + 4 game buttons on the picture, no language row', page.locator('.gamepick [data-sg]').count() == 5 and page.locator('#clang').count() == 0)
        check('scanner: fits the screen, nothing to scroll', page.evaluate('document.documentElement.scrollHeight <= innerHeight + 2'), page.evaluate('[document.documentElement.scrollHeight, innerHeight]'))
        t0 = time.time()
        page.wait_for_selector('#proposal:not([hidden]) #pr-ok', timeout=120000)
        prop = page.locator('#proposal').inner_text()
        check('check mode: card proposed without pressing anything', 'Dracaufeu-ex' in prop and page.locator('#proposal [data-lang=fr][aria-pressed=true]').count() == 1, prop[:200])
        check('holo card: iridescent sheen on its picture', page.locator('#proposal .foil.shine').count() == 1)
        print(f'    (recognized after {time.time()-t0:.1f} s)')
        check('reading time shown (Profile option)', page.locator('#diag').is_visible() and ' s' in page.locator('#diag').inner_text(), page.locator('#diag').inner_text())
        page.screenshot(path=f'{SHOTS}/3-proposal.png', full_page=True)
        page.click('#proposal [data-lang=en]')
        page.wait_for_function("document.querySelector('#proposal b')?.textContent.startsWith('Charizard')", timeout=20000)
        check('check mode: language changed from the proposal', page.locator('#proposal [data-lang=en][aria-pressed=true]').count() == 1)
        page.click('#proposal [data-lang=fr]')
        page.wait_for_function("document.querySelector('#proposal b')?.textContent === 'Dracaufeu-ex'", timeout=20000)
        page.click('#pr-ok')
        page.wait_for_selector('#cartbar #undo', timeout=5000)
        check('check mode: card goes to the basket', cart_count(page) == 1 and page.locator('#cart-dot').inner_text() == '1')
        check('basket bar: last card, count, undo', page.locator('#cartbar img').count() == 1 and '1 carte' in page.locator('#cartbar').inner_text())
        page.screenshot(path=f'{SHOTS}/3b-scanner.png')
        page.wait_for_timeout(5000)
        check('same card still in frame: not proposed again', page.locator('#proposal').is_hidden() and cart_count(page) == 1)
        page.click('#cartbar #undo'); page.wait_for_timeout(400)
        check('undo the last card', cart_count(page) == 0)

        # Magnifier: find a card by hand from the scanner, it goes to the basket
        page.click('#find')
        page.wait_for_selector('#sq', timeout=5000)
        page.fill('#sq', 'dracaufeu ex')
        page.wait_for_selector('#sres [data-pick]', timeout=20000)
        page.screenshot(path=f'{SHOTS}/3c-search.png')
        page.click('#sres [data-pick]')
        page.wait_for_timeout(400)
        check('search from the scanner adds to the basket', cart_count(page) == 1 and page.locator('#sheet').is_hidden(), str(cart_count(page)))
        page.click('#cartbar #undo'); page.wait_for_timeout(400)

        # Auto mode hidden for now: every card is checked; a live card is proposed again once unlocked
        check('scanner: no Auto / check mode switch (hidden for now)', page.locator('[data-mode]').count() == 0)
        page.evaluate("window.__app.state.scanner.resume({ unlock: true })")
        page.wait_for_selector('#proposal:not([hidden]) #pr-ok', timeout=120000)
        page.click('#pr-ok')
        page.wait_for_selector('#cartbar #undo', timeout=5000)
        check('basket bar under the camera', '1 carte' in page.locator('#cartbar').inner_text())
        # A black or flat picture has nothing to read: the scanner pauses
        levels = page.evaluate("""(async () => {
            const s = await import('./js/scan.js')
            const c = (fill) => { const x = document.createElement('canvas'); x.width = 240; x.height = 336; const g = x.getContext('2d'); g.fillStyle = fill; g.fillRect(0, 0, 240, 336); return x }
            const card = document.createElement('canvas'); card.width = 240; card.height = 336
            card.getContext('2d').drawImage(document.querySelector('#cam video'), 0, 0, 240, 336)
            return [s.emptyPicture(c('#050505')), s.emptyPicture(c('#8a7f70')), s.emptyPicture(card)]
        })()""")
        check('black picture: paused; flat picture: paused; card: read', levels == ['dark', 'flat', None], levels)
        page.screenshot(path=f'{SHOTS}/4-scanner.png', full_page=True)

        # Imported photos always ask: old card without set code, Japanese card
        for f, expect in (('card_old.jpg', 'Charizard'), ('card_ja.jpg', 'ピカチュウ')):
            page.set_input_files('#photo', os.path.join(ROOT, f))
            page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
            txt = page.locator('#proposal').inner_text()
            check(f'photo {f}: {expect}', expect in txt, txt[:200])
            page.click('#pr-skip')
            page.wait_for_timeout(500)

        # Magic and Yu-Gi-Oh!: the game is found on the card
        page.wait_for_function('window.__app.state.scanner?.running && document.querySelector("#cam video")?.videoWidth > 0', timeout=60000)
        page.evaluate("window.__app.state.scanner.pause()")
        page.set_input_files('#photo', os.path.join(ROOT, 'card_mtg.jpg'))
        page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
        txt = page.locator('#proposal').inner_text()
        check('Magic: game found, card recognized (DMU 107, FR)', 'Sheoldred' in txt and page.locator('#proposal [data-lang=fr][aria-pressed=true]').count() == 1, txt[:200])
        page.click('#pr-ok'); page.wait_for_timeout(500)
        check('Magic card in the basket', cart_count(page) == 2, str(cart_count(page)))
        page.wait_for_function('window.__app.state.scanner?.running && document.querySelector("#cam video")?.videoWidth > 0', timeout=60000)
        page.evaluate("window.__app.state.scanner.pause()")
        page.set_input_files('#photo', os.path.join(ROOT, 'card_ygo.jpg'))
        page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
        txt = page.locator('#proposal').inner_text()
        check('Yu-Gi-Oh!: game found, card recognized (LOB-FR119)', 'Cupidit' in txt and page.locator('#proposal [data-lang=fr][aria-pressed=true]').count() == 1, txt[:200])
        page.go_back(); page.wait_for_timeout(500)
        check('Back closes the proposal and stays on the scanner', page.locator('#proposal').is_hidden() and page.evaluate('location.hash') == '#/scan', page.evaluate('location.hash'))
        # Game picked by hand: only Magic is read
        page.click('.gamepick [data-sg=mtg]')
        page.wait_for_timeout(500)
        page.evaluate("window.__app.state.scanner.pause()")
        page.set_input_files('#photo', os.path.join(ROOT, 'card_mtg.jpg'))
        page.wait_for_selector('#proposal:not([hidden])', timeout=120000)
        check('Magic picked by hand: card recognized', 'Sheoldred' in page.locator('#proposal').inner_text())
        page.click('#pr-skip')
        page.click('.gamepick [data-sg=auto]')
        page.click('#find'); page.wait_for_selector('#sq', timeout=5000)
        page.go_back(); page.wait_for_timeout(500)
        check('Back closes the search sheet and stays on the scanner', page.locator('#sheet').is_hidden() and page.evaluate('location.hash') == '#/scan')
        page.go_back(); page.wait_for_timeout(800)
        check('Back again leaves the scanner', page.evaluate('location.hash') != '#/scan', page.evaluate('location.hash'))

        # A newer build online: the scanner reloads the database when it opens
        page.goto(URL + '#/binders'); page.wait_for_selector('.kpis')
        page.evaluate("import('./js/data.js').then((m) => { m.meta.built = '2000-01-01T00:00:00.000Z' })")
        page.goto(URL + '#/scan')
        page.wait_for_function("document.querySelector('#toast').textContent.includes('Base mise à jour')", timeout=20000)
        check('database update checked when the scanner opens', True)

        # Basket: every line has photo, name, price, game and a binder; then validate
        page.goto(URL + '#/cart')
        page.wait_for_selector('.cartline', timeout=20000)
        lines = page.locator('.cartline')
        txt = lines.first.inner_text()
        check('basket line: name, price, game, binder', lines.count() == 2 and '€' in txt and ('Magic' in txt or 'Pokémon' in txt) and lines.first.locator('select[data-b]').count() == 1, txt[:200])
        check('basket line: card picture', lines.first.locator('img').count() == 1)
        page.screenshot(path=f'{SHOTS}/5-cart.png', full_page=True)
        page.evaluate("localStorage.setItem('ct.scansSinceAd', '30')")
        check('basket lines get a binder by default', page.locator('#validate:not([disabled])').count() == 1)
        # "Put everything in" a new binder created from the basket
        page.select_option('#allb', '__new')
        page.wait_for_selector('#nb-n', timeout=5000)
        page.fill('#nb-n', 'Classeur scan')
        page.click('#nb-ok')
        page.wait_for_function("[...document.querySelectorAll('[data-b]')].every((s) => s.selectedOptions[0]?.textContent === 'Classeur scan')", timeout=5000)
        check('basket: new binder for every line', True)
        page.wait_for_selector('#validate:not([disabled])', timeout=5000)
        page.click('#validate')
        page.wait_for_selector('#ad:not([hidden])', timeout=5000)
        check('ad at the end of the session (basket filed)', page.locator('#ad .skip').is_disabled())
        page.screenshot(path=f'{SHOTS}/6-ad.png')
        page.wait_for_function('!document.querySelector("#ad .skip").disabled', timeout=8000)
        page.click('#ad .skip')
        check('ad skipped after 5 s', page.locator('#ad').is_hidden())
        page.wait_for_selector('.kpis', timeout=10000)
        check('binders hold the 2 cards', '2' in page.locator('.kpis div').nth(1).inner_text() and 'Classeur scan' in page.locator('.rows').inner_text(), page.locator('.kpis').inner_text())
        check('basket emptied', cart_count(page) == 0 and page.locator('#cart-dot').is_hidden())
        page.wait_for_function("[...document.querySelectorAll('.bcard')].some((c) => c.textContent.includes('Classeur scan') && c.querySelectorAll('.peek img').length === 2)", timeout=20000)
        prices = page.evaluate("""[...[...document.querySelectorAll('.bcard')].find((c) => c.textContent.includes('Classeur scan'))
            .querySelectorAll('.peek small')].map((s) => parseFloat(s.textContent.replace(/[^0-9,]/g, '').replace(',', '.')))""")
        check('binders page: preview of the most valuable cards, highest first', len(prices) == 2 and prices[0] >= prices[1], prices)
        page.screenshot(path=f'{SHOTS}/6b-binders.png', full_page=True)
        # One binder: games filter, value sort both ways, list or cards
        page.locator('.bcard', has_text='Classeur scan').click()
        page.wait_for_selector('#items .row', timeout=20000)
        check('binder: a filter per game in it (all + Pokémon + Magic)', page.locator('.bgames [data-only]').count() == 3, page.locator('.bgames').inner_text() if page.locator('.bgames').count() else 'none')
        names = lambda: page.eval_on_selector_all('#items b', 'els => els.map((e) => e.textContent)')
        page.select_option('#sort', 'value'); page.wait_for_timeout(300); desc = names()
        page.select_option('#sort', 'valueAsc'); page.wait_for_timeout(300); asc = names()
        check('binder: value sort, highest or lowest first', len(desc) == 2 and asc == desc[::-1], [desc, asc])
        page.click('.bgames [data-only=mtg]'); page.wait_for_timeout(300)
        check('binder: Magic only', names() == ['Sheoldred, l\'Apocalypse'] or (len(names()) == 1 and 'Sheoldred' in names()[0]), names())
        page.click('[data-view=cards]'); page.wait_for_timeout(300)
        check('binder: cards view', page.locator('#items.binder-cards li img').count() == 1 and page.locator('#items .gimg').count() == 1)
        page.click('.bgames [data-only=all]'); page.wait_for_timeout(300)
        page.screenshot(path=f'{SHOTS}/6c-binder-cards.png', full_page=True)
        page.click('[data-view=list]'); page.select_option('#sort', 'value')
        page.goto(URL + '#/binders'); page.wait_for_selector('.kpis')

        # Profile: account name and total value, then English
        page.goto(URL + '#/profile')
        page.wait_for_selector('#pf-name')
        page.fill('#pf-name', 'Thomas'); page.click('#pf button')
        page.wait_for_timeout(500)
        check('profile: nickname', page.locator('.profilehead h1').inner_text() == 'Thomas')
        check('profile: privacy policy link', page.locator('a[href$="privacy.html"]').count() == 1)
        check('profile: total value of the binders', '€' in page.locator('.kpis div').first.inner_text() and '0,00' not in page.locator('.kpis div').first.inner_text(), page.locator('.kpis').inner_text())
        page.screenshot(path=f'{SHOTS}/7-profile.png', full_page=True)
        page.click('[data-ui=en]')
        page.wait_for_timeout(300)
        check('English interface', page.locator('.tabs [data-tab=binders] span').inner_text() == 'Binders' and page.locator('.tabs [data-tab=profile] span').inner_text() == 'Profile')
        browser.close()
finally:
    srv.terminate()

# Tesseract's own notes about specks it skips inside a picture are not errors of the app
TESS_NOTES = ('Image too small to scale', 'Line cannot be recognized')
real = [e for e in errors if 'net::ERR' not in e and not e.startswith(TESS_NOTES)]
check('no JavaScript error', not real, real[:5])
print(f"\n{sum(r for _, r in results)}/{len(results)} checks passed")
sys.exit(0 if all(r for _, r in results) else 1)
