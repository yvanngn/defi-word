// Le Défi : serveur multijoueur. API HTTP (lire depuis une date, écrire un document), WebSocket (chaque écriture
// diffusée via LISTEN/NOTIFY), CORS pour GitHub Pages, droits d'admin vérifiés ici.
import { createServer as creerHttp } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { creerBase } from './base.js';

const ID = '[A-Za-z0-9_-]{1,64}';
const JOUEURS = new RegExp(`^(players|live|presence)/${ID}$`);                                   // écrits par tous
const ADMIN = new RegExp(`^(config/main|game/current|stats/main|meta/used|games/${ID})$`);      // réglages, lancement, clôture
const CORPS_MAX = 512 * 1024, ESSAIS_MAX = 10, ESSAIS_MS = 600000, BATTEMENT_MS = 25000;
const liste = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const egal = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
class Refus extends Error { constructor(code, message) { super(message); this.code = code; } }

export function creerServeur({ base, motDePasse = '', origines = ['https://yvanngn.github.io'], site = [], log = console.log }) {
  // Jeton gardé par le navigateur de l'admin : il change avec le mot de passe, qui n'est jamais stocké chez le client
  const jetonAdmin = motDePasse.length >= 4 ? createHmac('sha256', motDePasse).update('defi:admin:v1').digest('hex') : null;
  const echecs = new Map();   // adresse → heures des essais ratés
  const ipDe = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress);   // X-Real-IP posé par nginx
  const permise = o => !o || origines.includes(o) || site.includes(o);   // sans Origin : même site ou outil en ligne de commande

  // Mot de passe et jeton comptent dans la même limite : le jeton se déduit du mot de passe
  function verifierAdmin(req, essai, attendu) {
    if (!jetonAdmin) throw new Refus(503, 'Admin non configuré');
    const ip = ipDe(req), recents = (echecs.get(ip) || []).filter(t => Date.now() - t < ESSAIS_MS);
    if (recents.length >= ESSAIS_MAX) throw new Refus(429, 'Trop d’essais');
    if (!egal(essai, attendu)) { echecs.set(ip, [...recents, Date.now()]); throw new Refus(401, 'Accès refusé'); }
    echecs.delete(ip);
  }
  const porteur = req => /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1] || '';

  function corps(req) {
    return new Promise((ok, ko) => {
      const morceaux = []; let n = 0;
      req.on('data', m => { n += m.length; if (n <= CORPS_MAX) morceaux.push(m); });
      req.on('end', () => {
        if (n > CORPS_MAX) return ko(new Refus(413, 'Trop gros'));
        try { const v = JSON.parse(Buffer.concat(morceaux).toString('utf8')); if (!v || typeof v !== 'object') throw 0; ok(v); }
        catch { ko(new Refus(400, 'JSON invalide')); }
      });
      req.on('error', ko);
    });
  }

  async function traiter(req, url) {
    if (req.method === 'GET' && url.pathname === '/sante') return [200, { ok: true, tempsReel: ecoute }];
    if (req.method === 'GET' && url.pathname === '/docs') {
      const d = new Date(url.searchParams.get('depuis') || 0);
      if (isNaN(d)) throw new Refus(400, 'Date invalide');
      return [200, await base.depuis(d.toISOString())];
    }
    if (req.method === 'POST' && url.pathname === '/admin') {
      const jeton = porteur(req);
      if (jeton) verifierAdmin(req, jeton, jetonAdmin || '');
      else verifierAdmin(req, String((await corps(req)).mdp || '').trim(), motDePasse);
      return [200, { jeton: jetonAdmin }];
    }
    if (req.method === 'POST' && url.pathname === '/docs') {
      const { path, data } = await corps(req);
      if (typeof path !== 'string' || !(JOUEURS.test(path) || ADMIN.test(path))) throw new Refus(400, 'Chemin invalide');
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Refus(400, 'Données invalides');
      if (ADMIN.test(path)) {
        if (!porteur(req)) throw new Refus(403, 'Réservé à l’admin');
        verifierAdmin(req, porteur(req), jetonAdmin || '');
      }
      return [200, [await base.ecrire(path, data)]];
    }
    throw new Refus(404, 'Introuvable');
  }

  const http = creerHttp(async (req, res) => {
    const origine = req.headers.origin;
    const entetes = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
    if (origines.includes(origine)) entetes['Access-Control-Allow-Origin'] = origine;
    const repondre = (code, v) => { res.writeHead(code, entetes); res.end(v === undefined ? undefined : JSON.stringify(v)); };
    try {
      if (!permise(origine)) throw new Refus(403, 'Origine refusée');
      if (req.method === 'OPTIONS') {
        Object.assign(entetes, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600' });
        return repondre(204);
      }
      repondre(...await traiter(req, new URL(req.url, 'http://local')));
    } catch (e) {
      if (!(e instanceof Refus)) log('Erreur : ' + e.message);
      repondre(e instanceof Refus ? e.code : 500, { erreur: e instanceof Refus ? e.message : 'Erreur du serveur' });
    }
  });

  // ---- Temps réel
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let ecoute = false, file = Promise.resolve();
  const envoyer = (ws, texte) => { if (ws.readyState === 1) ws.send(texte); };
  http.on('upgrade', (req, socket, tete) => {
    if (new URL(req.url, 'http://local').pathname !== '/ws' || !permise(req.headers.origin)) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    wss.handleUpgrade(req, socket, tete, ws => {
      ws.vivant = true; ws.on('pong', () => { ws.vivant = true; }); ws.on('error', () => {});
      if (ecoute) envoyer(ws, '{"type":"pret"}'); else ws.close(1013);   // sans écoute : le jeu reste en interrogation
    });
  });
  const abonnement = base.ecouter({
    pret: () => { ecoute = true; },
    coupe: () => { ecoute = false; for (const ws of wss.clients) ws.close(1013); },
    ecrit: path => {   // à la file : les écritures sont diffusées dans l'ordre
      file = file.then(async () => {
        const row = await base.lire(path); if (!row) return;
        const texte = JSON.stringify({ type: 'doc', row });
        for (const ws of wss.clients) envoyer(ws, texte);
      }).catch(e => log('Diffusion : ' + e.message));
    },
  });
  const battement = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.vivant) { ws.terminate(); continue; }
      ws.vivant = false; ws.ping(); envoyer(ws, '{"type":"ping"}');   // le message sert au navigateur à repérer une connexion morte
    }
  }, BATTEMENT_MS);

  return {
    http,
    fermer: async () => {
      clearInterval(battement); await abonnement.fermer();
      for (const ws of wss.clients) ws.terminate();
      http.closeAllConnections(); await new Promise(r => http.close(r));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { DATABASE_URL, ADMIN_MOT_DE_PASSE = '', ORIGINES = 'https://yvanngn.github.io', ORIGINES_SITE = 'https://zedtk.com,https://www.zedtk.com', PORT = '3300', HOST = '127.0.0.1' } = process.env;
  if (!DATABASE_URL) { console.error('DATABASE_URL manquant (voir .env.example).'); process.exit(1); }
  if (ADMIN_MOT_DE_PASSE.trim().length < 4) console.warn('ADMIN_MOT_DE_PASSE absent ou trop court : personne ne pourra être admin.');
  const base = creerBase(DATABASE_URL);
  await base.migrer();
  creerServeur({ base, motDePasse: ADMIN_MOT_DE_PASSE.trim(), origines: liste(ORIGINES), site: liste(ORIGINES_SITE) })
    .http.listen(+PORT, HOST, () => console.log(`Le Défi : serveur sur ${HOST}:${PORT}`));
}
