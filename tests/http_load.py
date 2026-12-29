"""Real HTTP rehearsal: 50 players, 10 rounds, Gunicorn, isolated temporary DB.

Run from the project directory: python tests/http_load.py
No browser automation or production data involved. Countdown uses real wall time.
"""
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
              '--workers','1','--threads','24','--timeout','30','app:app'],cwd=ROOT,env=env,stdout=log,stderr=log)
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
                doc.pop('id',None)
                original=next(s for s in doc['slides'] if s['type']=='question')
                doc['slides']=[]
                for i in range(10):
                    slide=json.loads(json.dumps(original));slide['id']=f'load-question-{i}';slide['duration']=15;doc['slides'].append(slide)
                doc['slides'].append({'id':'final','type':'leaderboard','title':'Финал','final':True,'layout':{}})
                quiz=request('/api/quizzes',{'doc':doc},admin=True)['id']
                code=request('/api/sessions',{'quiz_id':quiz},admin=True)['code']
                def join(i):return request(f'/api/session/{code}/join',{'name':f'Тест {i+1}'})['token']
                with concurrent.futures.ThreadPoolExecutor(max_workers=50) as pool:
                    tokens=list(pool.map(join,range(50)))
                    total_answers=0
                    for i in range(10):
                        state=request(f'/api/host/session/{code}/control',{'action':'next'},admin=True)
                        countdown=request(f'/api/session/{code}')
                        assert countdown['phase']=='countdown' and 'options' not in countdown['slide']
                        time.sleep(max(0,state['starts']-time.time()+.03))
                        states=list(pool.map(lambda token:request(f'/api/session/{code}',token=token),tokens))
                        assert all(s['phase']=='question' and 'correct' not in s['slide'] for s in states)
                        def answer(pair):
                            j,token=pair
                            return request(f'/api/session/{code}/answer',{'choice':0 if j%5 else 1,'slide_id':f'load-question-{i}'},token)
                        accepted=list(pool.map(answer,enumerate(tokens)))
                        assert all(a['accepted'] for a in accepted)
                        request(f'/api/host/session/{code}/control',{'action':'close'},admin=True)
                        revealed=request(f'/api/host/session/{code}/control',{'action':'reveal'},admin=True)
                        assert revealed['answerCount']==50 and revealed['distribution']==[40,10,0,0]
                        total_answers+=50
                        print(f'Round {i+1}/10: 50 answers accepted, distribution 40/10/0/0',flush=True)
                    request(f'/api/host/session/{code}/control',{'action':'next'},admin=True)
                    final=request(f'/api/session/{code}')
                    assert len(final['ranking'])==50
                    assert all(p['answered']==10 for p in final['ranking'])
                    assert sum(p['points']>0 for p in final['ranking'])==40
                sorted_times=sorted(times)
                report=dict(players=50,questions=10,accepted_answers=total_answers,http_requests=len(times),
                            errors=0,median_ms=round(statistics.median(times),2),
                            p95_ms=round(sorted_times[int(len(times)*.95)],2),max_ms=round(max(times),2),
                            environment='local loopback, Gunicorn 1 worker / 24 threads; excludes real network and media downloads')
                print(json.dumps(report,indent=2,ensure_ascii=False),flush=True)
                return report
            finally:
                process.terminate()
                with contextlib.suppress(subprocess.TimeoutExpired):process.wait(timeout=10)
                if process.poll() is None:process.kill();process.wait()


if __name__=='__main__':
    report=run()
    if len(sys.argv)>1:Path(sys.argv[1]).write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
