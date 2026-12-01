/* ================= Multijoueur hors claude.ai : serveur du Défi (dossier serveur/) ================= */
// Même interface que window.claude (db.doc / db.collection / room) pour que le reste du jeu n'y voie aucune différence.
// Documents (path, data, maj) gardés en PostgreSQL. Temps réel par websocket, interrogation toutes les POLL_MS s'il est coupé.
const SERVEUR={url:'https://zedtk.com/defi-word/api'};
const POLL_MS=2000, POLL_WS_MS=10000, RECOUVRE_MS=10000, PRESENCE_MS=8000, PRESENCE_TTL=25000, SILENCE_MS=60000;
const serveurOn=()=>!!SERVEUR.url&&typeof fetch==="function"&&/^https?:$/.test(location.protocol);
const cloneJ=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
// Requête vers le serveur ; le jeton d'admin est joint s'il y en a un
const appel=(chemin,corps)=>{const j=jetonAdmin(),h={};if(corps){h["Content-Type"]="application/json";if(j)h.Authorization="Bearer "+j;}
  return fetch(SERVEUR.url+chemin,corps?{method:"POST",headers:h,body:JSON.stringify(corps)}:{cache:"no-store"});};   // même URL à chaque tour : jamais de cache

function serveurDb(){
  const cache=new Map();        // path → {data, maj}
  const subs=new Set();         // fonctions rappelées après chaque mise à jour du cache
  let dernier="1970-01-01T00:00:00Z",horloge=0;   // dernier maj serveur vu (lecture incrémentale)
  const snap=path=>{const r=cache.get(path);return {exists:!!r,id:path.split("/").pop(),data:()=>r?cloneJ(r.data):undefined};};
  const notifier=()=>subs.forEach(f=>{try{f();}catch{}});
  // avancer=false pour nos propres écritures : une écriture d’un autre joueur peut avoir un maj plus ancien et ne pas encore être lue
  const ranger=(rows,avancer=true)=>{let chg=false;for(const r of rows){const old=cache.get(r.path);
      if(!old||JSON.stringify(old.data)!==JSON.stringify(r.data)||old.maj!==r.maj){cache.set(r.path,{data:r.data,maj:r.maj});chg=true;}
      if(avancer&&r.maj>dernier)dernier=r.maj;const t=Date.parse(r.maj);if(t>horloge)horloge=t;}
    return chg;};
  async function lire(){
    // Fenêtre de recouvrement : les transactions validées un peu après leur horodatage sont relues
    const depuis=new Date(Math.max(0,Date.parse(dernier)-RECOUVRE_MS)).toISOString();
    const r=await appel("/docs?depuis="+encodeURIComponent(depuis));
    if(!r.ok)throw new Error("Serveur "+r.status);
    if(ranger(await r.json()))notifier();
  }
  async function ecrire(path,data){
    const avant=cache.get(path),local={data:cloneJ(data),maj:avant?.maj||dernier};
    cache.set(path,local);notifier();
    const r=await appel("/docs",{path,data});
    if(!r.ok){
      if(r.status===401||r.status===403){   // réservé à l’admin : l’écriture affichée par avance est annulée
        if(cache.get(path)===local){if(avant)cache.set(path,avant);else cache.delete(path);notifier();}
        if(r.status===401)oublierAdmin();
      }
      throw new Error("Écriture refusée ("+r.status+")");
    }
    ranger(await r.json(),false);
  }
  // Abonnement : rappel immédiat puis à chaque changement réel du résultat
  const abonner=(calc,cb)=>{let prev=null;const f=()=>{const v=calc(),k=JSON.stringify(v.cle);if(k!==prev){prev=k;cb(v.snap);}};subs.add(f);setTimeout(f,0);return()=>subs.delete(f);};
  const coll=(name,filtre,tri,lim)=>{
    const docs=()=>{let d=[...cache.keys()].filter(k=>k.startsWith(name+"/")).map(snap).filter(s=>!filtre||filtre(s.data()));
      if(tri)d.sort((a,b)=>{const x=a.data()[tri.f],y=b.data()[tri.f];return (x>y?1:x<y?-1:0)*(tri.dir==="desc"?-1:1);});
      return lim?d.slice(0,lim):d;};
    return {
      where:(f,op,v)=>coll(name,d=>(!filtre||filtre(d))&&d&&d[f]===v,tri,lim),
      orderBy:(f,dir)=>coll(name,filtre,{f,dir},lim),
      limit:n=>coll(name,filtre,tri,n),
      get:async()=>{await lire().catch(()=>{});return {docs:docs()};},
      onSnapshot:cb=>abonner(()=>{const d=docs();return {cle:d.map(s=>[s.id,s.data()]),snap:{docs:d}};},cb)
    };
  };
  const db={
    doc:path=>({
      get:async()=>{await lire().catch(()=>{});return snap(path);},
      set:v=>ecrire(path,v),
      update:v=>ecrire(path,{...(cache.get(path)?.data||{}),...v}),
      onSnapshot:cb=>abonner(()=>({cle:cache.get(path)?.data??null,snap:snap(path)}),cb)
    }),
    collection:n=>coll(n),
    lire,
    maintenant:()=>horloge||Date.now(),   // horloge du serveur (dernier maj vu) pour la présence
    cache
  };
  // Interrogation : toutes les POLL_MS sans websocket, en filet de sécurité (POLL_WS_MS) quand le websocket est branché
  let dernierPoll=0;
  setInterval(()=>{const pas=db.tempsReel?POLL_WS_MS:POLL_MS;if(Date.now()-dernierPoll>=pas-50){dernierPoll=Date.now();lire().catch(()=>{});}},POLL_MS);
  db.recevoir=rows=>{if(ranger(rows,false))notifier();};
  db.tempsReel=false;
  return db;
}

// Présence (remplace room) : presence/<uid> réécrit toutes les PRESENCE_MS ; présent si vu il y a moins de PRESENCE_TTL
function serveurRoom(db){
  let pres=null,cbs=[];
  const peersDe=()=>{const now=db.maintenant();
    return [...db.cache.entries()].filter(([k,r])=>k.startsWith("presence/")&&now-Date.parse(r.maj)<PRESENCE_TTL&&r.data?.pseudo)
      .map(([k,r])=>({kind:"viewer",by:k.slice(9),presence:r.data,isMe:k.slice(9)===uid}));};
  db.collection("presence").onSnapshot(()=>{const p=peersDe();cbs.forEach(cb=>cb({peers:p}));});
  setInterval(()=>{if(pres)db.doc("presence/"+uid).set(pres).catch(()=>{});else{const p=peersDe();cbs.forEach(cb=>cb({peers:p}));}},PRESENCE_MS);
  return {
    onPeers:cb=>{cbs.push(cb);cb({peers:peersDe()});},
    presence:async data=>{pres=data;await db.doc("presence/"+uid).set(data);}
  };
}

// Identité locale (pas de compte) et droits d'admin : le mot de passe est vérifié par le serveur, qui rend un jeton
function uidLocal(){let u=null;try{u=localStorage.getItem("defi:uid");}catch{}
  if(!u){u="u"+Math.random().toString(36).slice(2,10)+Date.now().toString(36);try{localStorage.setItem("defi:uid",u);}catch{}}return u;}
let jetonMemoire=null;   // si le stockage du navigateur est indisponible
function jetonAdmin(){try{return localStorage.getItem("defi:admin")||jetonMemoire;}catch{return jetonMemoire;}}
function garderJeton(j){jetonMemoire=j;try{j?localStorage.setItem("defi:admin",j):localStorage.removeItem("defi:admin");}catch{}}
function oublierAdmin(){garderJeton(null);if(isAdmin){isAdmin=false;if(screen==="lobby")render();}}
async function adminLocal(){
  if(!jetonAdmin())return false;
  const r=await appel("/admin",{});
  if(r.status===401)garderJeton(null);
  return r.ok;
}
async function devenirAdmin(mdp){
  mdp=String(mdp||"").trim();if(mdp.length<4)return "4 caractères minimum.";
  garderJeton(null);
  const r=await appel("/admin",{mdp});
  if(!r.ok)return {401:"Mot de passe incorrect.",429:"Trop d’essais : réessaie dans 10 minutes.",503:"Admin non configuré sur le serveur."}[r.status]||"Connexion impossible.";
  garderJeton((await r.json()).jeton);
  isAdmin=true;
  db.doc("meta/used").onSnapshot(s=>{usedMeta=s.exists?s.data():null;if(screen==="lobby")renderAdminInfo();},()=>{});
  return "";
}

async function initServeur(){
  db=serveurDb();await db.lire();
  uid=uidLocal();
  room=serveurRoom(db);
  serveurTempsReel(db);
  user={id:async()=>uid,canEdit:adminLocal};
  enLigne=true;
}

/* ---- Websocket : chaque écriture arrive aussitôt chez tous. Coupure : reconnexion, et l'interrogation reprend toutes les 2 s. */
function serveurTempsReel(db){
  if(typeof WebSocket!=="function")return;
  let essai=0;
  const ouvrir=()=>{
    const ws=new WebSocket(SERVEUR.url.replace(/^http/,"ws")+"/ws");
    let veille=null,fini=false;
    const couper=()=>{if(fini)return;fini=true;clearTimeout(veille);db.tempsReel=false;ws.close();db.lire().catch(()=>{});
      setTimeout(ouvrir,Math.min(30000,1000*2**essai++));};
    // Aucun message (le serveur en envoie toutes les 25 s) : connexion morte, même si le navigateur ne le sait pas
    const surveiller=()=>{clearTimeout(veille);veille=setTimeout(couper,SILENCE_MS);};
    ws.onopen=surveiller;
    ws.onmessage=e=>{if(fini)return;surveiller();let m;try{m=JSON.parse(e.data);}catch{return;}
      if(m.type==="pret"){essai=0;db.tempsReel=true;db.lire().catch(()=>{});}   // rattrape ce qui a été écrit pendant la coupure
      if(m.type==="doc"&&m.row?.path)db.recevoir([m.row]);};
    ws.onclose=couper;
  };
  ouvrir();
}
