const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const base=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8').split(/\nconst path\s*=\s*location.pathname/)[0];
const studio=fs.readFileSync(path.join(__dirname,'../static/studio.js'),'utf8');
const ctx={document:{querySelector:()=>null,querySelectorAll:()=>[],addEventListener:()=>{}},window:{addEventListener:()=>{}},setInterval:()=>{},setTimeout:()=>{},clearTimeout:()=>{},localStorage:{},sessionStorage:{}};
vm.createContext(ctx);vm.runInContext(base+'\n'+studio+'\nglobalThis.Q={boxes,studioArrange,slideHTML,studioResults,rankingHTML};',ctx);
const q={id:'q',type:'question',title:'Question',options:['A','B','C','D'],correct:1,duration:15,media:'/media/picture.gif',layout:{}};
const theme={bg:'#101828',accent:'#e7b46b'};
test('Results anchor each column to the existing answer and count absentees',()=>{
 const custom={...q,layout:{option0:{x:8,y:77,w:19,h:17,font:2}}};
 const html=ctx.Q.studioResults({slide:custom,count:50,answerCount:30,distribution:[0,15,10,5],theme});
 assert.ok(html.includes('Мандарин')===false);
 assert.ok(html.includes('B: 30%'));
 assert.ok(html.includes('A: 0%'));
 assert.ok(html.includes('left:8%;width:19%;bottom:23%;height:0%'));
 assert.equal((html.match(/studio-result-option/g)||[]).length,4);
 assert.equal((html.match(/studio-column correct/g)||[]).length,1);
});
test('Original same-screen reveal retains title/media positions and two correct alternatives',()=>{
 const custom={...q,correctAnswers:[1,2],layout:{title:{x:3,y:5,w:94,h:20,font:3.5},media:{x:1,y:27,w:32,h:61,font:2}}};
 const html=ctx.Q.studioResults({slide:custom,count:50,answerCount:20,distribution:[0,10,10,0],theme});
 assert.equal((html.match(/studio-column correct/g)||[]).length,2);
 assert.ok(html.includes('data-el="title"'));
 assert.ok(html.includes('left:3%;top:5%;width:94%;height:20%'));
 assert.ok(html.includes('/media/picture.gif'));
 assert.ok(html.includes('left:1%;top:27%;width:32%;height:61%'));
 assert.ok(html.includes('B: 20%'));
 assert.ok(html.includes('C: 20%'));
});
test('Group row and column layout and uniform sizing operate on all options',()=>{
 const s=structuredClone(q);ctx.Q.studioArrange(s,'row');
 assert.equal(new Set(Object.values(s.layout).map(b=>b.y)).size,1);
 ctx.Q.studioArrange(s,'column');assert.equal(new Set(Object.values(s.layout).map(b=>b.x)).size,1);
 s.layout.option0.h=20;ctx.Q.studioArrange(s,'equal');assert.equal(new Set(Object.values(s.layout).map(b=>b.h)).size,1);
});
test('Additional text/media render on TV, empty and hidden fields are absent, mobile omits GIF',()=>{
 const s={...q,title:'',hidden:['timer'],elements:[{id:'e1',type:'text',text:'Extra <script>'},{id:'e2',type:'media',media:'/media/clip.mp4'}]};
 const html=ctx.Q.slideHTML(s,theme);
 assert.ok(html.includes('Extra &lt;script&gt;'));assert.ok(html.includes('/media/clip.mp4'));
 assert.ok(!html.includes('data-el="title"'));assert.ok(!html.includes('data-el="timer"'));
 const phone=ctx.Q.slideHTML(q,theme,{player:true,state:{phase:'question'}});
 assert.ok(!phone.includes('/media/picture.gif'));assert.equal((phone.match(/data-choice=/g)||[]).length,4);
});
test('Ranking preserves player colors and prior positions between checkpoints',()=>{
 const a={code:'checkpoint',idx:2,phase:'leaderboard',ranking:[{id:'a',name:'A',points:100},{id:'b',name:'B',points:50}]};
 ctx.Q.rankingHTML(a);
 const html=ctx.Q.rankingHTML({...a,idx:4,ranking:[{id:'b',name:'B',points:200},{id:'a',name:'A',points:150}]});
 assert.ok(html.includes('--from:1;--to:0;--fill:100%;--old-fill:25%'));
 assert.ok(html.includes('--from:0;--to:1;--fill:75%;--old-fill:50%'));
 assert.equal((html.match(/class="studio-rank-row/g)||[]).length,2);
});
