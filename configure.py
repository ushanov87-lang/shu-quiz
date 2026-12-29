"""Create local .env interactively. Does not transmit credentials anywhere."""
from getpass import getpass
from pathlib import Path
from urllib.parse import urlparse
import os

target = Path(__file__).parent / '.env'
if target.exists():
    raise SystemExit('.env уже существует. Отредактируйте его вручную, чтобы не потерять настройки.')
url=input('Публичный адрес игры, например https://quiz.example.ru: ').strip().rstrip('/')
p=urlparse(url)
if p.scheme not in ('http','https') or not p.netloc or p.path or p.query or p.fragment:
    raise SystemExit('Нужен адрес корня сайта без пути, например https://quiz.example.ru')
password=getpass('Новый пароль ведущего (не менее 10 символов): ')
if len(password)<10 or len(password)>256 or any(c in password for c in ('\n','\r',"'")):
    raise SystemExit('Пароль: 10–256 символов, без перевода строки и одинарных кавычек.')
if getpass('Повторите пароль: ')!=password:
    raise SystemExit('Пароли не совпали.')
# Single quotes preserve literal $, # and spaces in Docker Compose env files.
target.write_text(f"PUBLIC_URL={url}\nADMIN_PASSWORD='{password}'\nQUIZ_DATA=/app/data\n",encoding='utf-8')
os.chmod(target,0o600)
print('Настройки записаны в .env. Для Docker: docker compose up -d --build')
