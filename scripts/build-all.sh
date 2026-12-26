#!/usr/bin/env bash
# Reconstruit toutes les données de l'appli (exécuté chaque nuit par GitHub Actions).
#  1. récupère les sources : catalogue TCGdex, archive Rarebox, guide Cardmarket, taux BCE
#  2. catalogue FR/EN/JA -> historique USD -> modèle de tendance -> prix EUR + archive du jour
set -euo pipefail
cd "$(dirname "$0")/.."
CACHE=.cache
OUT=build/data
mkdir -p "$CACHE" "$OUT"

sparse_clone() { # dépôt dossier chemins...
	local repo=$1 dir=$2; shift 2
	if [ ! -d "$dir/.git" ]; then
		git clone --depth 1 --filter=blob:none --sparse "$repo" "$dir"
	fi
	git -C "$dir" sparse-checkout set --no-cone "$@"
	git -C "$dir" fetch --depth 1 origin HEAD
	git -C "$dir" reset --hard FETCH_HEAD
}

echo "== Sources"
sparse_clone https://github.com/tcgdex/cards-database.git "$CACHE/cards-database" '/data/' '/data-asia/' '/interfaces.d.ts'
sparse_clone https://github.com/novaoc/rarebox-price-history.git "$CACHE/rarebox" \
	'/data/pokemon/' '/data/pokemon-ja/' '/maps/groups.json' '/maps/products/pokemon/' '/maps/products/pokemon-ja/'
UA="classeur-tcg/0.1 (+https://github.com/${GITHUB_REPOSITORY:-thomascailly/tcg-scanner})"
curl -fsSL -A "$UA" -o "$CACHE/price_guide_6.json" \
	https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json \
	|| { echo "::warning::guide Cardmarket indisponible aujourd'hui"; rm -f "$CACHE/price_guide_6.json"; }
curl -fsSL -A "$UA" -o "$CACHE/ecb.xml" https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml \
	|| { echo "::warning::taux BCE indisponible, on garde le précédent"; rm -f "$CACHE/ecb.xml"; }

echo "== Catalogue"
npx tsx scripts/build-catalog.mts "$CACHE/cards-database" "$OUT"
echo "== Historique USD"
node scripts/build-history.mjs "$CACHE/rarebox" "$OUT"
echo "== Tendances"
python3 scripts/build-trends.py "$OUT"
echo "== Prix EUR et archive"
node scripts/build-eur.mjs "$OUT" archive "$CACHE/price_guide_6.json" "$CACHE/ecb.xml"
