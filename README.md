# Classeur TCG — prototype

Scanner, collection et cote des cartes **Pokémon** (FR, EN, JA), **Magic** (FR, EN), **Yu-Gi-Oh!** (FR, EN) et **One Piece**, sans abonnement.
Appli web installable sur téléphone, prévue pour devenir une appli Android (Capacitor) sans réécriture.

## Ce que fait le prototype

| Fonction | État |
| --- | --- |
| Recherche : colonne des sagas à gauche, onglets Dernières sorties / thèmes / Tendances, page d'extension triée (numéro, prix, nom ; langue) | ✅ |
| Recherche par nom, extension ou numéro (`6/165`, `LOB-FR119`, `OP01-001`) | ✅ |
| Scan caméra en continu sur un seul écran : jeu reconnu sur la carte ou choisi d'un geste, langue lue sur la carte, PV des cartes Pokémon pour départager, meilleur objectif choisi seul, mode Auto ou Avec vérification (langue et version normale/holo/reverse modifiables), panier à valider à la fin | ✅ (Tesseract, sur le téléphone) |
| Base vérifiée à chaque ouverture du scanner (rechargée si le job de nuit a publié une version plus récente) | ✅ |
| Nom du compte demandé au premier lancement ; profil avec valeur totale des collections, répartition par saga | ✅ (local en attendant les comptes) |
| Cote : Cardmarket (€) si disponible, sinon TCGplayer converti au taux BCE | ✅ (Cardmarket dès le premier job de nuit) |
| Historique des prix depuis février 2024 (cartes EN/FR et JA) | ✅ |
| Probabilité de baisse ou de hausse de plus de 10 % en 30 jours | ✅ (modèle testé sur 2026) |
| Classeurs : plusieurs, quantités, état, valeur totale, évolution sur 4 semaines, export/import | ✅ (stockés sur le téléphone) |
| Publicité toutes les 30 cartes scannées, passable après 5 s, en fin de session | ✅ simulée |
| Achat unique 5 € sans publicité | ✅ simulé |
| Changer de téléphone sans compte : la sauvegarde Google d'Android copie les classeurs chaque nuit et les remet à la réinstallation (règles dans `resources/android/res/xml`) ; export/import de fichier pour un transfert immédiat | ✅ (appli Android) |
| Recherche manuelle depuis le scanner (loupe), ajout direct au panier ; temps de chaque lecture affichable (Profil) | ✅ |
| Politique de confidentialité : `app/privacy.html` (en ligne sur le site) | ✅ |

## Architecture (0 € de serveur)

```
GitHub Actions (chaque nuit)                     GitHub Pages (site statique)
 ├─ catalogue TCGdex (dépôt cards-database)  ──►  app/ + data/*.json
 ├─ historique TCGplayer (Rarebox / TCGCSV)        │
 ├─ guide de prix Cardmarket du jour   ──► archive/cardmarket/AAAA/AAAA-MM-JJ.json.gz (committée)
 ├─ taux BCE                                       │
 └─ modèle de tendance (scikit-learn)              ▼
                                         téléphone : appli web ou APK Capacitor
                                         (OCR, classeurs et calculs d'affichage en local)
```

- `scripts/build-catalog.mts` : catalogue FR/EN/JA depuis TCGdex (TCG Pocket exclu, cartes non physiques).
- `scripts/build-history.mjs` : jointure par identifiant produit TCGplayer avec l'archive Rarebox ; 87 % des cartes internationales et 72 % des japonaises ont un historique.
- `scripts/build-trends.py` : panel hebdomadaire, cible « −10 % / +10 % à 28 jours », gradient boosting ; évalué sur 2026 sans l'avoir vu à l'entraînement, puis réentraîné sur tout l'historique.
- `scripts/build-eur.mjs` : prix Cardmarket du jour, archive quotidienne, séries en euros, taux BCE.
- `scripts/build-mtg.mjs`, `scripts/build-yugioh.mjs`, `scripts/build-onepiece.mjs` : Magic (Scryfall), Yu-Gi-Oh! (YGOPRODeck), One Piece (TCGCSV), historiques Rarebox.
- `app/` : l'appli (modules JS sans étape de build, lisibles et modifiables).

## Mise en route

1. Créer un dépôt GitHub public (ex. `tcg-scanner`) et y pousser ce dossier.
2. **Settings → Pages → Source : GitHub Actions.**
3. **Actions → « Price data and deploy » → Run workflow.** Le site est en ligne à `https://<utilisateur>.github.io/tcg-scanner/` en 10 minutes environ, puis mis à jour chaque nuit.
4. Ouvrir l'adresse sur le téléphone (Chrome), autoriser la caméra, puis « Ajouter à l'écran d'accueil ».

Si l'adresse change, mettre à jour `remoteData` / `dataBase` dans `app/js/config.js` (utilisé par l'APK).

### En local

```bash
npm ci && pip install numpy scikit-learn
npm run data        # ~5 min : sources + catalogue + historique + modèle
npm run dev         # http://localhost:8080
npm test            # tests de reconnaissance + test de bout en bout (Chrome)
```

## Direction artistique

Couleurs, typographie, formes et logo : voir [docs/DESIGN.md](docs/DESIGN.md). Icônes regénérées depuis `app/icons/logo.svg` par `python3 scripts/render-icons.py`.

## Appli Android (APK)

À installer une fois sur le PC : Git, Node.js 24 LTS (Capacitor 9 refuse Node 22), Android Studio (il fournit le JDK et le SDK Android).

```bash
git clone https://github.com/thomascailly/tcg-scanner
cd tcg-scanner
npm ci
npm run android     # prépare le projet android/ puis ouvre Android Studio
```

Dans Android Studio : brancher le téléphone (Options pour les développeurs → Débogage USB), le choisir en haut, puis ▶ Run. L'APK seul : Build → Build App Bundle(s) / APK(s) → Build APK(s).

`scripts/prepare-android.mjs` (lancé par `npm run android`, et par le workflow « Android test APK ») crée `android/` s'il manque, y copie `app/`, ajoute la permission caméra, l'icône booster (`resources/android/res`) et reprend la version de `package.json` (`versionCode` = majeur×10000 + mineur×100 + correctif). Le dossier `android/` est généré : il n'est pas dans Git, on peut le supprimer et relancer le script.

**Les prix** ne sont pas dans l'APK : il les télécharge sur GitHub Pages, que le job de nuit met à jour, et le scanner vérifie s'il y a une nouvelle version de la base à chaque ouverture. Pas besoin de refaire un APK pour les prix.

**Modifier l'appli :** changer les fichiers de `app/` (JS et CSS, sans étape de build), tester avec `npm run dev`, puis `npm run android:prepare` et ▶ Run dans Android Studio. Un `git push` met aussi le site à jour.

- **APK de test sans Android Studio :** Actions → « Android test APK » → Run workflow, puis télécharger `classeur-tcg-debug` en bas de la page du run.
- **Play Store :** monter `version` dans `package.json` à chaque envoi, puis Build → Generate Signed App Bundle / APK → Android App Bundle (.aab). Garder la clé de signature (`.jks`) et son mot de passe hors du dépôt : sans elle, plus de mise à jour possible. Restent à brancher : AdMob (`@capacitor-community/admob` + consentement UMP), achat Google Play du produit non consommable `remove_ads`, pas de compte dans l'appli (sauvegarde Android à la place), donc pas de page de suppression de compte. Les points de branchement sont marqués `TODO` dans `app/js/ads.js`.

## Sources et limites

- Catalogue et images : [TCGdex](https://www.tcgdex.dev).
- Historique : [Rarebox Price History](https://github.com/novaoc/rarebox-price-history), construit à partir des données TCGplayer via [TCGCSV](https://tcgcsv.com). Prix de marché TCGplayer (USD), échantillonnés ; points hebdomadaires au-delà de 90 jours.
- Prix européens : guide de prix publié chaque jour par Cardmarket. Aucune archive gratuite n'existe avant le premier relevé de ce dépôt : l'historique en euros commence au premier job de nuit.
- Avant une sortie commerciale, vérifier les conditions de réutilisation de chaque source (Cardmarket et TCGplayer en particulier) et ne pas utiliser les marques Pokémon dans le nom ou l'icône.
- Appli non officielle, sans lien avec Nintendo, Creatures, GAME FREAK ou The Pokémon Company. Cotes et tendances indicatives, pas un conseil d'investissement.
