# Le Défi

Jeu de mots quotidien en 3 minutes : Wordle, Boggle, Sémantix et calcul mental.
Multijoueur (salon, classement) depuis la page claude.ai, ou ailleurs via le serveur du dossier `serveur/` ; mode solo s'il est injoignable.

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
serveur/              serveur multijoueur (Node.js + PostgreSQL)
deploy/               installation du VPS (nginx, service systemd)
tests/scenarios.py    tests Playwright
```

## Commandes
- `python3 build.py` : génère `dist/index.html` (ne jamais l'éditer à la main).
- `sh tester.sh` : build + tous les tests ; `sh tester.sh solo` pour un groupe (`donnees solo epreuves reglages admin enligne mobile`).

## Déploiement
`build.py` écrit aussi `index.html` à la racine (à committer). GitHub Pages (Settings > Pages : Deploy from a branch, `main`, `/`)
le sert sur https://yvanngn.github.io/defi-word/. GitHub Actions rejoue les tests à chaque push.

## Déploiement zedtk.com/defi-word
Le workflow `deploy-defi-word.yml` copie `index.html` sur le VPS à chaque push sur `main`. Une seule fois sur le VPS : `sudo install -d -o deploy -g deploy -m 755 /var/www/zedtk/defi-word`, puis ajouter `deploy/nginx-defi-word.conf` au bloc zedtk.com et recharger nginx. Sur zedtk.com, le multijoueur passe par le serveur ci-dessous.

## Serveur multijoueur (VPS)
Hors claude.ai, le jeu (GitHub Pages et zedtk.com) utilise `https://zedtk.com/defi-word/api` (constante `SERVEUR` dans `src/js/moteur/enligne.js`).

| Route | Rôle |
|---|---|
| `GET /docs?depuis=<date ISO>` | documents modifiés depuis cette date |
| `POST /docs` `{path, data}` | écrire un document (`config`, `game`, `games`, `stats`, `meta` : admin seulement) |
| `POST /admin` `{mdp}` | vérifie le mot de passe, rend le jeton d'admin (`Authorization: Bearer …`) |
| `GET /ws` (websocket) | diffusion de chaque écriture (trigger + `LISTEN/NOTIFY`) |
| `GET /sante` | état du serveur |

Table et trigger : `serveur/schema.sql`, appliqué à chaque démarrage. CORS : `https://yvanngn.github.io` seulement (zedtk.com est la même origine).

### Installation (une seule fois)
Prérequis, déjà en place avec Farmwest : Node 22, PostgreSQL, nginx en HTTPS sur zedtk.com, utilisateur `deploy`, secrets GitHub `VPS_HOST` et `VPS_SSH_KEY` dans ce dépôt. Le bloc `deploy/nginx-defi-word.conf` doit être dans la configuration de zedtk.com.

Depuis ton PC, à la racine du dépôt :

    scp -i ~/.ssh/farmwest -r deploy ubuntu@179.237.81.198:~/defi-deploy
    ssh -t -i ~/.ssh/farmwest ubuntu@179.237.81.198 "sudo bash ~/defi-deploy/setup-serveur-defi.sh"

Le script demande le mot de passe admin, crée la base `defi`, `/etc/defi-word/env`, le service `defi-word` (port 3300), la sauvegarde nocturne et l'accès nginx `/defi-word/api/`. Ensuite, sur GitHub : Actions → « Déploiement Le Défi » → Run workflow, puis vérifier `https://zedtk.com/defi-word/api/sante`.

- Changer le mot de passe admin : modifier `/etc/defi-word/env`, puis `sudo systemctl restart defi-word`.
- Messages : `sudo journalctl -u defi-word -f` · sauvegardes : `/var/backups/defi-word`.
- Essai local : `cd serveur && npm ci && cp .env.example .env && node --env-file=.env serveur.js` ; tests : `DATABASE_URL=… npm test`.

## Temps réel et modes de partie
- Websocket du serveur : chaque écriture arrive aussitôt ; s'il coupe, interrogation toutes les 2 s.
- Fenêtres des adversaires (`ecrans/adversaires.js`) : copie réduite de leur écran, lettres et chiffres masqués, floutée ; déplaçables (position retenue), réductibles.
- Mode « à la chaîne » (réglages) : un chrono par épreuve (30 s par défaut), points partiels du calcul gardés, décompte animé à la fin.
