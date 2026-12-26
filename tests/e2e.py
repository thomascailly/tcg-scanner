"""Test de bout en bout dans Chrome (taille téléphone), avec une fausse caméra qui filme une carte de synthèse."""
import subprocess, time, os, sys, json
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, '..', 'app')
SHOTS = os.path.join(ROOT, 'shots'); os.makedirs(SHOTS, exist_ok=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '--directory', APP], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, results = [], []

def check(label, cond, detail=''):
    results.append((label, bool(cond)))
    print(('ok  ' if cond else 'ÉCHEC ') + label + (f' — {detail}' if detail and not cond else ''))

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=[
            '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
            f'--use-file-for-fake-video-capture={ROOT}/camera.y4m'])
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, locale='fr-FR',
                                  permissions=['camera'])
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'tcgdex' not in m.text and 'Failed to load resource' not in m.text else None)
        # Pas d'accès à internet ici : on coupe les images de cartes (vignettes de repli)
        page.route('**/*', lambda r: r.abort() if not r.request.url.startswith('http://localhost') else r.continue_())

        t0 = time.time()
        page.goto('http://localhost:8765/')
        page.wait_for_selector('#q', timeout=60000)
        check('accueil chargé', True)
        print(f'    (chargement initial {time.time()-t0:.1f} s)')
        page.wait_for_selector('.list .item', timeout=20000)
        check('listes « risque de décote » affichées', page.locator('h2', has_text='Risque de décote').count() == 1)
        page.screenshot(path=f'{SHOTS}/1-accueil.png')

        page.fill('#q', 'dracaufeu ex')
        page.wait_for_timeout(500)
        names = page.locator('.item b').all_inner_texts()
        check('recherche « dracaufeu ex »', any('Dracaufeu-ex' in n for n in names), names[:5])
        page.fill('#q', '6/165')
        page.wait_for_timeout(500)
        names = page.locator('.item b').all_inner_texts()
        check('recherche par numéro 6/165', 'Dracaufeu-ex' in names, names[:5])
        page.screenshot(path=f'{SHOTS}/2-recherche.png')

        page.goto('http://localhost:8765/#/card/fr/sv03.5-006')
        page.wait_for_selector('#chart path', timeout=20000)
        check('fiche carte : titre', page.locator('h1').inner_text() == 'Dracaufeu-ex')
        check('fiche carte : nom anglais', 'Charizard ex' in page.content())
        check('fiche carte : prix', '€' in page.locator('.bigprice').inner_text(), page.locator('.bigprice').inner_text())
        check('fiche carte : courbe dessinée', page.locator('#chart path').count() >= 2)
        page.screenshot(path=f'{SHOTS}/3-fiche.png', full_page=True)
        page.click('[data-r="99999"]'); page.wait_for_timeout(200)
        note = page.locator('#chart-note').inner_text()
        check('historique complet depuis 2024', 'relevés' in note, note)

        page.click('#add'); page.wait_for_selector('#sh-ok')
        page.click('#sh-p'); page.click('#sh-ok')
        page.wait_for_timeout(400)
        page.goto('http://localhost:8765/#/binders'); page.wait_for_selector('.kpis')
        page.click('.list .item'); page.wait_for_selector('#items .item')
        check('carte dans le classeur (×2)', '×2' in page.locator('#items').inner_text())
        page.screenshot(path=f'{SHOTS}/4-classeur.png', full_page=True)

        # Scanner : la fausse caméra filme la carte « Dracaufeu-ex MEW FR 006/165 »
        page.goto('http://localhost:8765/#/scan')
        page.wait_for_function('document.querySelector("#cam video")?.videoWidth > 0', timeout=60000)
        page.wait_for_function('!document.querySelector("#st") || document.querySelector("#st").hidden', timeout=90000)
        page.wait_for_timeout(500)
        t0 = time.time()
        page.click('#shoot')
        page.wait_for_selector('#session .panel', timeout=120000)
        txt = page.locator('#session').inner_text()
        check('scan caméra reconnu (Dracaufeu-ex FR)', 'Dracaufeu-ex' in txt and 'FR' in txt, txt[:300])
        print(f'    (lecture OCR {time.time()-t0:.1f} s) ', page.locator('.ocr-raw').first.inner_text())
        page.screenshot(path=f'{SHOTS}/5-scan.png', full_page=True)

        # Import de photos : vieille carte sans code et carte japonaise
        for f, expect, lang in (('card_old.jpg', 'Charizard', 'EN'), ('card_ja.jpg', 'ピカチュウ', 'JA')):
            if lang == 'EN':
                page.click('[data-sl="en"]')
            before = page.locator('#session .panel').count()
            page.set_input_files('#photo', os.path.join(ROOT, f))
            page.wait_for_function(f'document.querySelectorAll("#session .panel").length > {before}', timeout=120000)
            first = page.locator('#session .panel').first.inner_text()
            check(f'photo {f} reconnue ({expect})', expect in first and lang in first, first[:200])

        # Publicité : on simule 30 scans, la fin de session est une pause naturelle
        page.evaluate("localStorage.setItem('ct.scansSinceAd', '30')")
        page.click('#sess-add')
        page.wait_for_selector('#ad:not([hidden])', timeout=5000)
        check('publicité affichée en fin de session', page.locator('#ad .skip').is_disabled())
        page.screenshot(path=f'{SHOTS}/6-pub.png')
        page.wait_for_function('!document.querySelector("#ad .skip").disabled', timeout=8000)
        page.click('#ad .skip')
        check('publicité passée après 5 s', page.locator('#ad').is_hidden())
        page.goto('http://localhost:8765/#/binders'); page.wait_for_selector('.kpis')
        check('cartes scannées ajoutées au classeur', '5' in page.locator('.kpis div').nth(1).inner_text(), page.locator('.kpis').inner_text())

        # Achat sans pub (simulé)
        page.goto('http://localhost:8765/#/settings'); page.wait_for_selector('#buy')
        page.click('#buy'); page.click('#b-ok'); page.wait_for_selector('#unbuy')
        page.evaluate("localStorage.setItem('ct.scansSinceAd', '99')")
        check('achat simulé : premium actif', page.evaluate("localStorage.getItem('ct.premium')") == 'true')
        page.screenshot(path=f'{SHOTS}/7-reglages.png', full_page=True)

        # Langue japonaise
        page.goto('http://localhost:8765/#/')
        page.click('.langs [data-lang="ja"]')
        page.wait_for_selector('#q'); page.fill('#q', 'リザードン'); page.wait_for_timeout(600)
        names = page.locator('.item b').all_inner_texts()
        check('recherche en japonais', any('リザードン' in n for n in names), names[:3])
        page.screenshot(path=f'{SHOTS}/8-japonais.png')

        # Thème sombre
        page.emulate_media(color_scheme='dark')
        page.goto('http://localhost:8765/#/card/fr/sv03.5-006'); page.wait_for_selector('#chart path')
        page.screenshot(path=f'{SHOTS}/9-sombre.png')
        browser.close()
finally:
    srv.terminate()

real_errors = [e for e in errors if 'net::ERR' not in e]
check('aucune erreur JavaScript', not real_errors, real_errors[:5])
print(f"\n{sum(r for _, r in results)}/{len(results)} vérifications réussies")
sys.exit(0 if all(r for _, r in results) else 1)
