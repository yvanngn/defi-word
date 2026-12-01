#!/usr/bin/env bash
# Le Défi — installation du serveur multijoueur sur le VPS (à lancer UNE fois : sudo bash setup-serveur-defi.sh).
# Prérequis déjà en place avec Farmwest : Node 20+, PostgreSQL, Nginx + HTTPS sur zedtk.com, utilisateur « deploy ».
# Crée la base « defi », /etc/defi-word/env, /srv/defi-word-server (rempli par GitHub), le service systemd « defi-word »,
# la sauvegarde nocturne et le passage Nginx /defi-word/api/. Relançable sans risque (les réglages existants sont gardés).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Lance ce script avec sudo."; exit 1; }
ICI="$(cd "$(dirname "$0")" && pwd)"
APP=/srv/defi-word-server
ENVF=/etc/defi-word/env
command -v node >/dev/null && command -v psql >/dev/null && command -v nginx >/dev/null || { echo "Node, PostgreSQL ou Nginx manquant."; exit 1; }
id deploy >/dev/null 2>&1 || { echo "L'utilisateur deploy n'existe pas."; exit 1; }
if ss -ltn 2>/dev/null | grep -q ':3300 ' && ! systemctl is-active --quiet defi-word; then echo "Le port 3300 est déjà utilisé."; exit 1; fi

# Réglages et base
if [ ! -f "$ENVF" ]; then
  read -r -s -p "Mot de passe de l'admin du jeu (vide = en générer un) : " MDP; echo
  if [ -z "$MDP" ]; then MDP=$(openssl rand -hex 8); echo "Mot de passe admin généré : $MDP   (note-le)"; fi
  [ "${#MDP}" -ge 4 ] || { echo "4 caractères minimum."; exit 1; }
  MDP=${MDP//\\/\\\\}; MDP=${MDP//\"/\\\"}
  DBPASS=$(openssl rand -hex 16)
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='defi'" | grep -q 1; then SQL=ALTER; else SQL=CREATE; fi
  echo "$SQL ROLE defi LOGIN PASSWORD '$DBPASS';" | sudo -u postgres psql -q -v ON_ERROR_STOP=1
  install -d -m 755 /etc/defi-word
  install -m 600 /dev/null "$ENVF"
  printf 'DATABASE_URL=postgres://defi:%s@127.0.0.1:5432/defi\nADMIN_MOT_DE_PASSE="%s"\n' "$DBPASS" "$MDP" > "$ENVF"
fi
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='defi'" | grep -q 1 || sudo -u postgres createdb -O defi defi

# Code (copié par GitHub) et service
install -d -o deploy -g deploy -m 755 "$APP"
cat > /etc/systemd/system/defi-word.service <<UNIT
[Unit]
Description=Le Défi - serveur multijoueur (HTTP, WebSocket, PostgreSQL)
After=network.target postgresql.service

[Service]
User=deploy
WorkingDirectory=$APP
Environment=PORT=3300 HOST=127.0.0.1 NODE_ENV=production
EnvironmentFile=$ENVF
ExecStart=$(command -v node) serveur.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable defi-word >/dev/null
echo 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart defi-word' > /etc/sudoers.d/defi-word
chmod 440 /etc/sudoers.d/defi-word && visudo -cf /etc/sudoers.d/defi-word >/dev/null

# Sauvegarde chaque nuit (7 jours gardés)
cat > /etc/cron.daily/defi-word-backup <<'CRON'
#!/bin/sh
install -d -o postgres -m 700 /var/backups/defi-word
sudo -u postgres pg_dump defi | gzip > /var/backups/defi-word/defi-$(date +%F).sql.gz
find /var/backups/defi-word -name '*.sql.gz' -mtime +7 -delete
CRON
chmod +x /etc/cron.daily/defi-word-backup

# Nginx : la ligne include est ajoutée juste avant le bloc /defi-word déjà collé dans la configuration de zedtk.com
install -d /etc/nginx/snippets
install -m 644 "$ICI/nginx-defi-word-api.conf" /etc/nginx/snippets/defi-word-api.conf
if grep -rqs 'snippets/defi-word-api.conf' /etc/nginx/sites-enabled/; then
  nginx -t && systemctl reload nginx
else
  CONF=$(grep -lsE '^[[:space:]]*location = /defi-word[[:space:]{]' /etc/nginx/sites-enabled/* | head -n 1 || true)
  if [ -n "$CONF" ]; then
    CONF=$(readlink -f "$CONF"); SAUVE=$(mktemp); cp "$CONF" "$SAUVE"
    sed -i -E 's|^([[:space:]]*)location = /defi-word([[:space:]{].*)$|\1include snippets/defi-word-api.conf;\n&|' "$CONF"
    if nginx -t; then systemctl reload nginx; echo "Nginx mis à jour ($CONF, copie d'avant : $SAUVE)."
    else cp "$SAUVE" "$CONF"; echo "⚠️ nginx -t refuse la modification : configuration remise comme avant."; exit 1; fi
  else
    echo "⚠️ Ajoute « include snippets/defi-word-api.conf; » dans le bloc HTTPS de zedtk.com, puis : sudo nginx -t && sudo systemctl reload nginx"
  fi
fi
echo
echo "✅ Serveur prêt. Il démarrera au prochain déploiement GitHub (dépôt defi-word → Actions → « Déploiement Le Défi » → Run workflow)."
echo "   Vérifier : curl https://zedtk.com/defi-word/api/sante   ·   Messages : sudo journalctl -u defi-word -f"
