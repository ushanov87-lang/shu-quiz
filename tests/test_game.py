"""Functional and concurrency checks. Uses an isolated temporary database."""
import copy
import concurrent.futures
import importlib
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
import zipfile
from unittest.mock import patch

TMP = tempfile.TemporaryDirectory(prefix='shu-quiz-tests-')
os.environ['QUIZ_DATA'] = TMP.name
os.environ['ADMIN_PASSWORD'] = 'test-password-for-isolated-db'
os.environ.pop('PUBLIC_URL', None)
os.environ.pop('QUIZ_DESKTOP',None)
sys.path.insert(0,str(Path(__file__).parents[1]))
game = importlib.import_module('app')


class GameTests(unittest.TestCase):
    def setUp(self):
        game.LOGIN_FAILURES.clear()
        self.admin=game.app.test_client()
        self.assertEqual(self.admin.post('/api/login',json={'password':os.environ['ADMIN_PASSWORD']}).status_code,200)
        q=game.demo()
        q['slides']=[q['slides'][1],q['slides'][2],q['slides'][3],q['slides'][-1]]
        self.doc=q
        self.quiz=self.admin.post('/api/quizzes',json={'doc':q}).json['id']
        s=self.admin.post('/api/sessions',json={'quiz_id':self.quiz}).json
        self.code=s['code']
        self.sid=s['id']
        self.public=game.app.test_client()

    def control(self,action,**kw):
        return self.admin.post(f'/api/host/session/{self.code}/control',json={'action':action,**kw})

    def join(self,name='Александр'):
        return self.public.post(f'/api/session/{self.code}/join',json={'name':name})

    def active(self,elapsed=2):
        self.control('next')
        with sqlite3.connect(game.DB) as c:
            c.execute("UPDATE sessions SET starts=?,ends=? WHERE id=?",(time.time()-elapsed,time.time()+self.doc['slides'][0]['duration']-elapsed,self.sid))

    def answer(self,token,choice=0,slide=None):
        return self.public.post(f'/api/session/{self.code}/answer',json={'choice':choice,'slide_id':slide or self.doc['slides'][0]['id']},headers={'X-Player-Token':token})

    def state(self,token=None):
        return self.public.get(f'/api/session/{self.code}',headers={'X-Player-Token':token} if token else {}).json

    def test_authentication(self):
        self.assertEqual(self.public.get('/api/host').status_code,401)
        self.assertEqual(self.public.post('/api/quizzes',json={}).status_code,401)
        self.assertEqual(self.public.post('/api/host/session/'+self.code+'/control',json={'action':'next'}).status_code,401)

    def test_two_alternative_correct_answers_score_and_stay_hidden(self):
        doc=copy.deepcopy(self.doc)
        doc['slides'][0].update(correct=1,correctAnswers=[1,2])
        quiz=self.admin.post('/api/quizzes',json={'doc':doc}).json['id']
        created=self.admin.post('/api/sessions',json={'quiz_id':quiz}).json
        self.code,self.sid=created['code'],created['id']
        tokens=[self.join('Multiple '+str(i)).json['token'] for i in range(3)]
        self.active(elapsed=1)
        active=self.state()
        self.assertNotIn('correct',active['slide'])
        self.assertNotIn('correctAnswers',active['slide'])
        for token,choice in zip(tokens,[1,2,0]):
            self.assertEqual(self.answer(token,choice).status_code,200)
        self.control('close')
        self.assertNotIn('correctAnswers',self.state()['slide'])
        self.control('reveal')
        for token in tokens[:2]:
            self.assertGreater(self.state(token)['myAnswer']['points'],0)
        self.assertEqual(self.state(tokens[2])['myAnswer']['points'],0)
        self.assertEqual(self.state()['slide']['correctAnswers'],[1,2])

    def test_original_pdf_quiz_content_and_seed_keeps_edits(self):
        original=game.original_quiz()
        self.assertEqual(len(original['slides']),15)
        questions=[s for s in original['slides'] if s['type']=='question']
        self.assertEqual(len(questions),11)
        self.assertEqual(len(questions[2]['options']),3)
        self.assertEqual(questions[9]['correctAnswers'],[1,2])
        self.assertEqual(questions[9]['options'][1:3],['Новый Год','Похмелье'])
        seen=0;rank_after=[]
        for s in original['slides']:
            if s['type']=='question':seen+=1
            if s['type']=='leaderboard':rank_after.append(seen)
        self.assertEqual(rank_after,[1,6,11])
        game.validate(original)
        saved=self.admin.post('/api/quizzes',json={'id':'original-newyear-2026-v1','doc':dict(original,name='Edited original')})
        self.assertEqual(saved.status_code,200)
        game.initialise()
        games=self.admin.get('/api/host').json['quizzes']
        self.assertEqual(next(q['name'] for q in games if q['id']=='original-newyear-2026-v1'),'Edited original')

    def test_studio_persistence_and_media_roundtrip(self):
        doc=copy.deepcopy(self.doc)
        slide=doc['slides'][0]
        slide.update(elements=[dict(id='e123',type='text',text='Additional text'),dict(id='e456',type='media',media='/media/shu-mandarin.gif')],
                     hidden=['body'], optionColors=['#467CD1']*4)
        slide['layout']['e123']=dict(x=12,y=25,w=40,h=20,font=2)
        saved=self.admin.post('/api/quizzes',json={'doc':doc})
        self.assertEqual(saved.status_code,200,saved.data)
        package=self.admin.get('/api/quizzes/'+saved.json['id']+'/package')
        imported=self.admin.post('/api/import',data=package.data,content_type='application/zip')
        self.assertEqual(imported.status_code,200,imported.data)
        games=self.admin.get('/api/host').json['quizzes']
        actual=next(q for q in games if q['id']==imported.json['id'])['slides'][0]
        self.assertEqual(actual['elements'][0]['text'],'Additional text')
        self.assertNotEqual(actual['elements'][1]['media'],'/media/shu-mandarin.gif')
        self.assertEqual(actual['optionColors'],slide['optionColors'])
        self.assertEqual(actual['layout']['e123']['x'],12)

    def test_lan_phone_cannot_control_host(self):
        with patch.object(game,'DESKTOP',True),patch.object(game,'LAN',True),patch.object(game,'LAN_HOST_IP','192.168.10.2'),patch.object(game,'PUBLIC_URL','http://192.168.10.2:3000'):
            phone=game.app.test_client()
            kwargs=dict(base_url='http://192.168.10.2:3000',environ_overrides={'REMOTE_ADDR':'192.168.10.5'})
            self.assertEqual(phone.get('/api/host',**kwargs).status_code,401)
            joined=phone.post('/api/session/'+self.code+'/join',json={'name':'Phone LAN'},**kwargs)
            self.assertEqual(joined.status_code,200)
            state=phone.get('/api/session/'+self.code,**kwargs)
            self.assertTrue(state.json['joinUrl'].startswith('http://192.168.10.2:3000/play/'))
            self.assertEqual(phone.get('/api/host',base_url='http://192.168.10.2:3000',environ_overrides={'REMOTE_ADDR':'192.168.10.2'}).status_code,200)

    def test_no_early_answer_or_question_leak(self):
        token=self.join().json['token']
        self.control('next')
        state=self.state(token)
        self.assertEqual(state['phase'],'countdown')
        self.assertNotIn('options',state['slide'])
        self.assertNotIn('correct',state['slide'])
        self.assertNotIn('slides',state)
        self.assertEqual(self.answer(token).status_code,409)

    def test_correct_hidden_until_reveal(self):
        token=self.join().json['token'];self.active()
        self.assertNotIn('correct',self.state(token)['slide'])
        self.assertEqual(self.answer(token).status_code,200)
        self.assertNotIn('points',self.state(token)['myAnswer'])
        self.control('close')
        self.assertNotIn('correct',self.state(token)['slide'])
        self.assertNotIn('distribution',self.state(token))
        self.control('reveal')
        state=self.state(token)
        self.assertEqual(state['slide']['correct'],0)
        self.assertGreater(state['myAnswer']['points'],800)
        self.assertEqual(state['distribution'],[1,0,0,0])

    def test_one_answer_only(self):
        token=self.join().json['token'];self.active()
        self.assertEqual(self.answer(token).status_code,200)
        self.assertEqual(self.answer(token,1).status_code,409)
        self.assertEqual(self.state(token)['answerCount'],1)

    def test_wrong_and_slow_scores(self):
        one=self.join('Быстрый').json['token'];two=self.join('Медленный').json['token'];bad=self.join('Ошибся').json['token']
        self.active(elapsed=1);self.answer(one)
        with sqlite3.connect(game.DB) as c:c.execute('UPDATE sessions SET starts=?,ends=? WHERE id=?',(time.time()-13,time.time()+2,self.sid))
        self.answer(two);self.answer(bad,1);self.control('close');self.control('reveal')
        self.assertGreater(self.state(one)['myAnswer']['points'],self.state(two)['myAnswer']['points'])
        self.assertGreaterEqual(self.state(two)['myAnswer']['points'],100)
        self.assertEqual(self.state(bad)['myAnswer']['points'],0)

    def test_expired_answer_rejected(self):
        token=self.join().json['token'];self.active()
        with sqlite3.connect(game.DB) as c:c.execute('UPDATE sessions SET ends=? WHERE id=?',(time.time()-1,self.sid))
        self.assertEqual(self.state(token)['phase'],'closed')
        self.assertEqual(self.answer(token).status_code,409)

    def test_invalid_and_stale_answers(self):
        token=self.join().json['token'];self.active()
        self.assertEqual(self.answer(token,100).status_code,400)
        self.assertEqual(self.answer(token,True).status_code,400)
        self.assertEqual(self.answer(token,slide='previous-question').status_code,409)
        self.assertEqual(self.answer('invented-token').status_code,403)

    def test_resume_and_session_isolation(self):
        token=self.join().json['token'];self.active();self.answer(token)
        state=game.app.test_client().get('/api/session/'+self.code,headers={'X-Player-Token':token}).json
        self.assertEqual(state['me']['name'],'Александр')
        self.assertEqual(state['myAnswer']['choice'],0)
        other=self.admin.post('/api/sessions',json={'quiz_id':self.quiz}).json['code']
        self.assertEqual(self.public.get('/api/session/'+other,headers={'X-Player-Token':token}).status_code,401)

    def test_remove_player(self):
        p=self.join().json
        self.control('remove',player_id=p['id'])
        self.assertEqual(self.public.get('/api/session/'+self.code,headers={'X-Player-Token':p['token']}).status_code,403)
        self.assertEqual(self.state()['count'],0)

    def test_unique_names(self):
        self.assertEqual(self.join(' Саша ').status_code,200)
        self.assertEqual(self.join('саша').status_code,409)
        self.assertEqual(self.join('Саша 2').status_code,200)

    def test_50_concurrent_players_and_capacity(self):
        def join(i):
            with game.app.test_client() as c:return c.post(f'/api/session/{self.code}/join',json={'name':f'Игрок {i}'}).status_code
        with concurrent.futures.ThreadPoolExecutor(max_workers=50) as pool:statuses=list(pool.map(join,range(55)))
        self.assertEqual(statuses.count(200),50)
        self.assertEqual(statuses.count(409),5)
        self.assertEqual(self.state()['count'],50)

    def test_50_concurrent_answers(self):
        tokens=[self.join(f'Игрок {i}').json['token'] for i in range(50)]
        self.active(elapsed=1)
        def answer(token):
            with game.app.test_client() as c:return c.post(f'/api/session/{self.code}/answer',json={'choice':0,'slide_id':self.doc['slides'][0]['id']},headers={'X-Player-Token':token}).status_code
        with concurrent.futures.ThreadPoolExecutor(max_workers=50) as pool:statuses=list(pool.map(answer,tokens))
        self.assertEqual(statuses,[200]*50)
        self.assertEqual(self.state()['answerCount'],50)
        self.control('close');self.control('reveal')
        self.assertEqual(self.state()['distribution'][0],50)
        self.control('finish')
        self.assertEqual(len(self.state()['ranking']),50)

    def test_simultaneous_duplicate_answer(self):
        token=self.join().json['token'];self.active()
        def submit(_):
            with game.app.test_client() as c:return c.post(f'/api/session/{self.code}/answer',json={'choice':0,'slide_id':self.doc['slides'][0]['id']},headers={'X-Player-Token':token}).status_code
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:statuses=list(pool.map(submit,range(8)))
        self.assertEqual(statuses.count(200),1)
        self.assertEqual(statuses.count(409),7)

    def test_session_snapshot(self):
        changed=copy.deepcopy(self.doc);changed['slides'][0]['title']='Изменено позже'
        self.admin.post('/api/quizzes',json={'id':self.quiz,'doc':changed})
        self.control('next');state=self.admin.get('/api/host/session/'+self.code).json
        self.assertNotEqual(state['slide']['title'],'Изменено позже')

    def test_restart_persists_players_and_answers(self):
        token=self.join().json['token'];self.active();self.answer(token)
        game.initialise()
        self.assertEqual(self.state(token)['myAnswer']['choice'],0)

    def test_cannot_replay_scored_question(self):
        token=self.join().json['token'];self.active();self.answer(token);self.control('close');self.control('reveal');self.control('next');self.control('close');self.control('reveal')
        self.assertEqual(self.control('goto',index=0).status_code,409)

    def test_cannot_skip_open_question(self):
        self.control('next');self.assertEqual(self.control('next').status_code,409)
        self.assertEqual(self.control('reveal').status_code,409)

    def test_upload_and_asset_type(self):
        bad=self.admin.post('/api/upload',data=b'<script>alert(1)</script>',headers={'X-Filename':'x.gif'})
        self.assertEqual(bad.status_code,400)
        self.assertEqual(self.admin.post('/api/upload',data=b'<svg/>',headers={'X-Filename':'x.svg'}).status_code,400)
        good=self.admin.post('/api/upload',data=b'GIF89a'+b'\0'*20,headers={'X-Filename':'funny.gif'})
        self.assertEqual(good.status_code,200)
        asset=self.public.get(good.json['url'])
        self.assertEqual(asset.mimetype,'image/gif')
        self.assertEqual(asset.headers['X-Content-Type-Options'],'nosniff')
        asset.close()

    def test_csrf_origin(self):
        self.assertEqual(self.admin.post('/api/sessions',json={'quiz_id':self.quiz},headers={'Origin':'https://other.invalid'}).status_code,403)

    def test_validation(self):
        doc=copy.deepcopy(self.doc);doc['slides'][0]['correct']=20
        self.assertEqual(self.admin.post('/api/quizzes',json={'doc':doc}).status_code,400)
        doc=copy.deepcopy(self.doc);doc['slides'][0]['media']='https://external.invalid/file.gif'
        self.assertEqual(self.admin.post('/api/quizzes',json={'doc':doc}).status_code,400)

    def test_qr_and_csv(self):
        self.join('=FORMULA');self.control('finish')
        qr=self.public.get('/api/qr/'+self.code)
        self.assertEqual(qr.mimetype,'image/svg+xml')
        self.assertIn(b'<svg',qr.data)
        csv=self.admin.get('/api/host/session/'+self.code+'/export').data.decode('utf-8-sig')
        self.assertIn("'=FORMULA",csv)

    def test_finished_and_archived_join_closed(self):
        self.control('finish');self.assertEqual(self.join().status_code,404)

    def test_no_password_in_responses(self):
        text=self.admin.get('/api/host').get_data(as_text=True)
        self.assertNotIn('test-password-for-isolated-db',text)
        self.assertNotIn('scrypt:',text)

    def test_quiz_zip_import_preserves_media_without_collisions(self):
        response=self.admin.get(f'/api/quizzes/{self.quiz}/package')
        self.assertEqual(response.status_code,200)
        payload=response.data;response.close()
        with zipfile.ZipFile(io.BytesIO(payload)) as z:
            exported=json.loads(z.read('game.json'))
            old=exported['slides'][0]['media']
            content=z.read(old.lstrip('/'))
            self.assertTrue(content.startswith(b'GIF89a'))
        r=self.admin.post('/api/import',data=payload,content_type='application/zip')
        self.assertEqual(r.status_code,200,r.json)
        imported=next(q for q in self.admin.get('/api/host').json['quizzes'] if q['id']==r.json['id'])
        new=imported['slides'][0]['media']
        self.assertNotEqual(new,old)
        self.assertEqual((game.DATA/new.lstrip('/')).read_bytes(),content)
        self.assertEqual(imported['slides'][0]['title'],exported['slides'][0]['title'])

    def test_import_rejects_missing_media_and_path_traversal(self):
        for doc in (self.doc,{**self.doc,'slides':[{**self.doc['slides'][0],'media':'/media/../x.gif'}]}):
            data=io.BytesIO()
            with zipfile.ZipFile(data,'w') as z:z.writestr('game.json',json.dumps(doc))
            r=self.admin.post('/api/import',data=data.getvalue(),content_type='application/zip')
            self.assertEqual(r.status_code,400)

    def test_full_server_export_copies_data_and_clears_credentials(self):
        token=self.join().json['token'];self.active();self.answer(token)
        response=self.admin.get('/api/backup')
        self.assertEqual(response.status_code,200)
        payload=response.data;response.close()
        with zipfile.ZipFile(io.BytesIO(payload)) as z:
            self.assertIn('shu-quiz/app.py',z.namelist())
            self.assertIn('shu-quiz/static/builtins/mandarin.gif',z.namelist())
            self.assertFalse(any(n.endswith('/.env') for n in z.namelist()))
            snapshot=Path(TMP.name)/'export-test.sqlite3'
            snapshot.write_bytes(z.read('shu-quiz/data/quiz.sqlite3'))
            with sqlite3.connect(snapshot) as c:
                self.assertEqual(c.execute('SELECT COUNT(*) FROM admins').fetchone()[0],0)
                self.assertIsNone(c.execute("SELECT value FROM config WHERE key='password'").fetchone())
                self.assertEqual(c.execute('SELECT COUNT(*) FROM answers WHERE session_id=?',(self.sid,)).fetchone()[0],1)

    def test_desktop_auth_only_loopback_and_expected_host(self):
        with patch.object(game,'DESKTOP',True):
            self.assertEqual(self.public.get('/api/host').status_code,200)
            self.assertEqual(self.public.get('/api/host',headers={'Host':'evil.invalid'}).status_code,403)
            self.assertEqual(self.public.get('/api/host',environ_base={'REMOTE_ADDR':'192.168.1.5'}).status_code,403)
        self.assertEqual(self.public.get('/api/host').status_code,401)

    def test_custom_flat_scoring_and_zero_preparation(self):
        doc=copy.deepcopy(self.doc);doc['settings']={'countdown':0,'scoreMode':'flat','minPoints':20,'maxPoints':650}
        with sqlite3.connect(game.DB) as c:c.execute('UPDATE sessions SET doc=? WHERE id=?',(json.dumps(doc),self.sid))
        token=self.join().json['token']
        self.assertEqual(self.control('next').json['phase'],'question')
        self.assertEqual(self.answer(token).status_code,200)
        self.control('close');self.control('reveal')
        self.assertEqual(self.state(token)['myAnswer']['points'],650)

    def test_rule_validation(self):
        for settings in ({'countdown':-1},{'minPoints':500,'maxPoints':100},{'scoreMode':'client-provided'}):
            doc=copy.deepcopy(self.doc);doc['settings']=settings
            self.assertEqual(self.admin.post('/api/quizzes',json={'doc':doc}).status_code,400)

    def test_background_families_saved_with_legacy_fallback(self):
        doc=copy.deepcopy(self.doc)
        doc['theme']['background']='/media/legacy.jpg'
        doc['theme']['backgrounds']={'intro':'/media/intro.mp4','question':'/media/questions.png','leaderboard':'/media/mid.webm','final':'/media/final.mp4'}
        r=self.admin.post('/api/quizzes',json={'doc':doc})
        self.assertEqual(r.status_code,200)
        saved=next(q for q in self.admin.get('/api/host').json['quizzes'] if q['id']==r.json['id'])
        self.assertEqual(saved['theme']['backgrounds'],doc['theme']['backgrounds'])
        self.assertEqual(saved['theme']['background'],'/media/legacy.jpg')

    def test_backgrounds_reject_audio_external_paths_and_unknown_roles(self):
        for backgrounds in ({'intro':'/media/song.mp3'},{'final':'https://external.invalid/clip.mp4'},{'typo':'/media/clip.mp4'}):
            doc=copy.deepcopy(self.doc);doc['theme']['backgrounds']=backgrounds
            self.assertEqual(self.admin.post('/api/quizzes',json={'doc':doc}).status_code,400)
        doc=copy.deepcopy(self.doc);doc['slides'][0]['background']='/media/song.mp3'
        self.assertEqual(self.admin.post('/api/quizzes',json={'doc':doc}).status_code,400)

    def test_countdown_keeps_background_but_hides_question_and_solution(self):
        doc=copy.deepcopy(self.doc);doc['slides'][0]['background']='/media/own-question.mp4'
        with sqlite3.connect(game.DB) as c:c.execute('UPDATE sessions SET doc=? WHERE id=?',(json.dumps(doc),self.sid))
        self.control('next')
        slide=self.state()['slide']
        self.assertEqual(slide['background'],'/media/own-question.mp4')
        self.assertNotIn('options',slide)
        self.assertNotIn('correct',slide)
        self.assertNotEqual(slide['title'],doc['slides'][0]['title'])

    def test_all_scene_background_files_roundtrip_in_game_zip(self):
        # These fixture bytes test archive transfer, not browser video decoding.
        payloads={'intro.mp4':b'\x00\x00\x00\x18ftypisom','questions.png':b'\x89PNG\r\n\x1a\n',
                  'mid.webm':b'\x1aE\xdf\xa3','final.mp4':b'\x00\x00\x00\x18ftypmp42'}
        for name,data in payloads.items():(game.DATA/'media'/name).write_bytes(data)
        doc=copy.deepcopy(self.doc)
        doc['theme']['backgrounds']=dict(zip(('intro','question','leaderboard','final'),('/media/'+n for n in payloads)))
        ident=self.admin.post('/api/quizzes',json={'doc':doc}).json['id']
        response=self.admin.get(f'/api/quizzes/{ident}/package');archive=response.data;response.close()
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            for name,data in payloads.items():self.assertEqual(z.read('media/'+name),data)
        result=self.admin.post('/api/import',data=archive,content_type='application/zip')
        self.assertEqual(result.status_code,200,result.json)
        imported=next(q for q in self.admin.get('/api/host').json['quizzes'] if q['id']==result.json['id'])
        for key,old in doc['theme']['backgrounds'].items():
            new=imported['theme']['backgrounds'][key]
            self.assertNotEqual(new,old)
            self.assertEqual((game.DATA/new.lstrip('/')).read_bytes(),payloads[old[7:]])


if __name__=='__main__':
    unittest.main(verbosity=2)
