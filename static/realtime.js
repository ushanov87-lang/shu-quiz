"use strict";
// Compatible with /ws/<code>; POST remains authoritative, HTTP is fallback.
(()=>{
  let socket=null,ready=false,role="",lastPacket=0,retryAt=0,failures=0;
  const identity=()=>[liveCode||publicCode,!!liveCode,playerToken].join("|");
  function close() {const old=socket;socket=null;ready=false;old?.close();}
  window.quizRealtimeReady=()=>ready&&identity()===role;
  let probing=false;
  async function probe() {
    if(probing || document.hidden || !(liveCode||publicCode) || publicStopped)return;
    probing=true;
    const sent=performance.now();
    try {
      const sample=await api("/api/health",undefined,clockOptions());
      syncOffset(sample,sent);
    } catch { /* Retry on heartbeat. Keep the last reliable estimate. */ }
    finally {probing=false;}
  }
  function connect() {
    const code=liveCode||publicCode;
    if(!code||publicStopped){close();role="";return;}
    if(role!==identity()){close();role=identity();retryAt=0;failures=0;}
    if(socket && performance.now()-lastPacket>(ready?13000:4500))close();
    if(socket||performance.now()<retryAt)return;
    let ws;
    try {ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/"+code);}
    catch {retryAt=performance.now()+10000;return;}
    socket=ws;lastPacket=performance.now();
    const activeRole=role;
    ws.onopen=()=>{if(socket===ws)ws.send(JSON.stringify({host:!!liveCode,token:playerToken}));};
    function down(){if(socket!==ws)return;close();retryAt=performance.now()+Math.min(15000,600*2**Math.min(5,failures++))+Math.random()*350;}
    ws.onclose=ws.onerror=down;
    ws.onmessage=e=>{
      if(socket!==ws||activeRole!==identity())return;
      let state;try{state=JSON.parse(e.data);}catch{down();return;}
      lastPacket=performance.now();
      if(state.error){down();if(publicCode)pollPublic();return;}
      const stamp=state.tick ?? state.serverTime;
      // A late heartbeat may reflect network congestion. Confirm via HTTP.
      if(stamp*1000-lastPacket-offset>1500)sampledAt=-Infinity;
      if(lastPacket-sampledAt>=30000 || Math.abs(stamp*1000-lastPacket-offset)>1500)probe();
      if(state.tick || state.code!==code)return;
      ready=true;failures=0;
      if(liveCode)applyHost(state);
      else applyPublic(state);
    };
  }
  setInterval(connect,400);
  window.addEventListener("pagehide",close);
  function resume() {
    if(document.hidden||publicStopped||!(liveCode||publicCode))return;
    close();retryAt=failures=0;
    sampledAt=-Infinity;
    probe();connect();
    if(publicCode)pollPublic();
  }
  window.addEventListener("online",resume);
  window.addEventListener("pageshow",e=>{if(e.persisted)resume();});
  document.addEventListener("visibilitychange",resume);
})();
