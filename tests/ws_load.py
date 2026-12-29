"""Изолированная проверка каналов, часов и приватности."""
from websockets.sync.client import connect
import concurrent.futures
import contextlib
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import socket
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT=Path(__file__).parents[1]


def run():
    with tempfile.TemporaryDirectory(prefix='shu-http-load-') as tmp:
        sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close()
        base=f'http://127.0.0.1:{port}'
        password=secrets.token_urlsafe(24)
        env={**os.environ,'QUIZ_DATA':tmp,'ADMIN_PASSWORD':password,'PUBLIC_URL':''}
        with open(Path(tmp)/'server.log','w') as log:
            process=subprocess.Popen([sys.executable,'-m','gunicorn','--bind',f'127.0.0.1:{port}',
              '--workers','1','--threads','128','--timeout','30','app:app'],cwd=ROOT,env=env,stdout=log,stderr=log)
            try:
                for _ in range(100):
                    try:
                        urllib.request.urlopen(base+'/api/health',timeout=.3).close();break
                    except (OSError,urllib.error.URLError):time.sleep(.1)
                else:raise RuntimeError('Test server did not start: '+(Path(tmp)/'server.log').read_text())
                jar=http.cookiejar.CookieJar()
                host=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
                times=[]
                def request(path,body=None,token=None,admin=False):
                    headers={'Content-Type':'application/json'}
                    if token:headers['X-Player-Token']=token
                    r=urllib.request.Request(base+path,data=None if body is None else json.dumps(body).encode(),headers=headers)
                    begin=time.perf_counter()
                    response=host.open(r,timeout=10) if admin else urllib.request.urlopen(r,timeout=10)
                    with response:result=json.load(response)
                    times.append((time.perf_counter()-begin)*1000)
                    return result
                request('/api/login',{'password':password},admin=True)
                doc=request('/api/host',admin=True)['quizzes'][0]
                slide=next(s for s in doc['slides'] if s['type']=='question')
                slide.update(duration=5,media='/media/probe.png')
                doc['slides']=[slide]
                quiz=request('/api/quizzes',{'doc':doc},admin=True)['id']
                code=request('/api/sessions',{'quiz_id':quiz},admin=True)['code']
                def control(action):return request(f'/api/host/session/{code}/control',{'action':action},admin=True)
                def channel(token='',admin=False):
                    headers={'Cookie':'shu_admin='+next(iter(jar)).value} if admin else {}
                    ws=connect(base.replace('http','ws')+'/ws/'+code,origin=base,additional_headers=headers,proxy=None,close_timeout=1,legacy=True)
                    ws.send(json.dumps(dict(token=token,host=admin)))
                    return ws
                def until(ws,check):
                    end=time.monotonic()+9
                    while True:
                        msg=json.loads(ws.recv(timeout=max(0,end-time.monotonic())))
                        if check(msg):return msg
                def phase(ws,name):return until(ws,lambda s:s.get('phase')==name)
                host_ws=channel(admin=True); display=channel()
                assert 'slides' in phase(host_ws,'lobby') and 'slides' not in phase(display,'lobby')
                tokens=[request(f'/api/session/{code}/join',{'name':f'Игрок {i}'})['token'] for i in range(50)]
                players=[channel(t) for t in tokens]
                until(host_ws,lambda s:s.get('online')==50)
                initial=control('next')
                def check_clock(state):
                    assert state['starts']==initial['starts'] and state['ends']==initial['ends']
                    assert state['ends']-state['starts']==5
                check_clock(phase(host_ws,'countdown'))
                for ws in players+[display]:
                    s=phase(ws,'countdown');check_clock(s);assert 'options' not in s['slide'] and slide['media'] in s['preload']
                for ws in players+[display]:
                    s=phase(ws,'question');check_clock(s);assert 'correct' not in s['slide'] and 'slides' not in s
                check_clock(phase(host_ws,'question'))
                def answer(pair):
                    i,t=pair
                    return request(f'/api/session/{code}/answer',dict(choice=i%2,slide_id=slide['id']),token=t)['accepted']
                with concurrent.futures.ThreadPoolExecutor(50) as pool:
                    assert all(pool.map(answer,enumerate(tokens)))
                until(host_ws,lambda s:s.get('answerCount')==50)
                for i,ws in enumerate(players):
                    s=until(ws,lambda s:s.get('myAnswer'));assert s['myAnswer']=={'choice':i%2}
                players[0].close();until(host_ws,lambda s:s.get('online')==49)
                players[0]=channel(tokens[0]);restored=until(players[0],lambda s:s.get('myAnswer'))
                check_clock(restored);assert restored['myAnswer']=={'choice':0}
                phase(display,'closed');control('reveal')
                for ws in players+[display]:assert phase(ws,'reveal')['distribution'][:2]==[25,25]
                control('finish');assert len(phase(display,'finished')['ranking'])==50
                print('50 участников, экран и пульт: таймер, ответы, приватность, восстановление и финал — успешно')
                for ws in players+[host_ws,display]:ws.close()
            finally:
                process.terminate();process.wait(timeout=35)

if __name__=='__main__':run()
