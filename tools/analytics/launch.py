"""Create a project-local environment once, then start the app."""
import subprocess
import sys
import argparse
import json
import time
import urllib.error
import urllib.request
import venv
import webbrowser
from pathlib import Path
from server import app_version, instance_path


def reuse_server(arguments):
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--port', type=int, default=4175)
    parser.add_argument('--configure', action='store_true')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('snapshot', nargs='?')
    settings, unknown = parser.parse_known_args(arguments)
    if unknown:
        return False
    port = settings.port
    path = instance_path(port)
    if not path.exists():
        return False
    try:
        session = json.loads(path.read_text(encoding='utf-8'))
        origin = f'http://127.0.0.1:{port}'
        if session.get('url') != origin + '/#' + session.get('token', ''):
            return False
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def call(action):
            request = urllib.request.Request(origin + '/api/' + action, data=b'{}', headers={'Content-Type': 'application/json', 'X-Analytics-Token': session['token']})
            with opener.open(request, timeout=3) as response:
                return json.load(response)

        status = call('status')
        if status.get('version') == app_version() and not settings.configure and settings.snapshot is None:
            if not settings.no_browser:
                webbrowser.open(session['url'])
            print('Analyseverktøyet kjører allerede.' + (' Åpnet den eksisterende utgaven.' if not settings.no_browser else ''))
            return True
        call('stop')
        # The server removes its own session file after closing its socket.
        deadline = time.monotonic() + 4
        while path.exists() and time.monotonic() < deadline:
            time.sleep(.1)
        if path.exists():
            raise ValueError('Kunne ikke avslutte den gamle analyseserveren. Lukk det gamle terminalvinduet og start igjen.')
    except (OSError, urllib.error.URLError, json.JSONDecodeError):
        return False
    return False

root = Path(__file__).resolve().parents[2]
environment = root / '.local' / 'analytics-venv'
python = environment / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
if sys.version_info < (3, 11):
    print('Verktøyet krever Python 3.11 eller nyere.')
    sys.exit(1)
try:
    if reuse_server(sys.argv[1:]):
        sys.exit(0)
    if not python.exists():
        print('Klargjør analyseverktøyet første gang …', flush=True)
        venv.EnvBuilder(with_pip=True).create(environment)
    # Presence is checked without executing tests or opening a database connection.
    available = subprocess.run([str(python), '-c', 'import pymysql, cryptography'], capture_output=True)
    if available.returncode:
        subprocess.run([str(python), '-m', 'pip', 'install', '--disable-pip-version-check', '-r', str(Path(__file__).with_name('requirements.txt'))], check=True)
    sys.exit(subprocess.call([str(python), str(Path(__file__).with_name('server.py')), *sys.argv[1:]], cwd=root))
except (OSError, subprocess.CalledProcessError, ValueError) as error:
    print('Kunne ikke starte. Kontroller Python og nettilgang. Første oppstart laster ned MySQL-driveren.')
    if isinstance(error, ValueError):
        print(str(error))
    sys.exit(1)
except KeyboardInterrupt:
    sys.exit(0)
