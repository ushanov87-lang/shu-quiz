"use strict";
// Studio controls and presentation animations, shipped with both desktop and server.
const studioPalette = ["#D99B32","#467CD1","#8C60C3","#B34F81","#237C9E","#C36B32","#666FC3","#985EB4"];
let studioSnap = true, studioGroup = false, studioUndo = [];
const studioOriginal = {boxes,boxFor,slideHTML,renderInspector,renderCanvas,dragStart,rankingHTML,screenHTML,renderPublic,updateLive,lobbyPlayersHTML};
const clampStudio = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
function rememberStudio() {
  studioUndo.push({id:edit.slides[editIndex].id,slide:clone(edit.slides[editIndex])});
  if(studioUndo.length>40) studioUndo.shift();
}
function changedStudio() { markDirty(); renderCanvas(); renderInspector(); }
boxes = function(s) {
  const out=studioOriginal.boxes(s), n=s.options?.length || 4;
  for(let i=0;i<n;i++) out["option"+i]={x:5+i*91.5/n,y:78,w:91.5/n-1.5,h:16,font:n>4?1.4:1.7};
  for(const el of s.elements || []) out[el.id]={x:10,y:30,w:35,h:25,font:2.5};
  return out;
};
function studioArrange(s,mode) {
  const n=s.options.length, list=s.options.map((_,i)=>boxFor(s,"option"+i));
  s.layout ??= {};
  const cols=mode==="grid"?2:n, rows=Math.ceil(n/cols);
  if(["row","grid","column"].includes(mode)) {
    list.forEach((b,i)=>{
      if(mode==="row") b={...boxes(s)["option"+i]};
      if(mode==="grid") b={x:5+(i%2)*46,y:59+Math.floor(i/2)*32/rows,w:44,h:32/rows-2,font:1.8};
      if(mode==="column") b={x:5,y:34+i*60/n,w:90,h:60/n-2,font:1.8};
      s.layout["option"+i]=b;
    }); return;
  }
  const left=Math.min(...list.map(b=>b.x)),right=Math.max(...list.map(b=>b.x+b.w));
  const top=Math.min(...list.map(b=>b.y)),bottom=Math.max(...list.map(b=>b.y+b.h));
  list.forEach((b,i)=>{
    b={...b};
    if(mode==="equal") { b.w=Math.min(...list.map(b=>b.w)); b.h=Math.max(...list.map(b=>b.h)); }
    if(mode==="bottom") b.y=bottom-b.h;
    if(mode==="top") b.y=top;
    if(mode==="left") b.x=left;
    if(mode==="center") b.x=50-b.w/2;
    if(mode==="spread") {
      const width=list.reduce((v,b)=>v+b.w,0),gap=(right-left-width)/(n-1);
      b.x=left+list.slice(0,i).reduce((v,b)=>v+b.w+gap,0);
    }
    s.layout["option"+i]=b;
  });
}
slideHTML = function(s,t,opts={}) {
  const mobile=opts.player;
  // Empty blocks are absent from the presentation; selection handles exist in editor only.
  const copy={...s,media:mobile&&s.type==="question"?"":s.media};
  let html=studioOriginal.slideHTML(copy,t,opts);
  const hidden=new Set(s.hidden || []);
  if(!s.title) hidden.add("title");
  if(!s.body) hidden.add("body");
  for(const key of hidden) html=html.replace(new RegExp('<div data-el="'+key+'"[\\s\\S]*?<\\/div>'),"");
  if(!mobile) for(const el of s.elements || []) {
    const content=el.type==="media"?mediaHTML(el.media):esc(el.text);
    if(content) html+=element(s,el.id,content,el.type==="media"?"extra-media":"extra-text");
  }
  (s.optionColors || []).forEach((color,i)=>{
    if(/^#[a-f\d]{6}$/i.test(color))
      html=html.replace('data-el="option'+i+'"','data-color="'+color+'" data-el="option'+i+'"');
  });
  return html;
};
function fitStudio(container=document) {
  container.querySelectorAll(".stage-option[data-color]").forEach(el=>el.style.setProperty("--choice-fill",el.dataset.color));
  container.querySelectorAll(".stage:not(.player-stage) .stage-option").forEach(el=>{
    const color=el.dataset.color;
    if(color) el.style.setProperty("--choice-fill",color);
    if(!el.dataset.baseFont) el.dataset.baseFont=el.style.fontSize || "";
    el.style.fontSize=el.dataset.baseFont;
    const s=edit && container===$("#canvas")?edit.slides[editIndex]:null;
    if(s) el.style.fontSize=boxFor(s,el.dataset.el).font+"cqw";
    let font=parseFloat(getComputedStyle(el).fontSize),steps=0;
    while((el.scrollHeight>el.clientHeight+1 || el.scrollWidth>el.clientWidth+1) && steps++<22 && font>9) {
      font*=0.94; el.style.fontSize=font+"px";
    }
  });
}
renderCanvas = function() {
  studioOriginal.renderCanvas();
  const stage=$("#canvas .editable"),s=edit.slides[editIndex];
  if(s.type==="leaderboard") {
    const canvasStage=$("#canvas .stage");
    if(canvasStage) {
      canvasStage.classList.add("editable");
      for(const ex of s.elements||[]) {
        const node=canvasStage.querySelector('[data-el="'+ex.id+'"]');
        if(selected===ex.id) {node.classList.add("selected");node.insertAdjacentHTML("beforeend",'<span class="resize-handle"></span>');}
        node.addEventListener("pointerdown",dragStart);
      }
    }
  }
  if(stage) {
    stage.classList.toggle("studio-grid",studioSnap);
    stage.classList.toggle("studio-group",studioGroup);
    stage.querySelectorAll(".stage-element").forEach(el=>{
      if(studioGroup && el.dataset.el.startsWith("option")) el.classList.add("group-selected");
    });
  }
  fitStudio($("#canvas"));
};
renderInspector = function() {
  const s=edit.slides[editIndex],extra=s.elements?.find(el=>el.id===selected);
  const picked=selected;
  // Base inspector understands built-in elements; extras get their own coordinates below.
  if(extra) selected="title";
  studioOriginal.renderInspector();
  selected=picked;
  if(inspectorTab!=="slide") return;
  document.querySelectorAll('input[name="correct"]').forEach(input=>{
    input.type="checkbox";
    input.checked=(s.correctAnswers || [s.correct]).includes(Number(input.value));
  });
  const optionFields=$("#option-fields");
  if(optionFields?.previousElementSibling) optionFields.previousElementSibling.textContent="Варианты · отметь все правильные";
  const area=$("#inspector");
  area.insertAdjacentHTML("beforeend",'<section class="studio-tools"><h3>Элементы слайда</h3><div class="studio-buttons"><button id="studio-text">+ Текст</button><button id="studio-media">+ Картинка / GIF / видео</button><button id="studio-delete">Удалить выбранный</button><button id="studio-restore">Вернуть основные блоки</button><button id="studio-undo">Отменить действие</button></div><label><input id="studio-snap" type="checkbox" '+(studioSnap?"checked":"")+'> Сетка и привязка 2,5%</label><div class="studio-buttons"><button id="studio-center">Центрировать выбранный</button></div><div id="studio-extra"></div></section>');
  let choose=$("#selected-el");
  if(!choose && s.type==="leaderboard") {
    $("#studio-extra").insertAdjacentHTML("beforebegin",'<label>Элемент<select id="selected-el"><option value="title">Заголовок рейтинга</option></select></label><div id="coord-fields"></div>');
    choose=$("#selected-el");
  }
  if(choose) for(const el of s.elements || []) choose.insertAdjacentHTML("beforeend",'<option value="'+el.id+'">'+(el.type==="text"?"Текст: "+esc(el.text.slice(0,20)):"Медиа")+'</option>');
  if(extra && choose) choose.value=extra.id;
  if(choose) choose.onchange=e=>{selected=e.target.value;renderCanvas();renderInspector();};
  $("#studio-text").onclick=()=>{rememberStudio(); const id="e"+freshId().replaceAll("-",""); (s.elements??=[]).push({id,type:"text",text:"Новый текст"}); selected=id; changedStudio();};
  $("#studio-media").onclick=async()=>{
    const input=document.createElement("input"); input.type="file"; input.accept=BACKGROUND_ACCEPT;
    input.onchange=async()=>{try {const url=await uploadFile(input.files[0]); rememberStudio(); const id="e"+freshId().replaceAll("-",""); (s.elements??=[]).push({id,type:"media",media:url}); selected=id; changedStudio();}catch(e){toast(e.message);}}; input.click();
  };
  $("#studio-delete").onclick=()=>{
    if(selected.startsWith("option")) return toast("Варианты удаляются крестиком в списке ответов");
    rememberStudio();
    if(extra) s.elements=s.elements.filter(el=>el.id!==extra.id);
    else {s.hidden??=[]; if(!s.hidden.includes(selected)) s.hidden.push(selected);}
    selected="title"; changedStudio();
  };
  $("#studio-restore").onclick=()=>{rememberStudio(); s.hidden=[]; changedStudio();};
  $("#studio-undo").onclick=()=>{
    const i=studioUndo.findLastIndex(x=>x.id===s.id);
    if(i<0) return toast("Нет действий для отмены");
    edit.slides[editIndex]=studioUndo.splice(i,1)[0].slide; selected="title"; changedStudio();
  };
  $("#studio-snap").onchange=e=>{studioSnap=e.target.checked; renderCanvas();};
  $("#studio-center").onclick=()=>{rememberStudio(); s.layout??={}; const b=boxFor(s,selected); s.layout[selected]={...b,x:50-b.w/2}; changedStudio();};
  if(extra) {
    $("#studio-extra").innerHTML=extra.type==="text"?'<label>Текст выбранного блока<textarea id="studio-extra-text">'+esc(extra.text)+'</textarea></label>':'<p class="hint">Выбран дополнительный медиа-блок</p>';
    on("#studio-extra-text","input",e=>{extra.text=e.target.value; markDirty();renderCanvas();});
    coordinateFields();
  }
  if(s.type!=="question") return;
  area.insertAdjacentHTML("beforeend",'<section class="studio-tools"><h3>Все варианты вместе</h3><label><input id="studio-group" type="checkbox" '+(studioGroup?"checked":"")+'> Двигать и менять размер всей группы</label><div class="studio-buttons">'+["equal","bottom","top","left","center","spread"].map((v,i)=>'<button data-arrange="'+v+'">'+["Один размер","По низу","По верху","По левому краю","По центру","Равные промежутки"][i]+'</button>').join("")+'</div><div class="coords">'+[["dy","Сдвиг вниз, %",0],["dx","Сдвиг вправо, %",0],["w","Ширина каждой, %",boxFor(s,"option0").w],["h","Высота каждой, %",boxFor(s,"option0").h],["font","Общий шрифт",boxFor(s,"option0").font]].map(([k,label,value])=>'<label>'+label+'<input data-group-field="'+k+'" type="number" step="0.5" value="'+value+'"></label>').join("")+'</div><label>Применить цвет к<select id="studio-color-target"><option value="all">Всем вариантам</option>'+s.options.map((_,i)=>'<option value="'+i+'">Вариант '+letters[i]+'</option>').join("")+'</select></label><div class="studio-palette">'+studioPalette.map(c=>'<button data-fill="'+c+'" style="background:'+c+'" aria-label="Цвет '+c+'"></button>').join("")+'<button data-fill="">×</button></div><p class="hint">Длинный текст переносится и уменьшается внутри кнопки. Зелёный цвет зарезервирован для правильного ответа.</p></section>');
  $("#studio-group").onchange=e=>{studioGroup=e.target.checked;renderCanvas();};
  $$("[data-arrange]").forEach(b=>b.onclick=()=>{rememberStudio();studioArrange(s,b.dataset.arrange);changedStudio();});
  $$("[data-group-field]").forEach(input=>input.onchange=()=>{
    const key=input.dataset.groupField,v=Number(input.value);if(!Number.isFinite(v))return;
    rememberStudio();s.layout??={};
    const list=s.options.map((_,i)=>boxFor(s,"option"+i));
    const delta=key==="dy"?clampStudio(v,-Math.min(...list.map(b=>b.y)),100-Math.max(...list.map(b=>b.y+b.h))):key==="dx"?clampStudio(v,-Math.min(...list.map(b=>b.x)),100-Math.max(...list.map(b=>b.x+b.w))):v;
    list.forEach((b,i)=>{
      const c={...b};
      if(key==="dy")c.y+=delta;
      else if(key==="dx")c.x+=delta;
      else c[key]=clampStudio(v,key==="font"?.6:4,key==="w"?Math.min(...list.map(b=>100-b.x)):key==="h"?Math.min(...list.map(b=>100-b.y)):8);
      s.layout["option"+i]=c;
    }); changedStudio();
  });
  $$("[data-fill]").forEach(b=>b.onclick=()=>{
    rememberStudio();s.optionColors??=[]; const target=$("#studio-color-target").value;
    s.options.forEach((_,i)=>{if(target==="all"||Number(target)===i)s.optionColors[i]=b.dataset.fill;});
    s.optionColors=Array.from({length:s.options.length},(_,i)=>s.optionColors[i]||"");changedStudio();
  });
  const layout=$("#options-layout");
  if(layout) layout.onchange=e=>{if(e.target.value){rememberStudio();studioArrange(s,e.target.value);changedStudio();}};
};
dragStart = function(e) {
  if(e.button!==0)return;
  e.preventDefault();
  const el=e.currentTarget,key=el.dataset.el,s=edit.slides[editIndex],rect=el.closest(".stage").getBoundingClientRect();
  const keys=studioGroup&&key.startsWith("option")?s.options.map((_,i)=>"option"+i):[key];
  const initial=keys.map(k=>({...boxFor(s,k)})),sx=e.clientX,sy=e.clientY,resize=e.target.classList.contains("resize-handle");
  rememberStudio(); selected=key; renderInspector();el.setPointerCapture(e.pointerId);
  const snap=v=>studioSnap?Math.round(v/2.5)*2.5:v;
  function move(ev) {
    let dx=snap((ev.clientX-sx)*100/rect.width),dy=snap((ev.clientY-sy)*100/rect.height);
    if(!resize) {
      dx=clampStudio(dx,-Math.min(...initial.map(b=>b.x)),100-Math.max(...initial.map(b=>b.x+b.w)));
      dy=clampStudio(dy,-Math.min(...initial.map(b=>b.y)),100-Math.max(...initial.map(b=>b.y+b.h)));
    } else {
      dx=clampStudio(dx,4-Math.min(...initial.map(b=>b.w)),Math.min(...initial.map(b=>100-b.x-b.w)));
      dy=clampStudio(dy,4-Math.min(...initial.map(b=>b.h)),Math.min(...initial.map(b=>100-b.y-b.h)));
    }
    s.layout??={};
    keys.forEach((k,i)=>{const b={...initial[i]};if(resize){b.w+=dx;b.h+=dy;}else{b.x+=dx;b.y+=dy;}s.layout[k]=b;
      const node=el.closest(".stage").querySelector('[data-el="'+k+'"]');if(node)node.style.cssText=boxStyle(s,k);
    });markDirty();
  }
  function end() {el.removeEventListener("pointermove",move);el.removeEventListener("pointerup",end);el.removeEventListener("pointercancel",end);changedStudio();}
  el.addEventListener("pointermove",move);el.addEventListener("pointerup",end);el.addEventListener("pointercancel",end);
};
function studioResults(s) {
  const q=s.slide,den=s.count||0;
  const columns=q.options.map((opt,i)=>{
    const count=s.distribution?.[i]||0,pct=den?100*count/den:0,b=boxFor(q,"option"+i),height=Math.max(0,b.y-32)*pct/100;
    const correct=(q.correctAnswers || [q.correct]).includes(i);
    const label=Number(pct.toFixed(1))+"%",color=correct?"correct":"wrong";
    return '<div class="studio-column '+color+'" style="left:'+b.x+'%;width:'+b.w+'%;bottom:'+(100-b.y)+'%;height:'+height+'%" aria-label="'+esc(opt)+': '+label+'"><strong>'+label+'</strong></div>'+element(q,"option"+i,'<span class="letter">'+(correct?"✓":"×")+'</span><span class="answer-text">'+esc(opt)+'</span>',"stage-option studio-result-option "+color);
  }).join("");
  let content=backdrop(q,s.theme,"reveal");
  if(q.title && !q.hidden?.includes("title"))content+=element(q,"title",esc(q.title));
  if(q.media && !q.hidden?.includes("media"))content+=element(q,"media",mediaHTML(q.media));
  for(const el of q.elements || [])content+=element(q,el.id,el.type==="media"?mediaHTML(el.media):esc(el.text),el.type==="media"?"extra-media":"extra-text");
  return content+columns+'<div class="slide-footer">Ответили '+(s.answerCount||0)+' из '+den+'</div>'+(q.explanation?'<div class="studio-explanation">'+esc(q.explanation)+'</div>':"");
}
screenHTML = function(s) {return s.phase==="reveal"&&s.slide?.type==="question"?studioResults(s):studioOriginal.screenHTML(s);};
const studioRankMemory=new Map();
function studioRankPlan(s) {
  const ranking=s.ranking||[],id=s.code||"preview",key=[s.idx,s.phase].join("|"),old=studioRankMemory.get(id);
  if(old?.key===key)return old;
  const previous=old?.ranking||[],byId=new Map(previous.map((p,i)=>[p.id,{...p,index:i}]));
  const plan={key,ranking:clone(ranking),previous,byId};
  studioRankMemory.set(id,plan);return plan;
}
rankingHTML = function(s,mobile=false) {
  const list=s.ranking||[],plan=studioRankPlan(s),max=Math.max(0,...list.map(p=>p.points));
  const title=s.phase==="finished"?"Наши победители":s.slide?.title||"Таблица лидеров";
  const rows=list.map((p,i)=>{
    const old=plan.byId.get(p.id),from=old?old.index:i,ratio=max?p.points/max*100:0,previous=max?(old?.points||0)/max*100:0;
    const color=studioPalette[stableHash(p.id||p.name)%studioPalette.length];
    return '<div class="studio-rank-row '+(s.me?.id===p.id?"mine":"")+'" style="--from:'+from+';--to:'+i+';--fill:'+ratio+'%;--old-fill:'+previous+'%;--rank-color:'+color+'"><b>'+(i+1)+'</b><div class="studio-rank-track"><div class="studio-rank-fill"></div><span>'+esc(p.name)+(s.me?.id===p.id?" · ты":"")+'</span><strong>'+p.points+'</strong></div></div>';
  }).join("");
  const extras=mobile?"":(s.slide?.elements||[]).map(el=>element(s.slide,el.id,el.type==="media"?mediaHTML(el.media):esc(el.text),el.type==="media"?"extra-media":"extra-text")).join("");
  return '<section class="studio-ranking '+(mobile?"mobile":"")+'"><h1>'+esc(title)+'</h1><p>Очки · '+list.length+' участников</p><div class="studio-rank-scroll" tabindex="0" aria-label="Все результаты — прокрутите вниз"><div class="studio-rank-list" style="--rows:'+list.length+'">'+rows+'</div></div></section>'+extras;
};
// Reconcile lobby nodes instead of restarting every pill animation on each poll.
function studioSyncLobby(s,container) {
  const field=container?.querySelector(".lobby-player-field");
  if(!field||s.phase!=="lobby")return;
  const players=s.players||[],cols=5,rows=Math.max(5,Math.ceil(players.length/cols));
  const ids=new Set(players.map(p=>p.id));
  field.querySelectorAll("[data-player-id]").forEach(el=>{if(!ids.has(el.dataset.playerId))el.remove();});
  [...players].sort((a,b)=>stableHash(a.id)-stableHash(b.id)).forEach((p,i)=>{
    let el=[...field.querySelectorAll("[data-player-id]")].find(el=>el.dataset.playerId===p.id);
    if(!el){el=document.createElement("span");el.className="lobby-player-pill";el.dataset.playerId=p.id;el.textContent=p.name;field.appendChild(el);}
    const hash=stableHash(p.id);
    el.style.left=(2+(i%cols)*19.5+(hash%3))+"%";
    el.style.top=(10+Math.floor(i/cols)*85/rows)+"%";
    el.style.setProperty("--pill-r",((hash%7)-3)+"deg");
    el.style.background=studioPalette[hash%studioPalette.length];
    el.style.fontSize=(players.length>30?".78":"1.0")+"cqw";
  });
  container.querySelector(".lobby-count strong")?.replaceChildren(String(s.count));
}
lobbyPlayersHTML=()=>""; // studioSyncLobby owns the persistent nodes.
function studioCaptureMedia(container) {
  return new Map([...(container?.querySelectorAll(".stage-element img,.stage-element video")||[])].map(node=>[node.closest("[data-el]").dataset.el+"|"+node.getAttribute("src"),node]));
}
function studioRestoreMedia(container,previous) {
  for(const node of container?.querySelectorAll(".stage-element img,.stage-element video")||[]) {
    const old=previous.get(node.closest("[data-el]").dataset.el+"|"+node.getAttribute("src"));
    if(old && old!==node && old.tagName===node.tagName)node.replaceWith(old);
  }
}
renderPublic = function(s) {
  if(s.phase==="lobby"&&publicKey&&$("#app .display-mode .lobby-player-field")){
    studioSyncLobby(s,root);syncClock(s);return;
  }
  const previous=studioCaptureMedia(root);
  studioOriginal.renderPublic(s);studioRestoreMedia(root,previous);studioSyncLobby(s,root);fitStudio(root);
};
let studioHostLobbyKey="";
updateLive = function(force=false) {
  const previous=studioCaptureMedia($("#live-canvas"));
  const field=$("#live-canvas .lobby-player-field");
  if(liveState?.phase==="lobby"&&field&&!force) hostRenderKey=[liveState.code,liveState.idx,liveState.phase,liveState.players.map(p=>p.id).join(",")].join("|");
  studioOriginal.updateLive(force);studioRestoreMedia($("#live-canvas"),previous);studioSyncLobby(liveState,$("#live-canvas"));fitStudio($("#live-canvas")||document);
};
window.addEventListener("resize",()=>fitStudio());
