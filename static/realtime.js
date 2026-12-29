"use strict";
// Compatible with /ws/<code>; POST remains authoritative, HTTP is fallback.
(()=>{
  let socket=null,ready=false,role="",lastPacket=0,retryAt=0,failures=0;
  const identity=()=>[liveCode||publicCode,!!liveCode,playerToken].join("|");
  function close() {const old=socket;socket=null;ready=false;old?.close();}
  window.quizRealtimeReady=()=>ready&&identity()===role;
  function connect() {
    const code=liveCode||publicCode;
    if(!code||publicStopped){close();role="";return;}
    if(role!==identity()){close();role=identity();retryAt=0;failures=0;}
    if(socket && Date.now()-lastPacket>14000)close();
    if(socket||Date.now()<retryAt)return;
    let ws;
    try {ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/ws/"+code);}
    catch {retryAt=Date.now()+10000;return;}
    socket=ws;lastPacket=Date.now();
    const activeRole=role;
    ws.onopen=()=>{if(socket===ws)ws.send(JSON.stringify({host:!!liveCode,token:playerToken}));};
    function down(){if(socket!==ws)return;close();retryAt=Date.now()+Math.min(15000,600*2**Math.min(5,failures++));}
    ws.onclose=ws.onerror=down;
    ws.onmessage=e=>{
      if(socket!==ws||activeRole!==identity())return;
      let state;try{state=JSON.parse(e.data);}catch{down();return;}
      lastPacket=Date.now();
      if(state.tick)return;
      if(state.error){down();return;}
      if(state.code!==code)return;
      ready=true;failures=0;connection(true);
      if(liveCode) {
        if(!liveState||state.serverTime>=liveState.serverTime){liveState=state;setOffset(state);updateLive();}
      } else {
        if(state.serverTime<(publicState?.serverTime||0))return;
        publicState=state;setOffset(state);
        if(isPlayer&&!joined)joinScreen(state);
        else {renderPublic(state);if(!isPlayer)audioState(state);}
      }
    };
  }
  setInterval(connect,400);
  window.addEventListener("pagehide",close);
  window.addEventListener("online",()=>{close();retryAt=0;connect();});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){close();retryAt=0;connect();}});
})();
