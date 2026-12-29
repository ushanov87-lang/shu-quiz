/* Rendering contracts in a JS VM, without a browser or browser automation. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8').split(/\nconst path\s*=\s*location.pathname/)[0];
const context={performance,document:{querySelector:()=>({}),querySelectorAll:()=>[],addEventListener:()=>{}},
  setInterval:()=>{},setTimeout:()=>{},clearTimeout:()=>{},window:{addEventListener:()=>{}},localStorage:{},sessionStorage:{},console};
vm.createContext(context);
vm.runInContext(source+'\nglobalThis.Q={slideHTML,boxes,safeMedia,rankingHTML,themeStyle,mediaHTML,backdrop,backgroundSource,backgroundRole,themeBackgroundControls,slideBackgroundControl,screenHTML,restoreBackground};',context);
const Q=context.Q;
const theme={bg:'#101828',accent:'#e7b46b',audio:{}};
const question={id:'q',type:'question',title:'Вопрос <img onerror=alert(1)>',options:['Раз','Два','Три','Четыре'],correct:1,duration:15,media:'',layout:{},explanation:'Почему именно этот ответ'};

test('Question/player: escaped user content and 4 separate answer buttons',()=>{
  const html=Q.slideHTML(question,theme,{player:true,state:{phase:'question',count:50}});
  assert.ok(html.includes('&lt;img onerror=alert(1)&gt;'));
  assert.equal((html.match(/data-choice=/g)||[]).length,4);
  assert.equal((html.match(/<button /g)||[]).length,4);
  assert.ok(!html.includes('Почему именно этот ответ'));
  assert.ok(!html.includes('class="bar"'));
});

test('Answer accepted: all buttons lock, selected choice stays visible',()=>{
  const html=Q.slideHTML(question,theme,{player:true,state:{phase:'question',myAnswer:{choice:2}}});
  assert.equal((html.match(/ disabled/g)||[]).length,4);
  assert.equal((html.match(/selected-answer/g)||[]).length,1);
});

test('Reveal: percentages use all participants and explanation is visible',()=>{
  const html=Q.slideHTML(question,theme,{player:true,state:{phase:'reveal',count:50,answerCount:40,distribution:[10,20,5,5],myAnswer:{choice:1,points:800}}});
  assert.ok(html.includes('20 · 40%'));
  assert.ok(html.includes('Почему именно этот ответ'));
  assert.equal((html.match(/stage-option correct/g)||[]).length,1);
});

test('GIF and transparent images remain original img sources; video loops muted',()=>{
  for(const name of ['animation.gif','character.png','character.webp'])assert.ok(Q.mediaHTML('/media/'+name).includes('<img'));
  assert.ok(Q.mediaHTML('/media/funny.mp4').includes('muted autoplay loop playsinline'));
});

test('Uploaded-media contract rejects external URLs, SVG and traversals',()=>{
  for(const url of ['https://tracker.invalid/image.gif','/media/../bad.png','/media/image.svg','javascript:alert(1)'])assert.equal(Q.safeMedia(url),'');
  assert.equal(Q.safeMedia('/media/hello_123-45.gif'),'/media/hello_123-45.gif');
});

test('Final/mobile ranking contains all players and identifies current player',()=>{
  const ranking=Array.from({length:50},(_,i)=>({id:String(i),name:'Игрок '+i,points:1000-i}));
  const html=Q.rankingHTML({ranking,phase:'finished',me:{id:'49'}},true);
  assert.ok(html.includes('Игрок 49 · ты'));
  assert.equal((html.match(/class="rank-row/g)||[]).length,50);
  assert.equal((html.match(/class="podium-place/g)||[]).length,3);
});

test('Desktop ranking limits the audience list to 8 rows',()=>{
  const ranking=Array.from({length:50},(_,i)=>({name:'Игрок '+i,points:1000-i}));
  assert.equal((Q.rankingHTML({ranking,phase:'leaderboard'},false).match(/class="rank-row/g)||[]).length,8);
});

test('Six-option default layout keeps every choice on the presentation canvas',()=>{
  const s={...question,options:['1','2','3','4','5','6']},boxes=Q.boxes(s);
  for(let i=0;i<6;i++){const b=boxes['option'+i];assert.ok(b.x>=0&&b.x+b.w<=100);assert.ok(b.y>=0&&b.y+b.h<=100);}
});

const scenes={...theme,background:'/media/common.jpg',backgrounds:{intro:'/media/intro.mp4',question:'/media/questions.png',leaderboard:'/media/ranking.webm',final:'/media/final.mp4'}};
test('Background families: intro, questions, intermediate standings and final are independent',()=>{
 assert.equal(Q.backgroundSource({type:'info'},scenes),'\/media/intro.mp4');
 assert.equal(Q.backgroundSource({type:'question'},scenes),'\/media/questions.png');
 assert.equal(Q.backgroundSource({type:'leaderboard',final:false},scenes),'\/media/ranking.webm');
 assert.equal(Q.backgroundSource({type:'leaderboard',final:true},scenes),'\/media/final.mp4');
});
test('Per-slide background overrides its family; missing families retain the old shared background',()=>{
 assert.equal(Q.backgroundSource({type:'question',background:'/media/own.webm'},scenes),'/media/own.webm');
 assert.equal(Q.backgroundSource({type:'question'}, {...theme,background:'/media/legacy.gif'}),'/media/legacy.gif');
});
test('Finishing from a question never carries the question override onto the final screen',()=>{
 assert.equal(Q.backgroundSource({type:'question',background:'/media/question-own.mp4'},scenes,'finished'),'/media/final.mp4');
 assert.equal(Q.backgroundSource({type:'leaderboard',final:false,background:'/media/mid-own.mp4'},scenes,'finished'),'/media/final.mp4');
 assert.equal(Q.backgroundSource({type:'leaderboard',final:true,background:'/media/final-own.webm'},scenes,'finished'),'/media/final-own.webm');
});
test('Video backdrop is muted, inline and looped while image backdrops remain CSS images',()=>{
 const html=Q.backdrop({type:'info'},scenes);
 assert.ok(html.includes('class="background-video"'));
 assert.ok(html.includes('muted autoplay loop playsinline'));
 assert.ok(html.includes('src="/media/intro.mp4"'));
 const image=Q.backdrop({type:'question'},scenes);
 assert.ok(image.includes("background-image:url('/media/questions.png')"));
 assert.ok(!image.includes('<video'));
});
test('Countdown uses the question background and preserves a per-question override',()=>{
 const html=Q.screenHTML({phase:'countdown',slide:{type:'question',background:'/media/question-own.mp4'},theme:scenes,starts:0});
 assert.ok(html.includes('/media/question-own.mp4'));
 assert.ok(!html.includes('/media/intro.mp4'));
});
test('Every background selector offers video, including individual ranking slides',()=>{
 const controls=Q.themeBackgroundControls(scenes);
 assert.equal((controls.match(/video\/mp4,video\/webm/g)||[]).length,5);
 const individual=Q.slideBackgroundControl({type:'leaderboard',final:true});
 assert.ok(individual.includes('video/mp4,video/webm'));
});
test('Same-source video element is retained through foreground state updates',()=>{
 let kept=null;
 const previous={getAttribute:()=>'/media/intro.mp4',play:()=>Promise.resolve(),muted:false,defaultMuted:false};
 const next={getAttribute:()=>'/media/intro.mp4',replaceWith:el=>{kept=el;}};
 Q.restoreBackground({querySelector:()=>next},previous);
 assert.equal(kept,previous);assert.equal(previous.muted,true);assert.equal(previous.defaultMuted,true);
});
