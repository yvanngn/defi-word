/* ================= Fenêtres des adversaires (multijoueur) ================= */
// Chaque joueur envoie une copie réduite de son écran d'épreuve (#game) : lettres et chiffres remplacés par « • »,
// attributs retirés (aucune réponse lisible), puis floutée chez les autres. Fenêtres déplaçables, position retenue.
const VUE_MS=700, VUE_MAX=9000;
let vueObs=null,vueTimer=null,vueHtml="";
function capturerVue(){
  const g=$("#game");if(!g)return "";
  const c=g.cloneNode(true);
  c.querySelectorAll(".kb,.hint,input,button,form .row,.msg,script").forEach(n=>n.remove());
  const net=n=>{
    if(n.nodeType===3){n.nodeValue=n.nodeValue.replace(/[A-Za-zÀ-ÿ0-9]/g,"•");return;}
    if(n.nodeType!==1)return n.remove();
    for(const a of [...n.attributes])if(!["class","style","viewBox","x1","x2","y1","y2","cx","cy","r","d","points"].includes(a.name))n.removeAttribute(a.name);
    [...n.childNodes].forEach(net);
  };
  [...c.childNodes].forEach(net);
  return c.innerHTML.replace(/\s+/g," ").slice(0,VUE_MAX);
}
function suivreVue(){
  if(vueObs)vueObs.disconnect();
  if(solo||!round)return;
  const g=$("#game");if(!g)return;
  const envoyer=()=>{vueTimer=null;const v=capturerVue();if(v!==vueHtml){vueHtml=v;pushLive();}};
  vueObs=new MutationObserver(()=>{if(!vueTimer)vueTimer=setTimeout(envoyer,VUE_MS);});
  vueObs.observe(g,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["class"]});
  vueHtml="";envoyer();
}

/* ---- Affichage ---- */
const posKey=id=>"defi:fen:"+id;
function lirePos(id){try{return JSON.parse(localStorage.getItem(posKey(id)));}catch{return null;}}
function renderAdversaires(){
  let box=document.getElementById("adv");
  const actif=!solo&&round&&screen==="play";
  if(!actif){if(box)box.remove();return;}
  if(!box){box=document.createElement("div");box.id="adv";document.body.appendChild(box);}
  const J=jeuxDe(rc());
  const autres=liveRows.filter(r=>r.uid!==uid&&r.gameId===round.id);
  const vus=new Set();
  const petit=innerWidth<700,L=petit?132:196,H=petit?118:168;
  autres.forEach((r,k)=>{
    vus.add(r.uid);
    let f=box.querySelector(`.fen[data-u="${CSS.escape(r.uid)}"]`);
    if(!f){
      f=document.createElement("div");f.className="fen";f.dataset.u=r.uid;
      f.innerHTML=`<div class="fen-t"><b></b><span class="fen-s"></span><button class="fen-m" aria-label="Réduire">–</button></div><div class="fen-c"><div class="fen-in"></div></div>`;
      box.appendChild(f);
      // Téléphone : fenêtres réduites (barre de titre seule) en haut, côte à côte ; ordinateur : colonne à droite
      const p=lirePos(r.uid)||{x:innerWidth-L-12-(petit?k*(L+8):0),y:petit?4:84+k*(H+10)};
      if(petit&&!lirePos(r.uid))f.classList.add("reduit");
      placer(f,p.x,p.y);
      deplacable(f,r.uid);
      f.querySelector(".fen-m").onclick=e=>{e.stopPropagation();f.classList.toggle("reduit");};
    }
    const g=J[Math.min(r.step||0,J.length-1)];
    f.style.setProperty("--c",r.done?"var(--ink)":g.c);
    f.querySelector("b").textContent=r.pseudo||"?";
    f.querySelector(".fen-s").textContent=r.done?`fini · ${r.total} pts`:`${g.name} · ${r.total} pts`;
    const inn=f.querySelector(".fen-in");
    const v=r.done?`<p class="fen-fin">Terminé</p>`:(r.vue||"");
    if(inn.dataset.v!==v){inn.innerHTML=v;inn.dataset.v=v;}
  });
  box.querySelectorAll(".fen").forEach(f=>{if(!vus.has(f.dataset.u))f.remove();});
}
function placer(f,x,y){
  const w=f.offsetWidth||196,h=f.offsetHeight||40;
  x=Math.max(0,Math.min(innerWidth-w,x));y=Math.max(0,Math.min(innerHeight-h,y));
  f.style.left=x+"px";f.style.top=y+"px";
}
function deplacable(f,id){
  const t=f.querySelector(".fen-t");
  t.onpointerdown=e=>{
    if(e.target.closest("button"))return;
    e.preventDefault();t.setPointerCapture?.(e.pointerId);
    const dx=e.clientX-f.offsetLeft,dy=e.clientY-f.offsetTop;f.classList.add("bouge");
    t.onpointermove=m=>placer(f,m.clientX-dx,m.clientY-dy);
    t.onpointerup=t.onpointercancel=()=>{t.onpointermove=t.onpointerup=t.onpointercancel=null;f.classList.remove("bouge");
      try{localStorage.setItem(posKey(id),JSON.stringify({x:f.offsetLeft,y:f.offsetTop}));}catch{}};
  };
}
addEventListener("resize",()=>document.querySelectorAll("#adv .fen").forEach(f=>placer(f,f.offsetLeft,f.offsetTop)));
