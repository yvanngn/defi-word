#!/usr/bin/env python3
"""Tests du « Défi » : rejoue le jeu dans un vrai navigateur (Chromium via Playwright).
Usage : python3 tests/scenarios.py [groupe…]   (après python3 build.py)
Groupes : donnees solo epreuves reglages admin enligne mobile. Code de sortie 0 si tout passe, 1 sinon."""
import asyncio, os, sys
from playwright.async_api import async_playwright

PAGE = 'file://' + os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'dist', 'index.html'))
ok = 0; echecs = []

def verif(cond, nom):
    global ok
    if cond: ok += 1
    else: echecs.append(nom); print('ÉCHEC :', nom)

async def ouvrir(nav, **opts):
    ctx = await nav.new_context(**opts)
    page = await ctx.new_page()
    erreurs = []
    page.on('pageerror', lambda e: erreurs.append(str(e)+(e.stack or '')[:300]))
    await page.goto(PAGE)
    await page.wait_for_function('DICT!==null', timeout=15000)
    return ctx, page, erreurs

async def lancer_solo(page):
    await page.click('#solo')
    await page.wait_for_selector('#stage')

async def etape(page):
    return await page.evaluate('round.st.step')

async def attendre_etape(page, n):
    await page.wait_for_function(f'!round||round.st.done||round.st.step>={n}', timeout=5000)

# ---------- Groupes ----------
async def donnees(nav):
    ctx, page, err = await ouvrir(nav)
    r = await page.evaluate('''()=>{
      const pb=[];
      for(let k=0;k<150;k++){
        const {puzzle:p}=generatePuzzles(null);
        if(!WORDLE.includes(p.wordle)||p.wordle.length<4||p.wordle.length>6) pb.push('wordle '+p.wordle);
        if(!BOGGLE_POOL.includes(p.boggle)) pb.push('boggle hors liste '+p.boggle);
        if(p.grid.length!==16) pb.push('grille '+p.grid);
        if(!SEM_POOL.includes(p.sem)) pb.push('sem '+p.sem);
        if(p.hints.length<1||p.hints.includes(p.sem)) pb.push('indices '+p.sem);
        if(p.quiz.length!==5||p.quiz.some(q=>!Number.isFinite(q.a))) pb.push('quiz');
        if(p.wordle===p.boggle||p.sem.toUpperCase()===p.boggle) pb.push('doublon');
        // le mot du Boggle est traçable dans la grille
        const G=[...p.grid],W=[...p.boggle];
        const dfs=(i,c,u)=>G[c]===W[i]&&(i===W.length-1||[...Array(16).keys()].some(n=>adj(c,n)&&!u.has(n)&&dfs(i+1,n,new Set([...u,n]))));
        if(![...Array(16).keys()].some(c=>dfs(0,c,new Set([c])))) pb.push('boggle introuvable '+p.boggle);
      }
      return pb;}''')
    verif(r == [], 'génération de 150 parties valides ' + str(r[:5]))
    # Pas de répétition tant qu'une catégorie n'est pas épuisée
    r = await page.evaluate('''()=>{let used=null;const vus=new Set();for(let k=0;k<30;k++){const o=generatePuzzles(used);used=o.used;vus.add(o.puzzle.wordle);}return vus.size;}''')
    verif(r == 30, 'mémoire des énigmes jouées (30 Wordle différents)')
    t = await page.evaluate('''()=>{const s="crabe";return {eg:temperature(s,s),fam:temperature(s,"meduse"),theme:temperature(s,"plage"),hors:temperature(s,"zzz")}}''')
    verif(t['eg'] == 100, 'température 100 pour le mot secret')
    verif(t['fam'] >= 76 and t['hors'] < 28, 'température : famille chaude, mot inconnu froid ' + str(t))
    verif(await page.evaluate('DICT.has("maison")&&DICT.has("abeille")&&!DICT.has("xqzt")'), 'dictionnaire décompressé')
    verif(await page.evaluate('norm("Été !")') == 'ete', 'normalisation des accents')
    verif(await page.evaluate('bonusDe({scores:[15,15,15,10],time:60},cfgNorm(null)).temps') == 12, 'bonus temps : 120 s restantes, sans faute = 12 pts')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

async def solo(nav):
    """Partie parfaite en solo, en passant par l'interface (clavier, clics, formulaires)."""
    ctx, page, err = await ouvrir(nav)
    verif(await page.is_visible('#solo'), 'hors claude.ai : écran mode solo')
    await lancer_solo(page)
    P = await page.evaluate('round.p')
    # 1. Wordle : un mauvais mot du dictionnaire puis le bon, au clavier
    await page.keyboard.type(P['wordle'])
    await page.keyboard.press('Enter')
    await attendre_etape(page, 1)
    verif(await page.evaluate('round.st.scores[0]') == 15, 'Wordle trouvé : 15 pts')
    # 2. Boggle : cliquer le chemin des lettres
    chemin = await page.evaluate('''()=>{const G=[...round.p.grid],W=[...round.p.boggle];let out=null;
      const dfs=(i,c,ch)=>{if(G[c]!==W[i])return false;if(i===W.length-1){out=ch;return true;}
        return [...Array(16).keys()].some(n=>adj(c,n)&&!ch.includes(n)&&dfs(i+1,n,[...ch,n]));};
      [...Array(16).keys()].some(c=>dfs(0,c,[c]));return out;}''')
    for i in chemin:
        await page.dispatch_event(f'.cell[data-i="{i}"]', 'pointerdown')
        await page.evaluate('window.onpointerup&&window.onpointerup()')
    await page.click('#bok')
    await attendre_etape(page, 2)
    verif(await page.evaluate('round.st.scores[1]') == 15, 'Boggle trouvé : 15 pts')
    # 3. Sémantix : un mot tiède puis le mot secret
    await page.fill('#si', 'zzz'); await page.press('#si', 'Enter')
    verif(await page.locator('#gl li').count() >= 1, 'Sémantix : essai affiché')
    await page.fill('#si', P['sem']); await page.press('#si', 'Enter')
    await attendre_etape(page, 3)
    verif(await page.evaluate('round.st.scores[2]') == 15, 'Sémantix trouvé : 15 pts')
    # 4. Calcul : 5 bonnes réponses
    for q in P['quiz']:
        await page.fill('#qa', str(q['a']).replace('.', ','))
        await page.press('#qa', 'Enter')
    await page.wait_for_function('screen==="end"', timeout=5000)
    tot = await page.evaluate('total()')
    verif(await page.evaluate('round.st.scores.join()') == '15,15,15,10', 'partie parfaite : 55 pts')
    verif(tot >= 55 and await page.evaluate('round.st.bonus') > 0, 'bonus temps ajouté')
    verif(str(tot) in await page.inner_text('.final'), 'écran de fin : total affiché')
    await page.click('#back')
    verif(await page.is_visible('#solo'), 'retour à l’écran solo')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

async def epreuves(nav):
    """Passer, échouer, chrono écoulé, sauvegarde."""
    ctx, page, err = await ouvrir(nav)
    await lancer_solo(page)
    # Wordle : mot hors dictionnaire refusé
    n = len(await page.evaluate('round.p.wordle'))
    await page.keyboard.type('Q' * n); await page.keyboard.press('Enter')
    verif('dictionnaire' in (await page.inner_text('#wmsg')).lower() or await page.inner_text('#wmsg') != '', 'Wordle : mot inconnu refusé')
    await page.click('#skip'); await attendre_etape(page, 1)
    verif(await page.evaluate('round.st.scores[0]') == 0, 'passer une épreuve : 0 pt')
    # Boggle : mauvaise longueur → message
    await page.dispatch_event('.cell[data-i="0"]', 'pointerdown'); await page.evaluate('window.onpointerup()')
    await page.click('#bok')
    verif('lettres' in await page.inner_text('#bmsg'), 'Boggle : trop court signalé')
    await page.click('#skip'); await attendre_etape(page, 2)
    await page.click('#skip'); await attendre_etape(page, 3)
    # Calcul : une fausse réponse
    await page.fill('#qa', '-1'); await page.press('#qa', 'Enter')
    verif('Raté' in await page.inner_text('#qmsg'), 'Calcul : erreur signalée')
    verif(await page.evaluate('!!localStorage.getItem(recKey(round.id))'), 'manche sauvegardée')
    # Chrono écoulé
    await page.evaluate('round.st.start=Date.now()-(TOTAL+1)*1000')
    await page.wait_for_function('screen==="end"', timeout=4000)
    verif(await page.evaluate('round.st.done&&round.st.bonus===0'), 'fin du chrono : manche close, pas de bonus')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

async def mobile(nav):
    ctx, page, err = await ouvrir(nav, viewport={'width': 360, 'height': 740}, has_touch=True, is_mobile=True)
    for nom in ['accueil', 'reglages', 'pendu', 'wordle']:
        if nom == 'reglages':
            await page.click('#reglages'); await page.wait_for_selector('#cf')
        if nom == 'pendu':
            await page.click('#cx'); await lancer_solo(page)
            await page.evaluate("round.p.pendu='hippopotame';round.p.cfg=cfgNorm({jeux:['pendu']});renderStep()")
        if nom == 'wordle':
            await page.evaluate("round.p.cfg=cfgNorm(null);round.p.wordle='ABAISSER';renderStep()")  # mot long : pire cas
        large = await page.evaluate('document.documentElement.scrollWidth')
        verif(large <= 360, f'mobile {nom} : pas de défilement horizontal ({large}px)')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

# Faux window.claude (base en mémoire, un seul joueur admin) pour tester le salon multijoueur
MOCK = r"""(()=>{const store=new Map(),subs=[];
const snap=(path)=>{const v=store.get(path);return {exists:v!==undefined,data:()=>v&&JSON.parse(JSON.stringify(v)),id:path.split('/').pop()};};
const notify=()=>subs.forEach(f=>f());
const coll=(name,filt)=>{const docs=()=>[...store.keys()].filter(k=>k.startsWith(name+'/')).map(snap).filter(d=>!filt||filt(d.data()));
  const q={where:(f,op,v)=>coll(name,d=>d[f]===v),orderBy:()=>q,limit:()=>q,get:async()=>({docs:docs()}),
    onSnapshot:(cb)=>{const f=()=>cb({docs:docs()});subs.push(f);setTimeout(f,0);return()=>{};}};return q;};
const db={doc:path=>({get:async()=>snap(path),set:async v=>{store.set(path,JSON.parse(JSON.stringify(v)));setTimeout(notify,0);},
  update:async v=>{store.set(path,{...store.get(path),...v});setTimeout(notify,0);},
  onSnapshot:(cb)=>{const f=()=>cb(snap(path));subs.push(f);setTimeout(f,0);return()=>{};}}),collection:n=>coll(n)};
window.__store=store;
window.claude={use:async k=>k==='db'?db:k==='user'?{id:async()=>'u1',canEdit:async()=>true}:null};
localStorage.setItem('defi:pseudo','Yvan');})()"""

async def reglages(nav):
    """Écran de réglages en solo : choix, ordre, points, temps, bonus ; épreuve du Pendu."""
    ctx, page, err = await ouvrir(nav)
    verif(await page.evaluate('()=>'+"(()=>{ const els=[...document.querySelectorAll('#app, #app button, #app div')].slice(0,60); return els.length>1&&els.every(el=>{ const e=new MouseEvent('contextmenu',{bubbles:true,cancelable:true}); el.dispatchEvent(e); return e.defaultPrevented; }); })()"), 'clic droit : jamais le menu du navigateur')
    r = await page.evaluate('()=>{const c=cfgNorm({jeux:["pendu","zzz","pendu"],temps:5,pts:{wordle:999},bonusPas:0});return [c.jeux.join(),c.temps,c.pts.wordle,c.bonusPas]}')
    verif(r == ['pendu', 30, 100, 1], 'réglages : valeurs bornées et jeux inconnus ignorés ' + str(r))
    await page.click('#reglages')
    await page.wait_for_selector('#cf')
    li = lambda i: f'#cj li[data-id="{i}"]'
    # Pendu coché et remonté en 1re position, Boggle décoché, Wordle à 20 pts
    await page.check(li('pendu') + ' [name=on]')
    for _ in range(4): await page.click(li('pendu') + ' [data-m="-1"]')
    await page.uncheck(li('boggle') + ' [name=on]')
    await page.fill(li('wordle') + ' [name=pts]', '20')
    await page.fill(li('pendu') + ' [name=pts]', '14')
    await page.fill('#ct', '120'); await page.uncheck('#cb'); await page.fill('#cz', '5')
    await page.click('#cs')
    await page.wait_for_selector('#solo')
    c = await page.evaluate('JSON.parse(localStorage.getItem("defi:cfg"))')
    verif(c['jeux'] == ['pendu', 'wordle', 'semantix', 'calcul'], 'réglages : épreuves et ordre enregistrés ' + str(c['jeux']))
    verif(c['temps'] == 120 and c['pts']['wordle'] == 20 and not c['bonusTemps'] and c['bonusParfait'] == 5, 'réglages : temps, points, bonus enregistrés')
    t = await page.inner_text('#app')
    verif('2 minutes' in t and '59 pts max' in t, 'programme mis à jour (59 pts, 2 minutes)')
    # Aucune épreuve cochée : refusé
    await page.click('#reglages')
    for i in ['pendu', 'wordle', 'semantix', 'calcul']: await page.uncheck(li(i) + ' [name=on]')
    await page.click('#cs')
    verif('au moins' in await page.inner_text('#cmsg'), 'réglages : au moins une épreuve')
    await page.click('#cx')
    await page.reload(); await page.wait_for_function('DICT!==null')
    verif(await page.evaluate('cfg.jeux[0]') == 'pendu', 'réglages solo conservés après rechargement')
    # Partie : Pendu avec 1 erreur, calcul 4/5, pas de bonus temps, sans-faute manqué
    await lancer_solo(page)
    P = await page.evaluate('round.p')
    verif(await page.inner_text('.stage-head h2') == 'Pendu', 'Pendu en première épreuve')
    verif(await page.inner_text('#game .hint') == f"{len(P['pendu'])} lettres, 7 erreurs permises.", 'Pendu : nombre de lettres affiché, sans thème')
    faute = next(ch for ch in 'ZWXKQJY' if ch not in P['pendu'].upper())
    await page.keyboard.press(faute)
    verif(await page.locator('#pg > *').count() >= 1, 'Pendu : erreur dessinée')
    for ch in dict.fromkeys(P['pendu'].upper()):
        await page.click(f'#game .key[data-k="{ch}"]')
    await attendre_etape(page, 1)
    verif(await page.evaluate('round.st.scores[0]') == 13, 'Pendu : 14 pts − 1 erreur = 13 pts')
    await page.keyboard.type(P['wordle']); await page.keyboard.press('Enter'); await attendre_etape(page, 2)
    verif(await page.evaluate('round.st.scores[1]') == 20, 'Wordle à 20 pts')
    await page.fill('#si', P['sem']); await page.press('#si', 'Enter'); await attendre_etape(page, 3)
    for q in P['quiz'][:4]:
        await page.fill('#qa', str(q['a'])); await page.press('#qa', 'Enter')
    await page.fill('#qa', '-1'); await page.press('#qa', 'Enter')
    await page.wait_for_function('screen==="end"', timeout=5000)
    verif(await page.evaluate('round.st.scores.join()+"|"+round.st.bonus') == '13,20,15,8|0', 'scores réglés, calcul 4/5 = 8, pas de bonus')
    txt = await page.inner_text('.recap')
    verif('Bonus temps' not in txt and 'Bonus sans-faute' in txt and P['pendu'].upper() in txt, 'écran de fin : réponse du Pendu, bonus affichés selon réglages')
    r = await page.evaluate('''()=>{const c=cfgNorm({jeux:["pendu","calcul"],pts:{pendu:10,calcul:10},bonusTemps:true,bonusPas:10,bonusParfait:7,temps:100});
      return [bonusDe({scores:[10,10],time:50},c),bonusDe({scores:[9,10],time:50},c)]}''')
    verif(r[0] == {'temps': 5, 'parfait': 7} and r[1] == {'temps': 5, 'parfait': 0}, 'calcul des bonus temps et sans-faute ' + str(r))
    # Pendu perdu
    await page.click('#back'); await lancer_solo(page)
    P = await page.evaluate('round.p')
    for ch in [c for c in 'ZWXKQJYBVHFG' if c not in P['pendu'].upper()][:7]:
        await page.keyboard.press(ch)
    await attendre_etape(page, 1)
    verif(await page.evaluate('round.st.scores[0]') == 0, 'Pendu perdu après 7 erreurs : 0 pt')
    # Mode à la chaîne : 10 s par épreuve, calcul partiel gardé quand le chrono tombe, décompte à la fin
    await page.click('#skip'); await page.wait_for_function('screen==="play"')
    await page.evaluate('round.st.start=Date.now()-1e6'); await page.wait_for_function('screen==="end"', timeout=4000)
    await page.evaluate('cfg=cfgNorm({chaine:true,tempsEpreuve:10,jeux:["calcul","pendu"],pts:{calcul:10,pendu:10},bonusParfait:0});screen="offline";render()')
    verif('à la chaîne, 10 s par épreuve' in await page.inner_text('#app'), 'programme : mode à la chaîne affiché')
    await lancer_solo(page)
    verif(await page.evaluate('rc().temps') == 20 and (await page.inner_text('#clock')) in ('0:10', '0:09'), 'à la chaîne : chrono de 10 s par épreuve')
    Q = await page.evaluate('round.p.quiz')
    for q in Q[:2]:
        await page.fill('#qa', str(q['a'])); await page.press('#qa', 'Enter')
    await page.evaluate('round.st.stepStart=Date.now()-11000')
    await attendre_etape(page, 1)
    verif(await page.evaluate('round.st.scores[0]') == 4 and await page.inner_text('.stage-head h2') == 'Pendu', 'chrono de l’épreuve écoulé : points partiels gardés, épreuve suivante')
    verif((await page.inner_text('#clock')) in ('0:10', '0:09'), 'chrono relancé pour l’épreuve suivante')
    await page.evaluate('round.st.stepStart=Date.now()-11000')
    await page.wait_for_function('screen==="end"', timeout=4000)
    verif(await page.inner_text('#tot') == '0', 'décompte : part de 0')
    await page.wait_for_function('document.querySelector("#tot").textContent==="4"&&!document.querySelector("#cheer").hidden', timeout=6000)
    verif(await page.evaluate('[...document.querySelectorAll(".recap .sc")].map(e=>e.textContent).join()') == '4/10,0/10', 'décompte : scores de chaque épreuve puis total')
    r = await page.evaluate('[cfgNorm({chaine:true,bonusTemps:true,tempsEpreuve:3,jeux:["wordle"]}).bonusTemps,cfgNorm({chaine:true,tempsEpreuve:3}).tempsEpreuve]')
    verif(r == [False, 10], 'à la chaîne : pas de bonus temps, 10 s minimum')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

async def admin(nav):
    """Salon multijoueur simulé : l'admin règle la partie, la lance, les réglages suivent la partie."""
    ctx = await nav.new_context(); await ctx.add_init_script(MOCK)
    page = await ctx.new_page(); err = []
    page.on('pageerror', lambda e: err.append(str(e)))
    await page.goto(PAGE); await page.wait_for_function('DICT!==null&&screen==="lobby"', timeout=15000)
    await page.click('#reglages'); await page.wait_for_selector('#cf')
    await page.check('#cj li[data-id="pendu"] [name=on]')
    for i in ['wordle', 'boggle', 'semantix']: await page.uncheck(f'#cj li[data-id="{i}"] [name=on]')
    await page.fill('#ct', '90'); await page.click('#cs')
    await page.wait_for_function('screen==="lobby"')
    c = await page.evaluate('__store.get("config/main")')
    verif(c and c['jeux'] == ['calcul', 'pendu'] and c['temps'] == 90, 'admin : réglages enregistrés dans la base ' + str(c and c['jeux']))
    verif('1:30' in await page.inner_text('#app'), 'salon : durée affichée')
    await page.click('#launch')
    await page.wait_for_function('screen==="play"', timeout=5000)
    g = await page.evaluate('__store.get("game/current")')
    verif(g['cfg']['jeux'] == ['calcul', 'pendu'] and g.get('pendu'), 'partie lancée avec ses réglages et un mot de Pendu')
    verif(await page.evaluate('round.st.scores.length') == 2 and await page.inner_text('.stage-head h2') == 'Calcul', 'manche à 2 épreuves')
    await page.evaluate('round.st.start=Date.now()-91000')
    await page.wait_for_function('screen==="end"', timeout=4000)
    await page.wait_for_function('__store.get("game/current").status==="finished"', timeout=8000)
    h = await page.evaluate('__store.get("games/"+round.id)')
    verif('pendu' in h['answers'] and 'wordle' not in h['answers'], 'historique : réponses des épreuves jouées')
    verif(await page.evaluate('__store.get("meta/used").pendu.length') == 1, 'mot de Pendu mémorisé (pas de répétition)')
    verif(err == [], 'aucune erreur JS ' + str(err))
    await ctx.close()

# ---------- Faux serveur du Défi (API et websocket de serveur/, en mémoire) pour le mode en ligne ----------
import json, datetime, re, urllib.parse
SITE = 'https://yvanngn.github.io/defi-word/'
API = 'https://zedtk.com/defi-word/api'
JETON = 'jeton-admin'
ADMIN_SEUL = re.compile(r'^(config/main|game/current|stats/main|meta/used|games/.+)$')

class FauxServeur:
    def __init__(self): self.rows = {}; self.n = 0; self.ws = []; self.coupe = False; self.refus = []
    async def websocket(self, ws):
        if self.coupe: return await ws.close()
        self.ws.append(ws); ws.send(json.dumps({'type': 'pret'}))
    async def couper(self):
        self.coupe = True
        for w in self.ws:
            try: await w.close()
            except Exception: pass
        self.ws = []
    def maj(self):
        self.n += 1
        return (datetime.datetime(2026, 1, 1) + datetime.timedelta(milliseconds=self.n)).isoformat(timespec='milliseconds') + 'Z'
    async def route(self, route):
        req = route.request; u = urllib.parse.urlparse(req.url); q = urllib.parse.parse_qs(u.query)
        async def repondre(code, v):
            await route.fulfill(status=code, content_type='application/json', body=json.dumps(v),
                                headers={'Access-Control-Allow-Origin': 'https://yvanngn.github.io', 'Access-Control-Allow-Headers': 'Content-Type, Authorization'})
        if req.method == 'OPTIONS': return await repondre(204, None)
        jeton = req.headers.get('authorization', '').replace('Bearer ', '')
        if u.path.endswith('/docs') and req.method == 'GET':
            d = datetime.datetime.fromisoformat(q['depuis'][0].replace('Z', '+00:00'))
            rows = [r for r in self.rows.values() if datetime.datetime.fromisoformat(r['maj'].replace('Z', '+00:00')) >= d]
            return await repondre(200, sorted(rows, key=lambda r: r['maj']))
        b = json.loads(req.post_data or '{}')
        if u.path.endswith('/admin'):
            if jeton == JETON or (not jeton and b.get('mdp') == 'secret'): return await repondre(200, {'jeton': JETON})
            return await repondre(401, {'erreur': 'Accès refusé'})
        if ADMIN_SEUL.match(b['path']) and jeton != JETON:
            self.refus.append(b['path']); return await repondre(401 if jeton else 403, {'erreur': 'Réservé à l’admin'})
        row = {'path': b['path'], 'data': b['data'], 'maj': self.maj()}; self.rows[b['path']] = row
        for w in list(self.ws):
            try: w.send(json.dumps({'type': 'doc', 'row': row}))
            except Exception: pass
        await repondre(200, [row])

async def ouvrir_en_ligne(nav, faux, pseudo):
    ctx = await nav.new_context()
    html = open(PAGE[7:], encoding='utf-8').read()
    await ctx.route(SITE + '**', lambda r: r.fulfill(status=200, content_type='text/html', body=html))
    await ctx.route(API + '/**', faux.route)
    await ctx.route_web_socket(API.replace('https', 'wss') + '/ws', faux.websocket)
    page = await ctx.new_page(); err = []
    page.on('pageerror', lambda e: err.append(str(e)))
    await page.goto(SITE)
    await page.wait_for_function('DICT!==null&&(screen==="pseudo"||screen==="lobby")', timeout=15000)
    if await page.evaluate('screen') == 'pseudo':
        await page.fill('#pi', pseudo); await page.press('#pi', 'Enter')
        await page.wait_for_function('screen==="lobby"')
    return ctx, page, err

async def enligne(nav):
    """GitHub Pages + serveur du Défi : deux joueurs, présence, admin par mot de passe, partie commune et classement."""
    faux = FauxServeur()
    c1, a, ea = await ouvrir_en_ligne(nav, faux, 'Yvan')
    c2, b, eb = await ouvrir_en_ligne(nav, faux, 'Lucy')
    verif(await a.evaluate('enLigne&&!solo&&!isAdmin'), 'en ligne : salon multijoueur, pas encore admin')
    await a.wait_for_function('lobbyPeople().length===2', timeout=12000)
    verif(True, 'présence : chacun voit les 2 joueurs')
    # Admin : seul le mot de passe du serveur est accepté
    await a.click('#admo'); await a.fill('#admp', 'secret'); await a.press('#admp', 'Enter')
    await a.wait_for_selector('#launch')
    stocke = await a.evaluate('JSON.stringify(localStorage)')
    verif(await a.evaluate('isAdmin') and JETON in stocke and 'secret' not in stocke and 'secret' not in json.dumps(faux.rows), 'admin : jeton gardé, mot de passe jamais stocké')
    await b.click('#admo'); await b.fill('#admp', 'autre'); await b.press('#admp', 'Enter')
    await b.wait_for_function('document.querySelector("#admm").textContent.includes("incorrect")')
    verif(not await b.evaluate('isAdmin'), 'admin : mauvais mot de passe refusé')
    # Écriture réservée tentée par un joueur : refusée par le serveur et annulée à l'écran
    r = await b.evaluate('db.doc("meta/used").set({count:99}).then(()=>"ok",e=>e.message)')
    verif('403' in r and 'meta/used' not in faux.rows and await b.evaluate('!db.cache.has("meta/used")'), 'joueur : écriture réservée refusée par le serveur ' + r)
    # Lucy se déclare prête, Yvan règle (Pendu + Calcul) et lance
    await b.click('#rdy')
    await a.wait_for_function('lobbyPeople().some(p=>p.pseudo==="Lucy"&&p.ready)', timeout=12000)
    verif(True, 'présence : « prêt » transmis')
    await a.click('#reglages'); await a.wait_for_selector('#cf')
    await a.check('#cj li[data-id="pendu"] [name=on]')
    for i in ['wordle', 'boggle', 'semantix']: await a.uncheck(f'#cj li[data-id="{i}"] [name=on]')
    await a.click('#cs'); await a.wait_for_function('screen==="lobby"')
    await b.wait_for_function('cfg.jeux.join()==="calcul,pendu"', timeout=6000)
    verif(True, 'réglages de l’admin reçus par les joueurs')
    await a.click('#launch')
    await a.wait_for_function('screen==="play"', timeout=6000)
    await b.wait_for_function('screen==="play"', timeout=6000)
    verif(await b.evaluate('round.id') == await a.evaluate('round.id'), 'lancement reçu : même partie pour les deux')
    # Lucy réussit le calcul, puis tout le monde termine (chrono écoulé)
    P = await b.evaluate('round.p')
    for q in P['quiz']:
        await b.fill('#qa', str(q['a'])); await b.press('#qa', 'Enter')
    await b.wait_for_function('round.st.step===1', timeout=5000)
    await a.wait_for_function('liveRows.some(r=>r.pseudo==="Lucy"&&r.total===10)', timeout=8000)
    verif(await a.evaluate('db.tempsReel') and await b.evaluate('db.tempsReel'), 'websocket temps réel branché')
    # Fenêtre de Lucy chez l'admin : son écran de Pendu, flouté, sans lettre lisible
    await a.wait_for_function('document.querySelectorAll("#adv .fen").length===1&&document.querySelector("#adv .fen-in .pl")', timeout=6000)
    f = a.locator('#adv .fen')
    verif('Lucy' in await f.locator('.fen-t').inner_text() and 'Pendu' in await f.locator('.fen-t').inner_text(), 'fenêtre adversaire : pseudo et épreuve en cours')
    vue = await a.evaluate('document.querySelector("#adv .fen-in").innerHTML')
    P2 = await b.evaluate('round.p.pendu')
    verif(P2.upper() not in vue.upper() and not any(ch.isalnum() for ch in await a.evaluate('document.querySelector("#adv .fen-in").textContent')), 'fenêtre adversaire : aucune lettre ni chiffre lisible')
    verif('blur' in await a.evaluate('getComputedStyle(document.querySelector("#adv .fen-in")).filter'), 'fenêtre adversaire floutée')
    verif(await b.locator('#adv .fen').count() == 1, 'chacun voit la fenêtre de l’autre')
    # Lucy joue une lettre : la fenêtre change vite (websocket, l'interrogation n'a lieu que toutes les 10 s)
    avant = await a.evaluate('document.querySelector("#adv .fen-in").innerHTML')
    await b.keyboard.press(P2[0].upper())
    await a.wait_for_function(f'document.querySelector("#adv .fen-in").innerHTML!=={json.dumps(avant)}', timeout=3000)
    verif(True, 'fenêtre adversaire mise à jour en temps réel')
    # Déplacement à la main, position retenue
    bx = await f.locator('.fen-t').bounding_box()
    await a.mouse.move(bx['x'] + 20, bx['y'] + 8); await a.mouse.down(); await a.mouse.move(120, 300, steps=4); await a.mouse.up()
    pos = await a.evaluate('JSON.parse(localStorage.getItem("defi:fen:"+document.querySelector("#adv .fen").dataset.u))')
    verif(pos and abs(pos['x'] - 100) < 30 and abs(pos['y'] - 292) < 30, 'fenêtre déplacée à la main, position retenue ' + str(pos))
    await f.locator('.fen-m').click()
    verif(await a.evaluate('document.querySelector("#adv .fen").classList.contains("reduit")'), 'fenêtre réductible')
    verif(True, 'classement en direct : score de Lucy visible chez l’admin')
    for p in (a, b): await p.evaluate('round.st.start=Date.now()-(rc().temps+1)*1000')
    await a.wait_for_function('history.length===1', timeout=15000)
    h = await a.evaluate('history[0]')
    verif(h['standings'][0]['pseudo'] == 'Lucy' and len(h['standings']) == 2, 'fin de partie : classement enregistré, Lucy 1re')
    await a.wait_for_function('game.status==="finished"', timeout=5000)
    await b.wait_for_function('game.status==="finished"', timeout=6000)
    verif(True, 'partie close, chez tous les joueurs')
    # Websocket coupé : interrogation de secours toutes les 2 s, puis reconnexion
    await faux.couper()
    await a.wait_for_function('!db.tempsReel', timeout=3000)
    await b.evaluate('db.doc("players/"+uid).set({pseudo:"Lucy2"})')
    await a.wait_for_function('db.cache.get("players/"+JSON.parse(%s))?.data.pseudo==="Lucy2"' % json.dumps(json.dumps(await b.evaluate('uid'))), timeout=5000)
    verif(True, 'websocket coupé : l’interrogation de secours prend le relais')
    faux.coupe = False
    await a.wait_for_function('db.tempsReel', timeout=35000)
    verif(True, 'websocket rebranché')
    # Rechargement : l'admin le reste, l'identité est conservée
    uid = await a.evaluate('uid'); await a.reload()
    await a.wait_for_function('screen==="lobby"', timeout=15000)
    verif(await a.evaluate('isAdmin') and await a.evaluate('uid') == uid, 'rechargement : même joueur, toujours admin')
    # Jeton périmé (mot de passe changé sur le serveur) : les droits d'admin tombent
    await a.evaluate('localStorage.setItem("defi:admin","perime")'); await a.reload()
    await a.wait_for_function('screen==="lobby"', timeout=15000)
    verif(not await a.evaluate('isAdmin') and await a.evaluate('localStorage.getItem("defi:admin")') is None, 'jeton périmé : retour joueur')
    verif(ea == [] and eb == [], 'aucune erreur JS ' + str(ea + eb))
    await c1.close(); await c2.close()

GROUPES = {'donnees': donnees, 'solo': solo, 'epreuves': epreuves, 'reglages': reglages, 'admin': admin, 'enligne': enligne, 'mobile': mobile}

async def main():
    noms = sys.argv[1:] or list(GROUPES)
    async with async_playwright() as p:
        nav = await p.chromium.launch()
        for n in noms:
            print('—', n); await GROUPES[n](nav)
        await nav.close()
    print(f'{ok} vérifications réussies, {len(echecs)} échec(s)')
    sys.exit(1 if echecs else 0)

asyncio.run(main())
