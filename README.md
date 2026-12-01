# Le Défi

Jeu de mots quotidien en 3 minutes : Wordle, Boggle, Sémantix et calcul mental.
Multijoueur (salon, classement) depuis la page claude.ai ; en mode solo ailleurs (GitHub Pages).

## Arborescence
```
src/index.html        squelette (marqueurs /*@CSS*/ et /*@JS*/)
src/css/style.css
src/ordre.txt         ordre de concaténation des scripts
src/js/reglages.js    durée de partie, délai admin
src/js/donnees/       lexique thématique, liste Wordle, dictionnaire (gzip base64), thèmes
src/js/moteur/        outils, génération des énigmes, température, état, connexion, partie partagée
src/js/ecrans/        salon, manche (chrono, écran de fin)
src/js/jeux/          wordle, boggle, semantix, calcul
src/js/clavier.js     clavier global + démarrage
build.py              assemble src/ → dist/index.html (page autonome)
tests/scenarios.py    tests Playwright
```

## Commandes
- `python3 build.py` : génère `dist/index.html` (ne jamais l'éditer à la main).
- `sh tester.sh` : build + tous les tests ; `sh tester.sh solo` pour un groupe (`donnees solo epreuves reglages admin enligne mobile`).

## Déploiement
`build.py` écrit aussi `index.html` à la racine (à committer). GitHub Pages (Settings > Pages : Deploy from a branch, `main`, `/`)
le sert sur https://yvanngn.github.io/defi-word/. GitHub Actions rejoue les tests à chaque push.

## Déploiement zedtk.com/defi-word
Le workflow `deploy-defi-word.yml` copie `index.html` sur le VPS à chaque push sur `main`. Une seule fois sur le VPS : `sudo install -d -o deploy -g deploy -m 755 /var/www/zedtk/defi-word`, puis ajouter `deploy/nginx-defi-word.conf` au bloc zedtk.com et recharger nginx. Le multijoueur (claude.ai) n'est pas disponible sur zedtk.com : le jeu y fonctionne en solo, avec Supabase si configuré.

## Temps réel et modes de partie
- Websocket Supabase Realtime : lancer une fois `alter publication supabase_realtime add table defi_docs;` (SQL Editor). Sans ça, interrogation toutes les 2 s.
- Fenêtres des adversaires (`ecrans/adversaires.js`) : copie réduite de leur écran, lettres et chiffres masqués, floutée ; déplaçables (position retenue), réductibles.
- Mode « à la chaîne » (réglages) : un chrono par épreuve (30 s par défaut), points partiels du calcul gardés, décompte animé à la fin.
