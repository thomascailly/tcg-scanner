# Direction artistique

Une appli de collection se regarde longtemps : l'interface reste calme (graphite et blanc) pour laisser parler les cartes, et la couleur ne sert qu'à dire quelque chose.

## Couleurs

| Rôle | Jeton | Valeur | Sert à |
|---|---|---|---|
| Fond | `--bg` | `#16181f` | fond de toutes les pages |
| Surface | `--s1` | `#1e212a` | barre d'onglets, panneaux, tuiles |
| Surface 2 | `--s2` | `#272b36` | boutons secondaires, champs |
| Trait | `--line` | `#353a47` | séparateurs, contours |
| Texte | `--ink` | `#f5f6f8` | texte principal |
| Texte secondaire | `--muted` | `#a4abb9` | dates, compteurs, aides |
| Accent | `--accent` | `#2a5cff` | fond du bouton principal (texte blanc), pastille du panier, avatar |
| Accent clair | `--accent-hi` | `#6e95ff` | l'onglet courant, la sélection, le focus, le cadre du scanner, les liens |
| Hausse | `--up` | `#3ddc84` | prix qui monte, uniquement |
| Baisse | `--down` | `#ff5d5d` | prix qui baisse, et les actions qui effacent (vider, supprimer) |
| Alerte | `--warn` | `#ffb020` | image floue, caméra bloquée |
| Pokémon | `--pk` | `#ffd23f` | identité du jeu |
| Magic | `--mtg` | `#ff9f43` | identité du jeu |
| Yu-Gi-Oh! | `--ygo` | `#a77bff` | identité du jeu |
| One Piece | `--op` | `#22c7a9` | identité du jeu |

Règles :

- **Un seul bouton bleu plein par écran** : celui qu'on presse ensuite (« Au panier », « Valider l'ajout », « Commencer »). Les autres boutons restent gris.
- **Les couleurs de jeu ne disent que le jeu** (pastilles de la colonne, tuiles de l'accueil, codes d'extension). Jamais pour un état ou une action.
- **Vert et rouge disent un prix qui bouge** (toujours avec le signe + ou −, pour qui distingue mal les couleurs) ; le rouge marque aussi les boutons qui effacent.
- **Contraste du texte d'au moins 4,5:1** (vérifié pour chaque paire du tableau, le plus faible est 4,6:1 ; texte blanc sur le bleu plein : 5,2:1).
- Les teintes sont réparties sur le cercle (rouge 0°, orange 30°, jaune 48°, vert 142°, turquoise 168°, bleu 226°, violet 262°) pour qu'aucune ne se confonde avec sa voisine.

## Dégradés

Un dégradé doit représenter une matière ou une lumière, jamais servir de décor :

- **Cartes holo, reverse et foil** : un reflet irisé sur la vignette (fixe dans les listes, qui balaie lentement sur la fiche de la carte et dans la proposition du scanner). La version de la carte se voit d'un coup d'œil. Le reflet reverse est plus léger et strié, comme le cadre brillant de ces cartes.
- **Tuiles des jeux** : la couleur du jeu, un peu plus claire en haut et un peu plus sombre en bas, comme éclairée par le dessus.
- **Logo** : le booster en aluminium bleu.
- Jamais sur un bouton, un texte ou un fond de liste ; jamais deux dégradés décoratifs sur un même écran.
- Interpolation en oklch (`linear-gradient(… in oklch, …)`) pour éviter le gris au milieu, avec une couleur pleine en repli pour les vieux navigateurs. Dégradés courts et peu contrastés, pour éviter les marches sur écran sombre.
- Une animation ne déplace que `transform` (fluide, peu coûteuse en batterie) et s'arrête si le téléphone demande moins de mouvement.

## Typographie

Archivo (variable, licence OFL, dans `app/fonts/`), une seule famille :

- Titres : graisse 800, largeur 112 %, 26 px (page) et 18 px (section).
- Texte : graisse 400, largeur 100 %, 16 px ; petit texte 13 px, jamais en dessous de 11 px.
- Prix et compteurs : chiffres tabulaires, pour que les colonnes s'alignent.
- Pas de capitales forcées, pas de texte en couleur au milieu d'un titre.

## Formes et espacements

- Rayons : 6 px (champs, puces), 10 px (boutons, tuiles, panneaux), 16 px (feuilles qui montent du bas), pilule pour les onglets de thèmes.
- Espacements : 4, 8, 12, 16, 24, 32 px.
- Zones tactiles d'au moins 44 px de haut pour les boutons, 36 px pour les puces secondaires.
- Les listes ont des séparateurs, pas des cartes empilées ; seules les tuiles des jeux sont des blocs.
- Chaque jeu est représenté par l'illustration d'une carte connue (Pikachu, Black Lotus, Magicien Sombre, Luffy), cadrée dans un carré à bord de la couleur du jeu, choisie chaque nuit par `scripts/build-showcase.mjs` ; ses lettres s'affichent si l'image ne charge pas.
- Le scanner tient sur un écran sans défiler : les boutons (lampe, objectif, photo, choix du jeu) sont posés sur l'image.
- Les messages brefs (toasts) s'affichent en haut, sous l'en-tête, pour ne cacher ni le panier ni les onglets.

## Logo

Un booster déchiré sur tout son flanc droit, trois cartes en éventail qui en sortent. Le booster porte l'accent bleu ; les trois cartes reprennent des couleurs de jeu. Les icônes sont générées depuis `app/icons/logo.svg` par `scripts/render-icons.py`.
