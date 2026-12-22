"""Direct, read-only MySQL access. Credentials never enter the browser."""
import getpass
import hashlib
import json
import os
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parents[2] / '.local' / 'analytics-connection.json'


def published_story(url):
    if not isinstance(url, str) or not url.strip():
        return None, 'Ingen historiefil er konfigurert. Bruk Start analyse.cmd --configure for å angi adressen til nodegrafen.'
    try:
        with urllib.request.urlopen(url, timeout=8) as response:
            source = response.read(8 * 1024 * 1024 + 1)
        if len(source) > 8 * 1024 * 1024:
            raise ValueError('Historiefilen er for stor.')
        story = json.loads(source)
        if not isinstance(story, dict) or not isinstance(story.get('nodes'), list) or not 0 < len(story['nodes']) <= 2000:
            raise ValueError('Historiefilen har feil format.')
        return {'hash': hashlib.sha256(source).hexdigest(), 'source': url, 'story': story}, None
    except (OSError, ValueError, urllib.error.URLError):
        return None, 'Kunne ikke hente den publiserte historien. Nodegrafen trenger historien for å vise ubesøkte noder.'


def configure(path=CONFIG_PATH):
    previous = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
    if not isinstance(previous, dict):
        previous = {}
    print('\nBruk samme databasepålogging som spillet, fra odag-private/database.php. Lagres lokalt og huskes.')
    config = {}
    if 'ssl_ca' in previous:
        config['ssl_ca'] = previous['ssl_ca']
    for key, label, default in [('host', 'MySQL-server', 'mysql.stud.ntnu.no'), ('database', 'Database', ''), ('username', 'Databasebruker', '')]:
        default = previous.get(key, default)
        prompt = f'{label} [{default}]: ' if default else f'{label}: '
        config[key] = input(prompt).strip() or default
        if not config[key]:
            raise ValueError(f'{label} mangler. Start med --configure for nytt oppsett.')
    config['port'] = previous.get('port', 3306)
    config['password'] = getpass.getpass('Databasepassord (skjules): ') or previous.get('password', '')
    if not config['password']:
        raise ValueError('Databasepassord mangler. Start med --configure for nytt oppsett.')
    previous_url = previous.get('story_url') or ''
    url_prompt = 'Publisert historiefil (URL, valgfri'
    url_prompt += f', - for å fjerne) [{previous_url}]: ' if previous_url else '): '
    story_url = input(url_prompt).strip() or previous_url
    if story_url and story_url != '-':
        config['story_url'] = story_url
    path.parent.mkdir(parents=True, exist_ok=True)
    # Never make a partially written configuration the active file.
    temporary = path.with_suffix('.tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as file:
        json.dump(config, file, ensure_ascii=False, indent=2)
    temporary.replace(path)
    return config


class MySQLSource:
    def __init__(self, config_path=CONFIG_PATH):
        self.config_path = config_path

    def read(self, columns):
        try:
            import pymysql
        except ImportError:
            raise ValueError('MySQL-driver mangler. Bruk Start analyse.cmd, som installerer den lokalt.') from None
        if not self.config_path.exists():
            raise ValueError('Databaseoppsett mangler. Start med Start analyse.cmd.')
        config = json.loads(self.config_path.read_text(encoding='utf-8'))
        if not isinstance(config, dict) or any(not isinstance(config.get(key), str) or not config[key] for key in ['host','database','username','password']):
            raise ValueError('Databaseoppsettet er ufullstendig. Start analyse.cmd --configure åpner oppsettet.')
        try:
            connection = pymysql.connect(
                host=config['host'], port=int(config.get('port', 3306)), database=config['database'],
                user=config['username'], password=config['password'], charset='utf8mb4',
                connect_timeout=8, read_timeout=30, write_timeout=8,
                autocommit=None, local_infile=False, cursorclass=pymysql.cursors.DictCursor,
                # Optional CA enables certificate and hostname verification together.
                **({'ssl_ca': config['ssl_ca'], 'ssl_verify_cert': True, 'ssl_verify_identity': True} if config.get('ssl_ca') else {}),
            )
            try:
                with connection.cursor() as cursor:
                    # Reuse the existing login, but send only this fixed SELECT.
                    # Identifiers come from the checked-in schema, never user SQL.
                    selection = ', '.join('`' + name + '`' for name in columns)
                    cursor.execute('SELECT ' + selection + ' FROM `odag_game_run` ORDER BY `started_at`, `id`')
                    rows = cursor.fetchall()
            finally:
                connection.close()
        except pymysql.MySQLError as error:
            code = error.args[0] if error.args else None
            if code in (1044, 1045):
                raise ValueError('MySQL avviste påloggingen. Bruk samme databasebruker og databasepassord som spillet. Start analyse.cmd --configure endrer oppsettet.') from None
            if code in (2002, 2003, 2006, 2013):
                raise ValueError('Kan ikke nå MySQL. Koble til NTNU-nett/VPN og trykk Oppdater. Kontroller også server og port i oppsettet.') from None
            raise ValueError(f'MySQL kunne ikke lese spillrundene (feilkode {code}). Kontroller tabellformat og SELECT-tilgang.') from None
        story, story_error = published_story(config.get('story_url'))
        return {'format': 'odag-analytics-v1', 'exported_at': datetime.now(timezone.utc).isoformat(), 'tables': {'odag_game_run': rows}, 'published_story': story, 'story_error': story_error}
