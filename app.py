"""SHU QUIZ: self-hosted live quiz, one process, SQLite/WAL, threaded HTTP."""
import copy
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import threading
import time
import tempfile
import zipfile
from functools import wraps
from urllib.parse import urlparse

import qrcode
import qrcode.image.svg
from flask import Flask, request, jsonify, send_from_directory, send_file, Response, g
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.exceptions import HTTPException

ROOT = Path(__file__).parent
DATA = Path(os.environ.get('QUIZ_DATA', ROOT / 'data')).resolve()
DATA.mkdir(parents=True, exist_ok=True)
(DATA / 'media').mkdir(exist_ok=True)
DB = DATA / 'quiz.sqlite3'
PUBLIC_URL = os.environ.get('PUBLIC_URL', '').rstrip('/')
DESKTOP = os.environ.get('QUIZ_DESKTOP') == '1'
LAN = os.environ.get('QUIZ_LAN') == '1'
LAN_HOST_IP = os.environ.get('LAN_HOST_IP', '').strip()
app = Flask(__name__, static_folder='static')
app.config['MAX_CONTENT_LENGTH'] = 200 * 1024 * 1024
LOCK = threading.RLock()
LOGIN_FAILURES = {}
MIME = {'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
        '.gif':'image/gif','.mp4':'video/mp4','.webm':'video/webm','.mp3':'audio/mpeg',
        '.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4'}


def db():
    if 'db' not in g:
        g.db = sqlite3.connect(DB, timeout=15, isolation_level=None)
        g.db.row_factory = sqlite3.Row
        g.db.execute('PRAGMA foreign_keys=ON')
    return g.db


@app.teardown_appcontext
def close_db(error=None):
    if 'db' in g:
        g.db.close()


def uid():
    return secrets.token_urlsafe(18)


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def error(message, status=400):
    return jsonify(error=message), status


def admin_required(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        local_desktop = DESKTOP and request.remote_addr in ('127.0.0.1', '::1') and request.host.split(':')[0] in ('127.0.0.1', 'localhost')
        lan_desktop = DESKTOP and LAN and LAN_HOST_IP and request.remote_addr in (LAN_HOST_IP, '127.0.0.1', '::1') and request.host.split(':')[0] == LAN_HOST_IP
        if local_desktop or lan_desktop:
            return fn(*args, **kwargs)
        token = request.cookies.get('shu_admin', '')
        row = db().execute('SELECT expires FROM admins WHERE token=?', (digest(token),)).fetchone()
        if not row or row['expires'] < time.time():
            return error('Войдите в пульт ведущего', 401)
        return fn(*args, **kwargs)
    return wrapped


@app.before_request
def same_origin():
    if DESKTOP:
        host_ip = request.host.split(':')[0]
        if LAN:
            if not LAN_HOST_IP or host_ip != LAN_HOST_IP:
                return error('Репетиционная LAN-ссылка недействительна', 403)
        elif request.remote_addr not in ('127.0.0.1','::1') or host_ip not in ('127.0.0.1','localhost'):
            return error('Локальная мастерская доступна только на этом компьютере',403)
    if request.method not in ('GET', 'HEAD', 'OPTIONS'):
        if request.is_json and not isinstance(request.get_json(silent=True), dict):
            return error('Ожидался JSON-объект')
        origin = request.headers.get('Origin')
        allowed = {request.host_url.rstrip('/')}
        if PUBLIC_URL:
            p = urlparse(PUBLIC_URL)
            allowed.add(f'{p.scheme}://{p.netloc}')
        if origin and origin not in allowed:
            return error('Запрос с другого сайта запрещён', 403)
        if request.headers.get('Sec-Fetch-Site') == 'cross-site':
            return error('Запрос с другого сайта запрещён', 403)


@app.after_request
def headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'same-origin'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    if request.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.errorhandler(HTTPException)
def http_error(e):
    return error('Файл слишком большой (максимум 35 МБ)' if e.code == 413 else e.description, e.code)


def demo():
    def q(text, options, correct, explanation):
        return dict(id=uid(), type='question', title=text, options=options, correct=correct,
                    duration=15, explanation=explanation, media='', layout={})
    game=dict(name='Новогодняя репетиция',settings=dict(countdown=5,minPoints=100,maxPoints=1000,scoreMode='speed'), theme=dict(bg='#17121b', accent='#efc181',
                background='', font='system', audio=dict(background='', countdown='', click='', reveal='', winner='')),
                slides=[dict(id=uid(), type='info', title='Проверим, как это работает',
                body='Это пробные вопросы. Замени их своими в редакторе.', media='', layout={}),
                q('Какой фрукт пахнет Новым годом сильнее остальных?', ['Мандарин','Арбуз','Авокадо','Кабачок'],0,'Пробный вопрос для проверки механики.'),
                q('Сколько раз за ночь можно сказать «с понедельника начну»?', ['Один','Два','Три','Сколько угодно'],3,'В шуточном квизе правильный ответ задаёт автор.'),
                dict(id=uid(), type='leaderboard', title='Первые результаты', final=False, layout={}),
                q('Какой месяц идёт сразу после декабря?', ['Февраль','Январь','Ноябрь','Ещё декабрь'],1,'Небольшой вопрос для проверки скорости.'),
                q('Что лучше сделать перед настоящей игрой?', ['Ничего','Удалить браузер','Провести репетицию','Спрятать HDMI'],2,'Проверить экран, звук и вход с телефонов.'),
                dict(id=uid(), type='leaderboard', title='Наши победители', final=True, layout={})])
    game['slides'][0].update(title='Новый год. Новый раунд.',body='Немного знаний, немного удачи.\nИ никаких подсказок от соседа.\n\nЭто демонстрация — вопросы можно заменить.',media='/media/shu-mandarin.gif')
    game['slides'][1]['media']='/media/shu-mandarin.gif'
    game['slides'][1]['explanation']='Пробный вопрос. Правильный ответ, время, картинку и расположение можно изменить в редакторе.'
    game['theme']['audio']['background']='/media/shu-background.mp3'
    return game


def original_quiz():
    doc=json.loads((ROOT/'static'/'builtins'/'newyear-original.json').read_text(encoding='utf-8'))
    for slide in doc['slides']:
        if slide['type']!='question':continue
        n=len(slide['options'])
        slide['layout']={
          'title':dict(x=3,y=5,w=94,h=20,font=3.5),
          'media':dict(x=1,y=27,w=32,h=61,font=2),
          'timer':dict(x=91,y=27,w=6,h=9,font=2)}
        for i in range(n):
            slide['layout']['option'+str(i)]=dict(x=36+i*61/n,y=81,w=61/n-1,h=15,font=1.6)
    return doc


def media_path(value):
    return isinstance(value, str) and (not value or (value.startswith('/media/') and Path(value).name == value[7:] and Path(value).suffix.lower() in MIME))


def background_path(value):
    return media_path(value) and (not value or Path(value).suffix.lower() in ('.png','.jpg','.jpeg','.webp','.gif','.mp4','.webm'))


def validate(doc):
    if not isinstance(doc, dict):
        raise ValueError('Неверный формат игры')
    if not isinstance(doc.get('name'), str) or not 1 <= len(doc['name'].strip()) <= 120:
        raise ValueError('Название: от 1 до 120 символов')
    slides = doc.get('slides')
    if not isinstance(slides, list) or not 1 <= len(slides) <= 150:
        raise ValueError('В игре должно быть от 1 до 150 слайдов')
    ids = set()
    for s in slides:
        if not isinstance(s, dict) or s.get('type') not in ('question', 'info', 'leaderboard'):
            raise ValueError('Неизвестный тип слайда')
        if not isinstance(s.get('id'), str) or s['id'] in ids:
            raise ValueError('У слайдов должны быть уникальные ID')
        ids.add(s['id'])
        if not isinstance(s.get('title'), str) or len(s['title']) > 500:
            raise ValueError('Текст вопроса: до 500 символов')
        if not media_path(s.get('media', '')):
            raise ValueError('Загрузите медиа через редактор')
        if s['type'] == 'question':
            options = s.get('options')
            if not isinstance(options, list) or not 2 <= len(options) <= 6 or any(not isinstance(o, str) or not o.strip() or len(o) > 240 for o in options):
                raise ValueError('Нужно от 2 до 6 непустых вариантов ответа')
            if type(s.get('correct')) is not int or not 0 <= s['correct'] < len(options):
                raise ValueError('Отметьте один правильный ответ')
            correct_answers = s.get('correctAnswers', [s['correct']])
            if not isinstance(correct_answers,list) or not correct_answers or len(set(correct_answers))!=len(correct_answers) or any(type(i) is not int or not 0<=i<len(options) for i in correct_answers):
                raise ValueError('Отметьте хотя бы один правильный ответ')
            s['correct'] = correct_answers[0]
            if type(s.get('duration')) not in (int, float) or not 5 <= s['duration'] <= 300:
                raise ValueError('Время ответа: от 5 до 300 секунд')
        for key in ('body', 'explanation'):
            if not isinstance(s.get(key, ''), str) or len(s.get(key, '')) > 3000:
                raise ValueError('Слишком длинный текст')
        if not background_path(s.get('background','')):
            raise ValueError('Неверный фон')
        colors = s.get('optionColors', [])
        if not isinstance(colors, list) or len(colors)>6 or any(not isinstance(c,str) or (c and (len(c)!=7 or c[0]!='#' or any(ch not in '0123456789abcdefABCDEF' for ch in c[1:]))) for c in colors):
            raise ValueError('Неверные цвета вариантов')
        hidden = s.get('hidden', [])
        if not isinstance(hidden,list) or any(k not in ('title','body','media','timer') for k in hidden):
            raise ValueError('Неверная видимость элементов')
        elements=s.get('elements',[])
        if not isinstance(elements,list) or len(elements)>30:
            raise ValueError('До 30 дополнительных элементов')
        element_ids=set()
        for el in elements:
            if not isinstance(el,dict) or el.get('type') not in ('text','media') or not isinstance(el.get('id'),str) or not el['id'].isalnum() or el['id'] in element_ids:
                raise ValueError('Неверный дополнительный элемент')
            element_ids.add(el['id'])
            if not isinstance(el.get('text',''),str) or len(el.get('text',''))>3000 or not background_path(el.get('media','')):
                raise ValueError('Неверный текст или медиа элемента')
        layout = s.get('layout', {})
        if not isinstance(layout, dict):
            raise ValueError('Неверный макет')
        for name, box in layout.items():
            if name not in ('title','media','body','timer','options') and not name.startswith('option') and name not in element_ids:
                raise ValueError('Неизвестный элемент макета')
            if not isinstance(box, dict):
                raise ValueError('Неверный элемент макета')
            for k, v in box.items():
                if k not in ('x','y','w','h','font') or type(v) not in (int,float) or not -100 <= v <= 200:
                    raise ValueError('Неверные координаты элемента')
    theme = doc.get('theme', {})
    if not isinstance(theme, dict):
        raise ValueError('Неверная тема')
    for key in ('bg', 'accent'):
        color = theme.get(key, '')
        if len(color) != 7 or color[0] != '#' or any(c not in '0123456789abcdefABCDEF' for c in color[1:]):
            raise ValueError('Цвета задаются в формате #RRGGBB')
    if not background_path(theme.get('background', '')):
        raise ValueError('Неверный фон темы')
    backgrounds=theme.get('backgrounds',{})
    if not isinstance(backgrounds,dict) or any(k not in ('intro','question','leaderboard','final') or not background_path(v) for k,v in backgrounds.items()):
        raise ValueError('Фоны экранов: изображение или MP4/WebM')
    audio = theme.get('audio', {})
    if not isinstance(audio, dict) or any(not media_path(v) for v in audio.values()):
        raise ValueError('Неверный звуковой файл')
    settings=doc.get('settings',{})
    if not isinstance(settings,dict):raise ValueError('Неверные правила игры')
    countdown=settings.get('countdown',5)
    low,high=settings.get('minPoints',100),settings.get('maxPoints',1000)
    mode=settings.get('scoreMode','speed')
    if type(countdown) is not int or not 0<=countdown<=15:raise ValueError('Подготовка: от 0 до 15 секунд')
    if type(low) is not int or type(high) is not int or not 0<=low<=high<=10000 or high<1:raise ValueError('Неверный диапазон очков')
    if mode not in ('speed','flat'):raise ValueError('Неизвестный подсчёт очков')
    # Keep only declared fields, including when a game is imported from JSON.
    keys = ('id','type','title','options','correct','correctAnswers','duration','explanation','media','layout','body','final','background','elements','hidden','optionColors')
    clean = dict(name=doc['name'].strip(),settings=dict(countdown=countdown,minPoints=low,maxPoints=high,scoreMode=mode), theme={k:theme[k] for k in ('bg','accent','background','backgrounds','font','audio') if k in theme},
                 slides=[{k:s[k] for k in keys if k in s} for s in slides])
    if 'defaultDuration' in settings:
        duration = settings['defaultDuration']
        if type(duration) is not int or not 5 <= duration <= 300:
            raise ValueError('Время ответа от 5 до 300 секунд')
        clean['settings']['defaultDuration'] = duration
    return clean


def initialise():
    for source in (ROOT/'static'/'builtins').glob('*'):
        if source.is_file() and source.suffix.lower() in MIME:
            target=DATA/'media'/('shu-'+source.name)
            if not target.exists():shutil.copyfile(source,target)
    with app.app_context():
        db().executescript('''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS admins (token TEXT PRIMARY KEY, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS quizzes (id TEXT PRIMARY KEY, doc TEXT NOT NULL, updated REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, doc TEXT NOT NULL,
          idx INTEGER NOT NULL DEFAULT -1, phase TEXT NOT NULL DEFAULT 'lobby', starts REAL, ends REAL,
          created REAL NOT NULL, capacity INTEGER NOT NULL DEFAULT 50, archived INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
          name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, removed INTEGER NOT NULL DEFAULT 0, joined REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS answers (session_id TEXT NOT NULL, slide_id TEXT NOT NULL,
          player_id TEXT NOT NULL REFERENCES players(id), choice INTEGER NOT NULL, received REAL NOT NULL,
          points INTEGER NOT NULL, PRIMARY KEY(session_id, slide_id, player_id));
        CREATE INDEX IF NOT EXISTS players_session ON players(session_id);
        CREATE INDEX IF NOT EXISTS answers_session ON answers(session_id, slide_id);
        ''')
        if not db().execute("SELECT value FROM config WHERE key='password'").fetchone():
            password = secrets.token_urlsafe(32) if DESKTOP else os.environ.get('ADMIN_PASSWORD')
            if not password or not 10 <= len(password) <= 256:
                raise RuntimeError('Для первого запуска задайте ADMIN_PASSWORD (10–256 символов).')
            db().execute("INSERT OR IGNORE INTO config VALUES ('password', ?)", (generate_password_hash(password),))
        if not db().execute('SELECT id FROM quizzes LIMIT 1').fetchone():
            db().execute('INSERT INTO quizzes VALUES (?,?,?)', (uid(), json.dumps(demo(), ensure_ascii=False), time.time()))
        # Add the supplied original once, including when upgrading an existing workshop.
        seed=ROOT/'static'/'builtins'/'newyear-original.json'
        if seed.exists() and not db().execute("SELECT value FROM config WHERE key='seed-original-2026-v1'").fetchone():
            doc=validate(original_quiz())
            db().execute('BEGIN IMMEDIATE')
            try:
                db().execute('INSERT OR IGNORE INTO quizzes VALUES (?,?,?)', ('original-newyear-2026-v1',json.dumps(doc,ensure_ascii=False),time.time()))
                db().execute("INSERT OR IGNORE INTO config VALUES ('seed-original-2026-v1','1')")
            finally:
                db().execute('COMMIT')


@app.get('/')
@app.get('/host')
@app.get('/display/<code>')
@app.get('/play/<code>')
def index(code=None):
    return send_from_directory(ROOT/'static', 'index.html')


@app.get('/media/<name>')
def media(name):
    if Path(name).suffix.lower() not in MIME:
        return error('Файл не найден', 404)
    return send_from_directory(DATA/'media', name, mimetype=MIME[Path(name).suffix.lower()], max_age=31536000)


@app.get('/api/health')
def health():
    return jsonify(ok=True,product='shu-quiz',version='0.3.2',build='quiz-controls',serverTime=time.time())


@app.post('/api/login')
def login():
    ip = request.remote_addr or 'local'
    now = time.time()
    with LOCK:
        recent = [t for t in LOGIN_FAILURES.get(ip, []) if now-t < 60]
        if len(recent) >= 8:
            return error('Слишком много попыток. Подождите минуту.', 429)
        pw = (request.get_json(silent=True) or {}).get('password', '')
        hashed = db().execute("SELECT value FROM config WHERE key='password'").fetchone()['value']
        if not isinstance(pw, str) or len(pw) > 256 or not check_password_hash(hashed, pw):
            LOGIN_FAILURES[ip] = recent + [now]
            return error('Неверный пароль', 403)
        LOGIN_FAILURES.pop(ip, None)
        token = uid()
        db().execute('DELETE FROM admins WHERE expires<?', (now,))
        db().execute('INSERT INTO admins VALUES (?,?)', (digest(token), now+86400*7))
    response = jsonify(ok=True)
    response.set_cookie('shu_admin', token, httponly=True, samesite='Strict', secure=PUBLIC_URL.startswith('https:'), max_age=86400*7)
    return response


@app.post('/api/logout')
def logout():
    db().execute('DELETE FROM admins WHERE token=?', (digest(request.cookies.get('shu_admin','')),))
    response = jsonify(ok=True)
    response.delete_cookie('shu_admin')
    return response


@app.get('/api/host')
@admin_required
def host():
    return jsonify(mode='desktop' if DESKTOP else 'server',quizzes=[dict(id=r['id'], **json.loads(r['doc'])) for r in db().execute('SELECT * FROM quizzes ORDER BY updated DESC')],
                   sessions=[dict(id=r['id'], code=r['code'], name=json.loads(r['doc'])['name'], phase=r['phase']) for r in db().execute('SELECT * FROM sessions WHERE archived=0 ORDER BY created DESC LIMIT 50')])


@app.post('/api/quizzes')
@admin_required
def save_quiz():
    body = request.get_json() or {}
    try:
        doc = validate(body['doc'])
    except (ValueError, KeyError, TypeError) as e:
        return error(str(e))
    ident = body.get('id') or uid()
    db().execute('INSERT INTO quizzes VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,updated=excluded.updated',
                 (ident, json.dumps(doc,ensure_ascii=False), time.time()))
    return jsonify(id=ident)


@app.post('/api/upload')
@admin_required
def upload():
    ext = Path(request.headers.get('X-Filename','')).suffix.lower()
    if ext not in MIME:
        return error('Поддерживаются PNG, JPG, WEBP, GIF, MP4, WEBM, MP3, WAV, OGG, M4A')
    content = request.get_data()
    if len(content)>35*1024*1024:return error('Медиа больше 35 МБ',413)
    if not content:
        return error('Файл пустой')
    # No HTML/SVG or executable files; media served with exact MIME and nosniff.
    signatures = {'.png':content.startswith(b'\x89PNG\r\n\x1a\n'), '.jpg':content.startswith(b'\xff\xd8'),
      '.jpeg':content.startswith(b'\xff\xd8'), '.gif':content[:6] in (b'GIF87a',b'GIF89a'),
      '.webp':content[:4]==b'RIFF' and content[8:12]==b'WEBP', '.wav':content[:4]==b'RIFF' and content[8:12]==b'WAVE',
      '.ogg':content.startswith(b'OggS'), '.webm':content.startswith(b'\x1aE\xdf\xa3'),
      '.mp4':content[4:8]==b'ftyp', '.m4a':content[4:8]==b'ftyp',
      '.mp3':content.startswith(b'ID3') or (len(content)>1 and content[0]==255 and content[1]&224==224)}
    if not signatures.get(ext):
        return error('Содержимое файла не соответствует расширению')
    name = uid()+ext
    target = DATA/'media'/name
    target.write_bytes(content)
    return jsonify(url='/media/'+name)


@app.post('/api/sessions')
@admin_required
def create_session():
    body = request.get_json() or {}
    quiz = db().execute('SELECT doc FROM quizzes WHERE id=?', (body.get('quiz_id'),)).fetchone()
    if not quiz:
        return error('Сначала сохраните игру', 404)
    with LOCK:
        code = str(secrets.randbelow(900000)+100000)
        while db().execute('SELECT id FROM sessions WHERE code=?',(code,)).fetchone():
            code = str(secrets.randbelow(900000)+100000)
        ident = uid()
        db().execute('INSERT INTO sessions(id,code,doc,created) VALUES (?,?,?,?)', (ident,code,quiz['doc'],time.time()))
    return jsonify(id=ident, code=code)


def get_session(code, at=None):
    row = db().execute('SELECT * FROM sessions WHERE code=?',(code,)).fetchone()
    if not row:
        return None
    s = dict(row)
    s['doc'] = json.loads(s['doc'])
    now = time.time() if at is None else at
    s['_observed_at'] = now
    if s['phase'] == 'countdown' and now >= s['starts']:
        s['phase'] = 'question'
    if s['phase'] in ('countdown','question') and now >= s['ends']:
        s['phase'] = 'closed'
    return s


def scoreboard(s):
    return [dict(r) for r in db().execute('''SELECT p.id,p.name,COALESCE(SUM(a.points),0) AS points,
      COUNT(a.slide_id) AS answered FROM players p LEFT JOIN answers a ON a.player_id=p.id
      WHERE p.session_id=? AND p.removed=0 GROUP BY p.id ORDER BY points DESC,p.joined ASC''',(s['id'],))]


def view(s, admin=False, player=None):
    now = s['_observed_at']
    phase = s['phase']
    result = dict(code=s['code'], name=s['doc']['name'], phase=phase, idx=s['idx'], total=len(s['doc']['slides']),
                  serverTime=now, starts=s['starts'], ends=s['ends'], theme=s['doc']['theme'], capacity=s['capacity'])
    result['settings']=s['doc'].get('settings',{})
    players = db().execute('SELECT id,name,removed FROM players WHERE session_id=? ORDER BY joined',(s['id'],)).fetchall()
    result['players'] = [dict(p) for p in players if not p['removed']]
    result['count'] = len(result['players'])
    result['joinUrl'] = (PUBLIC_URL or request.host_url.rstrip('/'))+'/play/'+s['code']
    result['slide'] = None
    if 0 <= s['idx'] < len(s['doc']['slides']):
        slide = copy.deepcopy(s['doc']['slides'][s['idx']])
        sid = slide['id']
        if phase=='countdown':
            result['preload']=[v for v in (slide.get('media'),slide.get('background'),s['doc']['theme'].get('backgrounds',{}).get('question'),s['doc']['theme'].get('background')) if v]
        answers = db().execute('SELECT choice,COUNT(*) n FROM answers a JOIN players p ON p.id=a.player_id WHERE a.session_id=? AND a.slide_id=? AND p.removed=0 GROUP BY choice',(s['id'],sid)).fetchall()
        result['answerCount'] = sum(a['n'] for a in answers)
        if phase in ('reveal','leaderboard','finished') or admin:
            result['distribution'] = [next((a['n'] for a in answers if a['choice']==i),0) for i in range(len(slide.get('options',[])))]
        if not admin:
            if phase == 'countdown':
                slide = dict(id=sid,type='question',title='Приготовься!',layout={},background=slide.get('background',''))
            elif phase != 'reveal':
                slide.pop('correct',None)
                slide.pop('correctAnswers',None)
                slide.pop('explanation',None)
        result['slide'] = slide
        if player:
            a = db().execute('SELECT choice,points FROM answers WHERE session_id=? AND slide_id=? AND player_id=?',(s['id'],sid,player['id'])).fetchone()
            result['myAnswer'] = dict(a) if a else None
            if result['myAnswer'] and phase != 'reveal':
                result['myAnswer'].pop('points',None)
    if phase in ('leaderboard','finished') or admin:
        result['ranking'] = scoreboard(s)
    if admin:
        with LOCK:
            connected={pid for _,pid in channels.get(s['code'],{}).values()}
            result['online']=sum(p['id'] in connected for p in result['players'])
        result['slides'] = s['doc']['slides']
    if player:
        result['me'] = dict(id=player['id'], name=player['name'])
    return result


@app.get('/api/session/<code>')
def session_view(code):
    s = get_session(code)
    if not s:
        return error('Игра не найдена. Проверьте код.',404)
    player = None
    token = request.headers.get('X-Player-Token','')
    if token:
        player = db().execute('SELECT * FROM players WHERE token=? AND session_id=?',(digest(token),s['id'])).fetchone()
        if not player:
            return error('Войдите в игру заново',401)
        if player['removed']:
            return error('Ведущий удалил вас из этой игры',403)
    return jsonify(view(s,player=player))


@app.get('/api/host/session/<code>')
@admin_required
def host_session(code):
    s = get_session(code)
    return jsonify(view(s,admin=True)) if s else error('Игра не найдена',404)


@app.post('/api/session/<code>/join')
def join(code):
    body = request.get_json() or {}
    name = body.get('name','')
    if not isinstance(name,str):
        return error('Введите имя')
    name = ' '.join(name.split())[:32]
    if len(name) < 2 or any(ord(c)<32 for c in name):
        return error('Имя: от 2 до 32 символов')
    with LOCK:
        db().execute('BEGIN IMMEDIATE')
        try:
            s = get_session(code)
            if not s or s['archived'] or s['phase']=='finished':
                return error('Вход в эту игру закрыт',404)
            count = db().execute('SELECT COUNT(*) FROM players WHERE session_id=? AND removed=0',(s['id'],)).fetchone()[0]
            if count >= s['capacity']:
                return error('Все 50 мест уже заняты',409)
            names = [r[0].casefold() for r in db().execute('SELECT name FROM players WHERE session_id=? AND removed=0',(s['id'],))]
            if name.casefold() in names:
                return error('Такое имя уже занято. Добавьте фамилию или цифру.',409)
            token = uid()
            ident = uid()
            db().execute('INSERT INTO players VALUES (?,?,?,?,0,?)',(ident,s['id'],name,digest(token),time.time()))
            return jsonify(token=token, id=ident, name=name)
        finally:
            db().execute('COMMIT')


@app.post('/api/session/<code>/answer')
def answer(code):
    received = time.time()
    body = request.get_json() or {}
    with LOCK:
        db().execute('BEGIN IMMEDIATE')
        try:
            s = get_session(code, at=received)
            if not s:
                return error('Игра не найдена',404)
            p = db().execute('SELECT * FROM players WHERE token=? AND session_id=?',(digest(request.headers.get('X-Player-Token','')),s['id'])).fetchone()
            if not p or p['removed']:
                return error('Участник не найден',403)
            if s['phase'] != 'question' or received < s['starts'] or received >= s['ends']:
                return error('Приём ответов закрыт',409)
            slide = s['doc']['slides'][s['idx']]
            choice = body.get('choice')
            if slide['id'] != body.get('slide_id'):
                return error('Это уже другой вопрос',409)
            if type(choice) is not int or not 0 <= choice < len(slide['options']):
                return error('Неверный вариант ответа')
            # Server-authoritative score; session keeps its own rules snapshot.
            elapsed = max(0,received-s['starts'])
            rules=s['doc'].get('settings',{})
            high,low=rules.get('maxPoints',1000),rules.get('minPoints',100)
            score=high if rules.get('scoreMode','speed')=='flat' else round(high-(high-low)*min(1,elapsed/slide['duration']))
            points=score if choice in slide.get('correctAnswers',[slide['correct']]) else 0
            try:
                db().execute('INSERT INTO answers VALUES (?,?,?,?,?,?)',(s['id'],slide['id'],p['id'],choice,received,points))
            except sqlite3.IntegrityError:
                return error('Ваш ответ уже принят',409)
            g.respondent = p['id']
            return jsonify(accepted=True, choice=choice)
        finally:
            db().execute('COMMIT')


@app.post('/api/host/session/<code>/control')
@admin_required
def control(code):
    body = request.get_json() or {}
    action = body.get('action')
    with LOCK:
        s = get_session(code)
        if not s:
            return error('Игра не найдена',404)
        if action == 'remove':
            db().execute('UPDATE players SET removed=1 WHERE id=? AND session_id=?',(body.get('player_id'),s['id']))
        elif action == 'archive':
            db().execute("UPDATE sessions SET archived=1,phase='finished' WHERE id=?",(s['id'],))
        elif action == 'reveal':
            if s['phase'] not in ('closed',):
                return error('Сначала закройте приём ответов',409)
            db().execute("UPDATE sessions SET phase='reveal' WHERE id=?",(s['id'],))
        elif action == 'close':
            if s['phase'] not in ('question','countdown'):
                return error('Сейчас нет открытого вопроса',409)
            db().execute("UPDATE sessions SET phase='closed',ends=? WHERE id=?",(time.time(),s['id']))
        elif action == 'finish':
            db().execute("UPDATE sessions SET phase='finished' WHERE id=?",(s['id'],))
        elif action in ('next','goto'):
            idx = s['idx']+1 if action=='next' else body.get('index')
            if type(idx) is not int or idx < 0 or idx >= len(s['doc']['slides']):
                return error('Слайд не найден')
            if s['phase'] in ('countdown','question','closed'):
                return error('Сначала закройте текущий вопрос',409)
            slide = s['doc']['slides'][idx]
            if slide['type']=='question':
                old = db().execute('SELECT 1 FROM answers WHERE session_id=? AND slide_id=? LIMIT 1',(s['id'],slide['id'])).fetchone()
                if old:
                    return error('Этот вопрос уже сыгран. Для повторной игры создайте новую сессию.',409)
                starts = time.time()+s['doc'].get('settings',{}).get('countdown',5)
                db().execute("UPDATE sessions SET idx=?,phase='countdown',starts=?,ends=? WHERE id=?",(idx,starts,starts+slide['duration'],s['id']))
            else:
                db().execute('UPDATE sessions SET idx=?,phase=?,starts=NULL,ends=NULL WHERE id=?',(idx,slide['type'],s['id']))
        else:
            return error('Неизвестная команда')
    return jsonify(view(get_session(code),admin=True))


@app.get('/api/qr/<code>')
def qr(code):
    if not get_session(code):
        return error('Игра не найдена',404)
    target = (PUBLIC_URL or request.host_url.rstrip('/'))+'/play/'+code
    img = qrcode.make(target, image_factory=qrcode.image.svg.SvgPathImage, border=3)
    return Response(img.to_string(), mimetype='image/svg+xml')


@app.get('/api/host/session/<code>/export')
@admin_required
def export(code):
    s = get_session(code)
    if not s:
        return error('Игра не найдена',404)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(['Место','Участник','Очки','Ответов'])
    for i,r in enumerate(scoreboard(s)):
        name = r['name']
        if name.startswith(('=','+','-','@')):
            name = "'"+name
        writer.writerow([i+1,name,r['points'],r['answered']])
    return Response('\ufeff'+out.getvalue(),mimetype='text/csv',headers={'Content-Disposition':f'attachment; filename="results-{code}.csv"'})


def archive_download(path, name):
    response=send_file(path,as_attachment=True,download_name=name,mimetype='application/zip')
    response.direct_passthrough=False
    response.call_on_close(lambda: Path(path).unlink(missing_ok=True))
    return response


def referenced_media(doc):
    names=set()
    def visit(v):
        if isinstance(v,str) and v.startswith('/media/') and media_path(v):
            names.add(v[7:])
        elif isinstance(v,dict):
            for value in v.values(): visit(value)
        elif isinstance(v,list):
            for value in v: visit(value)
    visit(doc)
    return names


@app.get('/api/quizzes/<ident>/package')
@admin_required
def quiz_package(ident):
    row=db().execute('SELECT doc FROM quizzes WHERE id=?',(ident,)).fetchone()
    if not row:return error('Игра не найдена',404)
    doc=json.loads(row['doc'])
    handle,path=tempfile.mkstemp(suffix='.zip');os.close(handle)
    with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('game.json',json.dumps(doc,ensure_ascii=False,indent=2))
        for name in sorted(referenced_media(doc)):
            mediafile=DATA/'media'/name
            if not mediafile.is_file():
                Path(path).unlink(missing_ok=True)
                return error('Не найден один из файлов игры. Загрузите его заново.',409)
            z.write(mediafile,'media/'+name)
        z.writestr('IMPORT.txt','В SHU QUIZ нажмите «Импорт игры» и выберите этот ZIP. Вопросы, оформление и медиа импортируются вместе.\n')
    return archive_download(path,'SHU_QUIZ_game.zip')


@app.post('/api/import')
@admin_required
def import_package():
    content=request.get_data()
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            infos=z.infolist()
            if len(infos)>500 or sum(i.file_size for i in infos)>150*1024*1024:
                return error('Слишком большой пакет')
            if any(i.flag_bits&1 for i in infos):return error('Архив с паролем не поддерживается')
            if 'game.json' not in z.namelist():return error('В архиве нет game.json')
            if z.getinfo('game.json').file_size>2*1024*1024:return error('Файл игры слишком большой')
            doc=validate(json.loads(z.read('game.json')))
            replacements={}
            pending=[]
            for old in referenced_media(doc):
                original='media/'+old
                if original not in z.namelist():return error('В архиве не хватает медиа: '+old)
                info=z.getinfo(original)
                if info.file_size>35*1024*1024:return error('Медиа больше 35 МБ')
                new=uid()+Path(old).suffix.lower()
                replacements['/media/'+old]='/media/'+new
                pending.append((new,z.read(original)))
            def rewrite(v):
                if isinstance(v,str):return replacements.get(v,v)
                if isinstance(v,dict):return {k:rewrite(value) for k,value in v.items()}
                if isinstance(v,list):return [rewrite(value) for value in v]
                return v
            doc=rewrite(doc)
            ident=uid()
            with LOCK:
                for name,bytes_ in pending:(DATA/'media'/name).write_bytes(bytes_)
                db().execute('INSERT INTO quizzes VALUES (?,?,?)',(ident,json.dumps(doc,ensure_ascii=False),time.time()))
            return jsonify(id=ident)
    except (ValueError,TypeError,KeyError,zipfile.BadZipFile,RuntimeError) as e:
        return error('Не удалось открыть пакет: '+str(e))


@app.get('/api/backup')
@admin_required
def full_backup():
    handle,path=tempfile.mkstemp(suffix='.zip');os.close(handle)
    with tempfile.TemporaryDirectory() as temp:
        snapshot=Path(temp)/'quiz.sqlite3'
        with LOCK:
            target=sqlite3.connect(snapshot)
            db().backup(target)
            # A public deployment must choose a fresh host password.
            target.execute('DELETE FROM admins')
            target.execute("DELETE FROM config WHERE key='password'")
            target.commit();target.close()
            mediafiles=list((DATA/'media').iterdir())
        with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
            z.write(snapshot,'shu-quiz/data/quiz.sqlite3')
            for item in mediafiles:
                if item.is_file() and item.suffix.lower() in MIME:z.write(item,'shu-quiz/data/media/'+item.name)
            for item in ROOT.rglob('*'):
                rel=item.relative_to(ROOT)
                if not item.is_file() or any(p in ('data','vendor','runtime','__pycache__','.git','.venv','tests') for p in rel.parts):continue
                if item.name in ('.env','package.json') or item.suffix in ('.zip','.pyc'):continue
                z.write(item,'shu-quiz/'+str(rel))
            z.writestr('shu-quiz/ПЕРЕНОС.txt','Данные, игры, медиа и результаты уже включены. После распаковки задайте новый пароль ведущего и PUBLIC_URL через configure.py, затем следуйте README. Локальный режим включать на публичном сервере нельзя.\n')
    return archive_download(path,'SHU_QUIZ_server_with_data.zip')


# Один процесс: события только пробуждают подписчиков. Каждый получает
# собственную проекцию из БД, а не общий административный снимок.
from flask_sock import Sock
from simple_websocket import ConnectionClosed

app.config['SOCK_SERVER_OPTIONS'] = dict(ping_interval=10, max_message_size=512)
sock = Sock(app)
channels = {}
slots = threading.BoundedSemaphore(88)  # оставляем потоки для HTTP


def notify(code, audience=None):
    with LOCK:
        for event, (host, ident) in channels.get(code, {}).items():
            if audience is None or host or ident in audience:
                event.set()


@app.after_request
def changed(response):
    if request.method == 'POST' and response.status_code == 200:
        if request.endpoint in ('join', 'control'):
            notify(request.view_args['code'])
        elif request.endpoint == 'answer':
            notify(request.view_args['code'], {None, g.get('respondent')})
        elif request.endpoint == 'logout':
            with LOCK:
                for code in channels:
                    notify(code, set())
    return response


@sock.route('/ws/<code>')
def stream(ws, code):
    origin = PUBLIC_URL or request.host_url.rstrip('/')
    if request.headers.get('Origin') != origin or not slots.acquire(False):
        return
    event = threading.Event()
    ident = None
    try:
        hello = json.loads(ws.receive(timeout=5) or '{}')
        if not isinstance(hello, dict) or not hello or not isinstance(hello.get('token',''), str):
            return
        host = hello.get('host') is True
        request.environ['HTTP_X_PLAYER_TOKEN'] = hello.get('token', '')
        event.set()
        due = heartbeat = 0
        while ws.connected:
            now = time.time()
            if event.is_set() or now >= due or (host and time.monotonic() >= heartbeat):
                with LOCK:
                    event.clear()
                    result = host_session(code) if host else session_view(code)
                    response = app.make_response(result)
                    state = response.get_json()
                    if response.status_code == 200:
                        first = event not in channels.get(code, {})
                        ident = state.get('me', {}).get('id')
                        channels.setdefault(code, {})[event] = (host, ident)
                        if first and ident:
                            notify(code, set())
                        due = {'countdown':state['starts'], 'question':state['ends']}.get(state['phase']) or float('inf')
                    else:
                        state['status'] = response.status_code
                ws.send(json.dumps(state, ensure_ascii=False))
                if response.status_code != 200:
                    return
                heartbeat = time.monotonic() + 5
            elif time.monotonic() >= heartbeat:
                ws.send(json.dumps({'tick':time.time()}))
                heartbeat = time.monotonic() + 5
            # При потере связи выход не зависит от следующего события игры.
            if ws.receive(timeout=0) is not None:
                return
            event.wait(max(0, min(.5, due-time.time(), heartbeat-time.monotonic())))
    except (ValueError, ConnectionClosed, OSError):
        pass
    finally:
        with LOCK:
            room = channels.get(code)
            if room:
                room.pop(event, None)
                if not room:
                    del channels[code]
                elif ident:
                    notify(code, set())
        slots.release()

initialise()
if __name__ == '__main__':
    app.run(host='0.0.0.0',port=int(os.environ.get('PORT','3000')),threaded=True,debug=False)
