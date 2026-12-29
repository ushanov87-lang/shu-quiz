const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'../static',name),'utf8');
const app=read('app.js').split(/\nconst path\s*=/)[0];
const state=(serverTime,phase='question')=>({code:'123456',me:{id:'1'},phase,serverTime,starts:100,ends:115});
function device(role,origin,rtt){
  let now=origin, ws;
  const events={}, timers={}, clock={};
  const addEventListener=(k,f)=>events[k]=f;
  const context=vm.createContext({
    performance:{now:()=>now},localStorage:{},window:{addEventListener},
    location:{protocol:'https:',host:'quiz.test'},
    document:{addEventListener,querySelector:q=>q==='#live-canvas'?{}:null,
      querySelectorAll:q=>q==='.clock'?[clock]:[]},
    setInterval:(fn,delay)=>timers[delay]=fn,
    WebSocket:class{constructor(){ws=this}close(){}},role,
  });
  const run=source=>vm.runInContext(source,context);
  run(app);
  run(`renderPublic=syncClock;updateLive=()=>syncClock(liveState);
    if(role==='host')liveCode='123456';
    else {publicCode='123456';isPlayer=joined=role==='player';}
    api=async url=>url==='/api/health'?{serverTime:110}:null;`);
  run(read('realtime.js'));
  function http(s,elapsed){
    context.packet=s;context.sent=now-elapsed;
    run('(liveCode?applyHost:applyPublic)(packet,sent)');
  }
  http(state(98-rtt/2000,'countdown'),rtt);
  timers[400]();
  return {http, push:s=>ws.onmessage({data:JSON.stringify(s)}),
    at:ms=>{now=origin+ms;timers[100]();return clock.textContent},
    current:()=>run('(liveState||publicState).phase'),events};
}
test('Phones, TV and host agree despite different clock origins, RTT and delayed pushes',()=>{
  const clients=['player','player','display','host'].map((role,i)=>device(role,1e6*(1+i),[20,480,100,60][i]));
  for(const [i,d] of clients.entries()){
    assert.equal(d.at(1200),1);
    d.at(2010+i*260);d.push(state(100));
    assert.equal(d.at(3100),14);
    d.at(4300);d.push(state(99.9,'countdown'));
    d.http(state(99,'countdown'),200);
    assert.equal(d.current(),'question');
    d.http(state(102),2200);
    assert.equal(d.at(16400),1);
    assert.equal(d.at(17000),0);
  }
});
test('A heartbeat after a suspended monotonic clock triggers a fresh time measurement',async()=>{
  const d=device('host',9000,40);
  d.at(2000);d.push(state(100));
  d.at(3000);d.push({tick:110});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(d.at(3100),5);
});
test('Resuming a tab reconnects and restores the time without a new countdown',async()=>{
  const d=device('host',555000,100);
  d.at(2200);d.push(state(100));
  d.events.visibilitychange();
  await new Promise(resolve=>setImmediate(resolve));
  d.push(state(110));
  assert.equal(d.at(2300),5);
});
