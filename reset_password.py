"""Run locally as the server administrator. Never sends a password over the network."""
from getpass import getpass
import os
from pathlib import Path
import sqlite3
from werkzeug.security import generate_password_hash

path=Path(os.environ.get('QUIZ_DATA',Path(__file__).parent/'data'))/'quiz.sqlite3'
if not path.exists():
    raise SystemExit('База не найдена. Проверьте QUIZ_DATA.')
password=getpass('Новый пароль ведущего: ')
if not 10<=len(password)<=256 or getpass('Повторите пароль: ')!=password:
    raise SystemExit('Пароли должны совпадать, длина 10–256 символов.')
with sqlite3.connect(path) as db:
    db.execute("UPDATE config SET value=? WHERE key='password'",(generate_password_hash(password),))
    db.execute('DELETE FROM admins')
print('Пароль обновлён, старые входы завершены.')
