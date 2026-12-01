/* ================= Une manche ================= */
function beginRound(g){
  round={id:g.id,p:g,st:{start:Date.now(),step:0,scores:cfgNorm(g.cfg).jeux.map(()=>0),done:false,time:0,stepStart:Date.now(),partiel:0}};
  ready=false;saveRound();startPlay();pushLive();
}
function startPlay(){screen="play";setPresence();render();startTimer();renderAdversaires();}
function remaining(){return rc().temps-(Date.now()-round.st.start)/1000;}
// À la chaîne : temps restant de l'épreuve en cours
function resteEpreuve(){return rc().tempsEpreuve-(Date.now()-(round.st.stepStart||round.st.start))/1000;}
function startTimer(){
  clearInterval(timerId);
  const tick=()=>{
    const ch=rc().chaine,r=ch?resteEpreuve():remaining(),tot=ch?rc().tempsEpreuve:rc().temps,vite=ch?10:20;
    const c=$("#clock"),b=$("#bar");
    if(c){c.textContent=fmt(Math.ceil(Math.max(0,r)));c.classList.toggle("hurry",r<=vite);}
    if(b){b.style.width=Math.max(0,r/tot*100)+"%";b.style.background=r<=vite?"var(--pink)":r<=tot/3?"var(--sun)":"var(--green)";}
    if(ch&&r<=0&&!round.st.done){advancing=false;advance(round.st.partiel||0,true);return;}
    if(remaining()<=0)finishRound();
  };
  tick();timerId=setInterval(tick,250);
}
function renderPlay(){
  if(remaining()<=0){finishRound();return;}
  app.innerHTML=`<div class="hud"><div class="hud-top"><span class="clock" id="clock">3:00</span><span class="score" id="score">${total()} pts</span></div>
  <div class="bar"><i id="bar"></i></div><div class="track" id="track"></div></div><section id="stage"></section>`;
  renderStep();
}
function renderStep(){
  const s=round.st;
  const J=jeuxDe(rc());
  $("#track").innerHTML=J.map((g,i)=>`<span class="chip ${i===s.step?"now":""} ${i<s.step?"done":""} ${g.sun?"sun":""}" style="--c:${g.c}">${i<s.step?"✓ ":""}${g.name}</span>`).join("");
  const g=J[s.step];
  $("#stage").innerHTML=`<div class="stage-head"><h2>${g.name}</h2><span class="pts">${g.pts} pts</span></div><div id="game"></div><button class="link skip" id="skip">Passer cette épreuve (0 pt)</button>`;
  $("#skip").onclick=()=>advance(0);
  g.mount($("#game"),round.p,g.pts);
  suivreVue();
}
let advancing=false;
function advance(points,tempsEcoule){
  if(!round||round.st.done||(advancing&&!tempsEcoule))return;
  const s=round.st;s.scores[s.step]=points;s.step++;s.stepStart=Date.now();s.partiel=0;saveRound();
  if(points>0)floatPts(points);
  if(s.step>=rc().jeux.length){finishRound();return;}
  pushLive();renderStep();
  if(rc().chaine)startTimer();
}
// Action différée de l'épreuve en cours : ignorée si l'épreuve a changé entre-temps (chrono à la chaîne)
function later(fn,ms){advancing=true;const st=round.st.step;setTimeout(()=>{if(!round||round.st.step!==st)return;advancing=false;if(!round.st.done)fn();},ms);}
function floatPts(p){const s=$("#score");if(!s)return;s.textContent=total()+" pts";const f=document.createElement("span");f.className="float";f.textContent="+"+p;s.appendChild(f);setTimeout(()=>f.remove(),1100);}
function finishRound(){
  if(!round)return;
  clearInterval(timerId);keyHandler=null;
  if(!round.st.done){round.st.done=true;round.st.time=Math.min(rc().temps,(Date.now()-round.st.start)/1000);const b=bonusDe(round.st,rc());round.st.bonusT=b.temps;round.st.bonusP=b.parfait;round.st.bonus=b.temps+b.parfait;saveRound();pushLive();}
  screen="end";setPresence();render();
}
function renderEnd(){
  const t=total(),p=round.p,bonus=round.st.bonus||0,base=t-bonus;
  const c=rc(),J=jeuxDe(c),MAX=maxDe(c);
  const cheer=base>=MAX?"Sans faute, chapeau !":base>=MAX*.7?"Énorme performance !":base>=MAX*.45?"Belle partie !":base>0?"Pas mal, revanche à la prochaine ?":"Le chrono a gagné cette fois.";
  app.innerHTML=`${logo()}
  <div class="card"><div class="final"><div class="big"><span id="tot">${c.chaine?0:t}</span><small> pts</small></div><p id="cheer" ${c.chaine?"hidden":""}>${cheer}</p></div>
  <ul class="recap">${J.map((g,i)=>`<li style="--c:${g.c}"><span class="stripe"></span><span><b>${g.name}</b><small>${g.id==="calcul"?"Réponses":"Réponse"} : ${esc(g.sol(p))}</small></span><span class="sc" data-v="${round.st.scores[i]}" data-m="/${g.pts}">${c.chaine?0:round.st.scores[i]}/${g.pts}</span></li>`).join("")}
  ${c.bonusTemps?`<li style="--c:var(--ink)"><span class="stripe"></span><span><b>Bonus temps</b><small>${fmt(Math.max(0,c.temps-round.st.time))} restantes</small></span><span class="sc">+${round.st.bonusT??bonus}</span></li>`:""}
  ${c.bonusParfait?`<li style="--c:var(--ink)"><span class="stripe"></span><span><b>Bonus sans-faute</b><small>toutes les épreuves au maximum</small></span><span class="sc">+${round.st.bonusP||0}</span></li>`:""}</ul></div>
  ${solo?"":`<div class="card" id="standings"></div>`}
  <button class="btn big" id="back" style="--c:var(--blue)">${solo?"Retour":"Retour au salon"}</button>`;
  $("#back").onclick=()=>{round=null;screen=solo?"offline":"lobby";setPresence();render();};
  renderStandings();
  if(c.chaine)decompte(t);
}
// Décompte : chaque épreuve monte de 0 à son score, l'une après l'autre, puis le total
function decompte(t){
  const els=[...document.querySelectorAll(".recap .sc[data-v]")],tot=$("#tot");let cumul=0,i=0;
  const suivante=()=>{
    if(!tot||!tot.isConnected)return;
    if(i>=els.length){tot.textContent=t;$("#cheer").hidden=false;tot.parentNode.classList.add("pop");return;}
    const e=els[i++],v=+e.dataset.v,d=Date.now(),D=v?500:150,base=cumul;e.parentNode.classList.add("compte");
    const pas=()=>{if(!e.isConnected)return;const k=Math.min(1,(Date.now()-d)/D),n=Math.round(v*k);e.textContent=n+e.dataset.m;tot.textContent=base+n;
      if(k<1)requestAnimationFrame(pas);else{cumul+=v;setTimeout(suivante,180);}};
    pas();
  };
  setTimeout(suivante,300);
}
function renderStandings(){
  const el=$("#standings");if(!el||!round)return;
  const fin=game&&game.id===round.id&&game.status==="finished";
  const rows=liveRows.slice().sort(rankSort);
  el.innerHTML=`<h2>Partie n°${round.p.number} <small>${fin?"classement final":"en attente des autres…"}</small></h2>${standingsHtml(rows,fin)}`;
}

