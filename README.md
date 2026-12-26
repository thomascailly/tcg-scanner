# Classeur TCG — prototype

Scanner, collection et cote des cartes Pokémon en **français, anglais et japonais**, sans abonnement.
Appli web installable sur téléphone, prévue pour devenir une appli Android (Capacitor) sans réécriture.

## Ce que fait le prototype

| Fonction | État |
| --- | --- |
| Recherche par nom, extension ou numéro (`6/165`) dans 21 400 cartes EN, 20 300 FR, 14 200 JA | ✅ |
| Scan caméra : lecture du code d'extension, de la langue et du numéro, puis du nom pour départager | ✅ (Tesseract, sur le téléphone) |
| Cote : Cardmarket (€) si disponible, sinon TCGplayer converti au taux BCE | ✅ (Cardmarket dès le premier job de nuit) |
| Historique des prix depuis février 2024 (cartes EN/FR et JA) | ✅ |
| Probabilité de baisse ou de hausse de plus de 10 % en 30 jours | ✅ (modèle testé sur 2026) |
| Classeurs : plusieurs, quantités, état, valeur totale, évolution sur 4 semaines, export/import | ✅ (stockés sur le téléphone) |
| Publicité toutes les 30 cartes scannées, passable après 5 s, en fin de session | ✅ simulée |
| Achat unique 5 € sans publicité | ✅ simulé |
| Compte (connexion Google) pour changer de téléphone | 🔜 emplacement prêt (`app/js/sync-firebase.js`) |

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
- `app/` : l'appli (modules JS sans étape de build, lisibles et modifiables).

## Mise en route

1. Créer un dépôt GitHub public (ex. `tcg-scanner`) et y pousser ce dossier.
2. **Settings → Pages → Source : GitHub Actions.**
3. **Actions → « Données de prix et mise en ligne » → Run workflow.** Le site est en ligne à `https://<utilisateur>.github.io/tcg-scanner/` en 10 minutes environ, puis mis à jour chaque nuit.
4. Ouvrir l'adresse sur le téléphone (Chrome), autoriser la caméra, puis « Ajouter à l'écran d'accueil ».

Si l'adresse change, mettre à jour `remoteData` / `dataBase` dans `app/js/config.js` (utilisé par l'APK).

### En local

```bash
npm ci && pip install numpy scikit-learn
npm run data        # ~5 min : sources + catalogue + historique + modèle
npm run dev         # http://localhost:8080
npm test            # tests de reconnaissance + test de bout en bout (Chrome)
```

## Passer en appli Android

- **APK de test sans Android Studio :** Actions → « APK Android de test » → Run workflow, puis télécharger `classeur-tcg-debug` en bas de la page du run.
- **Play Store :** même projet (`npx cap add android`), puis dans Android Studio : signature, AdMob (`@capacitor-community/admob` + consentement UMP), achat Google Play du produit non consommable `remove_ads`, connexion Google (Firebase) et suppression de compte dans l'appli (obligatoire sur Play dès qu'on crée des comptes). Les points de branchement sont marqués `TODO` dans `app/js/ads.js` et `app/js/sync-firebase.js`.
- Dans l'APK, les données ne sont pas embarquées : elles sont téléchargées depuis GitHub Pages et mises en cache.

## Sources et limites

- Catalogue et images : [TCGdex](https://www.tcgdex.dev).
- Historique : [Rarebox Price History](https://github.com/novaoc/rarebox-price-history), construit à partir des données TCGplayer via [TCGCSV](https://tcgcsv.com). Prix de marché TCGplayer (USD), échantillonnés ; points hebdomadaires au-delà de 90 jours.
- Prix européens : guide de prix publié chaque jour par Cardmarket. Aucune archive gratuite n'existe avant le premier relevé de ce dépôt : l'historique en euros commence au premier job de nuit.
- Avant une sortie commerciale, vérifier les conditions de réutilisation de chaque source (Cardmarket et TCGplayer en particulier) et ne pas utiliser les marques Pokémon dans le nom ou l'icône.
- Appli non officielle, sans lien avec Nintendo, Creatures, GAME FREAK ou The Pokémon Company. Cotes et tendances indicatives, pas un conseil d'investissement.
