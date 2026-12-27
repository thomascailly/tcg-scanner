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
| Accent | `--accent` | `#ff3d8b` | l'action principale, l'onglet courant, le focus, le cadre du scanner |
| Hausse | `--up` | `#3ddc84` | prix qui monte, uniquement |
| Baisse | `--down` | `#ff7a45` | prix qui baisse, et les actions qui effacent (vider, supprimer) |
| Alerte | `--warn` | `#ffb020` | image floue, caméra bloquée |
| Pokémon | `--pk` | `#ffd23f` | identité du jeu |
| Magic | `--mtg` | `#6f8cff` | identité du jeu |
| Yu-Gi-Oh! | `--ygo` | `#a77bff` | identité du jeu |
| One Piece | `--op` | `#36c5f0` | identité du jeu |

Règles :

- **Un seul bouton magenta par écran** : celui qu'on presse ensuite (« Au panier », « Valider l'ajout », « Commencer »). Les autres boutons restent gris.
- **Les couleurs de jeu ne disent que le jeu** (pastilles de la colonne, tuiles de l'accueil, codes d'extension). Jamais pour un état ou une action.
- **Vert et orange disent un prix qui bouge** (toujours avec le signe + ou −, pour qui distingue mal les couleurs) ; l'orange marque aussi les boutons qui effacent.
- **Contraste du texte d'au moins 4,5:1** (vérifié pour chaque paire du tableau, le plus faible est 4,6:1).
- Les teintes sont réparties sur le cercle (orange 15°, jaune 48°, vert 150°, cyan 195°, bleu 228°, violet 265°, magenta 335°) pour qu'aucune ne se confonde avec sa voisine.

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

## Logo

Un booster déchiré sur tout son flanc droit, trois cartes en éventail qui en sortent. Le booster porte l'accent magenta ; les trois cartes reprennent les couleurs de jeu. Les icônes sont générées depuis `app/icons/logo.svg` par `scripts/render-icons.py`.
