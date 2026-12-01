// Serveur du Défi contre une vraie base PostgreSQL (DATABASE_URL) : npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { creerBase } from '../base.js';
import { creerServeur } from '../serveur.js';

const PAGES = 'https://yvanngn.github.io', VPS = 'https://zedtk.com';
let base, serveur, url;
const id = 't' + Date.now().toString(36);
const attendre = ms => new Promise(r => setTimeout(r, ms));
const appel = async (chemin, { corps, jeton, origine = PAGES, methode } = {}) => {
  const r = await fetch(url + chemin, {
    method: methode || (corps ? 'POST' : 'GET'),
    headers: { Origin: origine, 'Content-Type': 'application/json', ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const t = await r.text();
  return { code: r.status, cors: r.headers.get('access-control-allow-origin'), json: t ? JSON.parse(t) : null };
};

before(async () => {
  base = creerBase(process.env.DATABASE_URL, () => {});
  await base.migrer(); await base.migrer();   // le schéma est rejouable
  serveur = creerServeur({ base, motDePasse: 'secret', site: [VPS], log: () => {} });
  await new Promise(r => serveur.http.listen(0, '127.0.0.1', r));
  url = 'http://127.0.0.1:' + serveur.http.address().port;
  for (let i = 0; i < 100 && !(await appel('/sante')).json.tempsReel; i++) await attendre(100);
});
after(async () => { await serveur?.fermer(); await base?.fermer(); });

test('CORS : GitHub Pages seulement, le site du VPS sans en-tête, le reste refusé', async () => {
  assert.equal((await appel('/docs')).cors, PAGES);
  const vps = await appel('/docs', { origine: VPS });
  assert.equal(vps.code, 200); assert.equal(vps.cors, null);
  assert.equal((await appel('/docs', { origine: 'https://exemple.test' })).code, 403);
  assert.equal((await appel('/docs', { methode: 'OPTIONS' })).code, 204);
});

test('écrire puis lire depuis une date', async () => {
  const w = await appel('/docs', { corps: { path: 'players/' + id, data: { pseudo: 'Yvan' } } });
  assert.equal(w.code, 200);
  const [row] = w.json;
  assert.match(row.maj, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const lus = (await appel('/docs?depuis=' + encodeURIComponent(row.maj))).json;
  assert.deepEqual(lus.find(r => r.path === row.path).data, { pseudo: 'Yvan' });
  assert.deepEqual((await appel('/docs?depuis=2999-01-01T00:00:00Z')).json, []);
  assert.equal((await appel('/docs?depuis=hier')).code, 400);
  assert.equal((await appel('/docs', { corps: { path: 'meta/admin', data: {} } })).code, 400);
  assert.equal((await appel('/docs', { corps: { path: 'players/x', data: [1] } })).code, 400);
});

test('admin : lancement, réglages et clôture réservés', async () => {
  for (const path of ['game/current', 'config/main', 'stats/main', 'meta/used', 'games/' + id]) {
    assert.equal((await appel('/docs', { corps: { path, data: {} } })).code, 403, path);
    assert.equal((await appel('/docs', { corps: { path, data: {} }, jeton: 'faux' })).code, 401, path);
  }
  assert.equal((await appel('/admin', { corps: { mdp: 'autre' } })).code, 401);
  const { json } = await appel('/admin', { corps: { mdp: 'secret' } });
  assert.ok(json.jeton && !json.jeton.includes('secret'));
  assert.equal((await appel('/admin', { methode: 'POST', jeton: json.jeton })).code, 200);
  assert.equal((await appel('/docs', { corps: { path: 'config/main', data: { temps: 180 } }, jeton: json.jeton })).code, 200);
});

test('websocket : chaque écriture est diffusée (LISTEN/NOTIFY), même au-delà de 8000 octets', async () => {
  const ws = new WebSocket(url.replace('http', 'ws') + '/ws', { origin: PAGES });
  const recus = [];
  ws.on('message', m => recus.push(JSON.parse(m)));
  await new Promise((ok, ko) => { ws.on('open', ok); ws.on('error', ko); });
  await appel('/docs', { corps: { path: 'live/' + id, data: { vue: 'x'.repeat(20000) } } });
  for (let i = 0; i < 50 && !recus.some(m => m.type === 'doc'); i++) await attendre(100);
  assert.equal(recus[0].type, 'pret');
  assert.equal(recus.find(m => m.row?.path === 'live/' + id).row.data.vue.length, 20000);
  ws.close();
  const refuse = new WebSocket(url.replace('http', 'ws') + '/ws', { origin: 'https://exemple.test' });
  await new Promise(ok => { refuse.on('error', ok); refuse.on('open', () => assert.fail('origine acceptée')); });
});

test('essais de mot de passe limités', async () => {
  let code;
  for (let i = 0; i < 11; i++) code = (await appel('/admin', { corps: { mdp: 'rate' } })).code;
  assert.equal(code, 429);
  assert.equal((await appel('/admin', { corps: { mdp: 'secret' } })).code, 429);
});
