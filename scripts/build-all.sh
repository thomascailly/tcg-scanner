#!/usr/bin/env bash
# Rebuilds every data file of the app (run each night by GitHub Actions).
#  Pokémon : TCGdex catalog + Rarebox history + Cardmarket price guide (archived daily)
#  Magic   : Scryfall bulk data + Rarebox history
#  Yu-Gi-Oh: YGOPRODeck + Rarebox history
#  One Piece: TCGCSV (TCGplayer catalog and prices) + Rarebox history
# Then one trend model per game, and the ECB exchange rate.
set -euo pipefail
cd "$(dirname "$0")/.."
CACHE=.cache
OUT=build/data
GAMES="${GAMES:-pokemon mtg yugioh onepiece}"
mkdir -p "$CACHE" "$OUT"
UA="classeur-tcg/0.2 (+https://github.com/${GITHUB_REPOSITORY:-thomascailly/tcg-scanner})"

sparse_clone() { # repo dir paths...
	local repo=$1 dir=$2; shift 2
	if [ ! -d "$dir/.git" ]; then git clone --depth 1 --filter=blob:none --sparse "$repo" "$dir"; fi
	git -C "$dir" sparse-checkout set --no-cone "$@"
	git -C "$dir" fetch --depth 1 origin HEAD
	git -C "$dir" reset --hard FETCH_HEAD
}
fetch() { # url file [extra curl args]
	local url=$1 file=$2; shift 2
	curl -fsSL --retry 3 --retry-delay 5 -A "$UA" "$@" -o "$file.tmp" "$url" && mv "$file.tmp" "$file"
}

echo "== Sources"
sparse_clone https://github.com/novaoc/rarebox-price-history.git "$CACHE/rarebox" \
	'/data/pokemon/' '/data/pokemon-ja/' '/data/mtg/' '/data/yugioh/' '/data/one-piece/' \
	'/maps/groups.json' '/maps/products/pokemon/' '/maps/products/pokemon-ja/' '/maps/products/yugioh/' '/maps/products/one-piece/'
fetch https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml "$CACHE/ecb.xml" \
	|| echo "::warning::ECB rate unavailable, keeping the previous one"

if [[ " $GAMES " == *" pokemon "* ]]; then
	echo "== Pokémon"
	sparse_clone https://github.com/tcgdex/cards-database.git "$CACHE/cards-database" '/data/' '/data-asia/' '/interfaces.d.ts'
	fetch https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json "$CACHE/price_guide_6.json" \
		|| { echo "::warning::Cardmarket price guide unavailable today"; rm -f "$CACHE/price_guide_6.json"; }
	mkdir -p "$OUT/pokemon"
	npx tsx scripts/build-catalog.mts "$CACHE/cards-database" "$OUT/pokemon"
	node scripts/build-history.mjs "$CACHE/rarebox" "$OUT/pokemon"
	python3 scripts/build-trends.py "$OUT/pokemon" pokemon
	node scripts/build-eur.mjs "$OUT/pokemon" archive "$CACHE/price_guide_6.json" "$CACHE/ecb.xml"
fi

if [[ " $GAMES " == *" mtg "* ]]; then
	echo "== Magic"
	fetch "https://api.scryfall.com/bulk-data/all_cards" "$CACHE/scryfall-bulk.json" -H "Accept: application/json"
	ALL_URL=$(python3 -c "import json;d=json.load(open('$CACHE/scryfall-bulk.json'));print(d.get('jsonl_download_uri') or d['download_uri'])")
	fetch "$ALL_URL" "$CACHE/scryfall-all-cards.jsonl.gz"
	fetch "https://api.scryfall.com/sets" "$CACHE/scryfall-sets.json" -H "Accept: application/json"
	mkdir -p "$OUT/mtg"
	node scripts/build-mtg.mjs "$CACHE/scryfall-all-cards.jsonl.gz" "$CACHE/scryfall-sets.json" "$CACHE/rarebox" "$OUT/mtg"
	python3 scripts/build-trends.py "$OUT/mtg" mtg
fi

if [[ " $GAMES " == *" yugioh "* ]]; then
	echo "== Yu-Gi-Oh!"
	fetch "https://db.ygoprodeck.com/api/v7/cardinfo.php" "$CACHE/ygo-en.json"
	sleep 1
	fetch "https://db.ygoprodeck.com/api/v7/cardinfo.php?language=fr" "$CACHE/ygo-fr.json"
	sleep 1
	fetch "https://db.ygoprodeck.com/api/v7/cardsets.php" "$CACHE/ygo-sets.json"
	mkdir -p "$OUT/yugioh"
	node scripts/build-yugioh.mjs "$CACHE/ygo-en.json" "$CACHE/ygo-fr.json" "$CACHE/ygo-sets.json" "$CACHE/rarebox" "$OUT/yugioh"
	python3 scripts/build-trends.py "$OUT/yugioh" yugioh
fi

if [[ " $GAMES " == *" onepiece "* ]]; then
	echo "== One Piece"
	mkdir -p "$OUT/onepiece"
	node scripts/build-onepiece.mjs --fetch "$CACHE/tcgcsv-68" "$CACHE/rarebox" "$OUT/onepiece"
	python3 scripts/build-trends.py "$OUT/onepiece" onepiece
fi

# Exchange rate for every game (also written by build-eur for Pokémon)
node -e "
const fs=require('fs');const p='$OUT/meta.json';const m=fs.existsSync(p)?JSON.parse(fs.readFileSync(p)):{usdPerEur:1.0704,rateDate:'2026-12-18'};
if(fs.existsSync('$CACHE/ecb.xml')){const x=fs.readFileSync('$CACHE/ecb.xml','utf8');const r=x.match(/currency=['\"]USD['\"]\s+rate=['\"]([\d.]+)/);const t=x.match(/time=['\"](\d{4}-\d{2}-\d{2})/);if(r){m.usdPerEur=+r[1];m.rateDate=t?.[1]??m.rateDate}}
m.built=new Date().toISOString();m.games='$GAMES'.split(' ');fs.writeFileSync(p,JSON.stringify(m,null,1));console.log('meta',JSON.stringify(m))"
# Three cards per game for the home page
node scripts/build-showcase.mjs "$OUT"
# One picture per set for the set lists (the artwork of its most valuable card)
node scripts/build-setart.mjs "$OUT"
du -sh "$OUT"/* | sort -h
