"""Local analytics, automatically refreshed from MySQL using read-only access."""
import argparse
import hashlib
import json
import os
import secrets
import socket
import sqlite3
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from mysql_source import CONFIG_PATH, MySQLSource, configure

ROOT = Path(__file__).resolve().parent
SCHEMA = json.loads((ROOT / "schema.json").read_text(encoding="utf-8"))
LIMIT = 10000
MAX_BODY = 64 * 1024 * 1024
GAME_ROOT = ROOT.parents[1] / 'public' / 'js'
GAME_FILES = ['engine.js', 'validation.js', 'variables.js', 'numbers.js', 'random.js', 'conditions.js', 'text.js', 'generated/story-schema.js']


def app_version():
    files = ['server.py', 'mysql_source.py', 'launch.py', 'schema.json', 'app.js', 'model.js', 'chart.js', 'node-data.js', 'node-graph.js', 'node-worker.js', 'index.html', 'app.css']
    sources = [(ROOT / name).read_bytes() for name in files] + [(GAME_ROOT / name).read_bytes() for name in GAME_FILES]
    sources.append((ROOT.parents[1] / 'public' / 'editor' / 'layout.js').read_bytes())
    return hashlib.sha256(b''.join(sources)).hexdigest()


def instance_path(port):
    return CONFIG_PATH.with_name(f'analytics-session-{port}.json')


class LocalHTTPServer(HTTPServer):
    # SO_REUSEADDR can allow two Windows servers to receive the same port's traffic.
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


DERIVED = {
    "runs": ("Runder med varighet i sekunder. Én runde er ikke nødvendigvis én person.", {**SCHEMA["odag_game_run"]["columns"], "duration_seconds": "INTEGER"}),
    "choices": ("Innsendte valg i fullførte runder. position er rekkefølgen i handlingshistorikken.", {"run_id":"TEXT", "position":"INTEGER", "node_id":"TEXT", "choice_id":"TEXT"}),
    "answers": ("Opprinnelige svar, før eventuelle senere variabeleffekter.", {"run_id":"TEXT", "position":"INTEGER", "node_id":"TEXT", "variable":"TEXT", "value":"", "value_type":"TEXT"}),
    "run_values": ("Sluttverdier for stats, flagg og variabler; ingen historikk for mellomliggende verdier.", {"run_id":"TEXT", "kind":"TEXT", "name":"TEXT", "value":"", "value_type":"TEXT"}),
    "route_visits": ("Besøkte spillerblokker i rekkefølge, inkludert gjentakelser. Automatiske blokker er ikke lagret i ruten.", {"run_id":"TEXT", "position":"INTEGER", "node_id":"TEXT", "title":"TEXT", "node_type":"TEXT"}),
    "transitions": ("Overganger mellom to påfølgende lagrede ruteblokker.", {"run_id":"TEXT", "position":"INTEGER", "source":"TEXT", "target":"TEXT"}),
}


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def scalar(value):
    return json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list)) else value


def value_type(value):
    return "null" if value is None else "boolean" if isinstance(value, bool) else "number" if isinstance(value, (int, float)) else "text"


class Analytics:
    def __init__(self):
        self.db = None
        self.metadata = None
        self.schema = []
        self.connection_error = None
        self.source = None
        self.loaded_direct = False
        self.version = app_version()
        self.published_story = None
        self.story_error = None

    def refresh(self):
        if self.source is None:
            raise ValueError('Ingen MySQL-tilkobling er satt opp.')
        try:
            self.load(self.source.read(SCHEMA['odag_game_run']['columns']))
            self.loaded_direct = True
            self.connection_error = None
        except (ValueError, OSError) as error:
            self.connection_error = str(error)
            raise ValueError(self.connection_error) from None

    def records(self):
        if self.db is None:
            return []
        cursor = self.db.execute('SELECT * FROM runs ORDER BY started_at, id')
        columns = [column[0] for column in cursor.description]
        records = []
        for row in cursor:
            record = dict(zip(columns, row))
            for name in ['history', 'route']:
                record[name] = json.loads(record[name]) if record[name] is not None else []
            for name in ['stats', 'variables', 'flags']:
                record[name] = json.loads(record[name]) if record[name] is not None else {}
            records.append(record)
        return records

    def status(self):
        return {'loaded': self.db is not None, 'updated_at': (self.metadata or {}).get('exported_at'), 'error': self.connection_error, 'direct': self.source is not None, 'loaded_direct': self.loaded_direct, 'version': self.version}

    def load(self, snapshot):
        if not isinstance(snapshot, dict) or snapshot.get("format") != "odag-analytics-v1" or not isinstance(snapshot.get("tables"), dict):
            raise ValueError("Velg en odag-analytics-v1-eksport fra export.php.")
        db = sqlite3.connect(":memory:")
        try:
            # All construction happens in disposable RAM, never against MySQL or the input file.
            for name, definition in SCHEMA.items():
                columns = definition["columns"]
                db.execute(f"CREATE TABLE {quote(name)} ({', '.join(quote(k) + ' ' + v for k, v in columns.items())})")
                rows = snapshot["tables"].get(name, [])
                if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
                    raise ValueError(f"Ugyldige rader i {name}.")
                db.executemany(f"INSERT INTO {quote(name)} VALUES ({','.join('?' for _ in columns)})", [[scalar(row.get(k)) for k in columns] for row in rows])
            for name, (_, columns) in DERIVED.items():
                if name == "runs":
                    db.execute("CREATE VIEW runs AS SELECT *, completed_at - started_at AS duration_seconds FROM odag_game_run")
                else:
                    db.execute(f"CREATE TABLE {quote(name)} ({', '.join(quote(k) + ' ' + v for k, v in columns.items())})")
            for row in db.execute("SELECT id, history, variables, stats, flags, route FROM odag_game_run WHERE completed_at IS NOT NULL").fetchall():
                run_id, history, variables, stats, flags, route = row
                actions = json.loads(history) if history is not None else []
                for position, action in enumerate(actions):
                    if "choiceId" in action:
                        db.execute("INSERT INTO choices VALUES (?, ?, ?, ?)", (run_id, position, action.get("nodeId"), action["choiceId"]))
                    for name, value in action.get("values", {}).items():
                        db.execute("INSERT INTO answers VALUES (?, ?, ?, ?, ?, ?)", (run_id, position, action.get("nodeId"), name, scalar(value), value_type(value)))
                for kind, source in [("variable", variables), ("stat", stats), ("flag", flags)]:
                    for name, value in (json.loads(source) if source is not None else {}).items():
                        db.execute("INSERT INTO run_values VALUES (?, ?, ?, ?, ?)", (run_id, kind, name, scalar(value), value_type(value)))
                visits = json.loads(route) if route is not None else []
                for position, visit in enumerate(visits):
                    db.execute("INSERT INTO route_visits VALUES (?, ?, ?, ?, ?)", (run_id, position, visit.get("nodeId"), visit.get("title"), visit.get("type")))
                    if position:
                        db.execute("INSERT INTO transitions VALUES (?, ?, ?, ?)", (run_id, position, visits[position - 1].get("nodeId"), visit.get("nodeId")))
            db.commit()
            schema = []
            for name, definition in SCHEMA.items():
                schema.append({"name": name, **definition})
            for name, (description, columns) in DERIVED.items():
                schema.append({"name": name, "description": description, "columns": columns})
            for item in schema:
                item["count"] = db.execute(f"SELECT COUNT(*) FROM {quote(item['name'])}").fetchone()[0]
            # Warm JSON virtual tables before installing the strict authorizer.
            db.execute("SELECT value FROM json_each('[]')").fetchall()
            db.execute("SELECT value FROM json_tree('{}')").fetchall()
            db.execute("PRAGMA query_only = ON")
            db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 4 * 1024 * 1024)
            db.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 50000)
            db.setlimit(sqlite3.SQLITE_LIMIT_VDBE_OP, 100000)
            db.set_authorizer(self.authorize)
        except Exception:
            db.close()
            raise
        if self.db:
            self.db.close()
        self.db, self.schema = db, schema
        self.published_story = snapshot.get('published_story')
        self.story_error = snapshot.get('story_error')
        self.loaded_direct = False
        missing = snapshot.get("missing_tables", [])
        if not isinstance(missing, list):
            missing = []
        missing = [name for name in SCHEMA if name not in snapshot["tables"] or name in missing]
        self.metadata = {"exported_at": snapshot.get("exported_at"), "missing_tables": missing, "schema": schema}

    @staticmethod
    def authorize(action, arg1, arg2, database, source):
        allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_RECURSIVE}
        if action == sqlite3.SQLITE_FUNCTION:
            return sqlite3.SQLITE_DENY if (arg2 or "").lower() in {"load_extension", "writefile", "readfile"} else sqlite3.SQLITE_OK
        return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY

    def query(self, sql):
        if self.db is None:
            raise ValueError("Hent spillrundene med Oppdater først.")
        if not isinstance(sql, str) or not sql.strip() or len(sql) > 50000:
            raise ValueError("Skriv én SELECT- eller WITH-spørring på høyst 50 000 tegn.")
        start = time.monotonic()
        self.db.set_progress_handler(lambda: time.monotonic() - start > 3, 1000)
        try:
            cursor = self.db.execute(sql)
            if cursor.description is None:
                raise ValueError("Bare lesespørringer er tillatt.")
            columns = [column[0] for column in cursor.description]
            if len(set(columns)) != len(columns):
                raise ValueError("Resultatkolonner må ha ulike navn. Bruk AS for å gi dem navn.")
            rows = cursor.fetchmany(LIMIT + 1)
            return {"columns": columns, "rows": rows[:LIMIT], "truncated": len(rows) > LIMIT, "elapsed_ms": round((time.monotonic() - start) * 1000)}
        finally:
            self.db.set_progress_handler(None, 0)


def make_handler(analytics, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass  # Do not log private queries, answers or tokens.

        def respond(self, status, body, content_type="application/json; charset=utf-8"):
            data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            self.wfile.write(data)

        def valid_host(self):
            return self.headers.get("Host") in {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}

        def do_GET(self):
            if not self.valid_host():
                return self.respond(403, {"error": "Ugyldig vert."})
            paths = {"/": ("index.html", "text/html; charset=utf-8"), "/app.js": ("app.js", "text/javascript; charset=utf-8"), "/model.js": ("model.js", "text/javascript; charset=utf-8"), "/chart.js": ("chart.js", "text/javascript; charset=utf-8"), "/app.css": ("app.css", "text/css; charset=utf-8")}
            for name in ['node-data.js', 'node-graph.js', 'node-worker.js']:
                paths['/' + name] = (name, 'text/javascript; charset=utf-8')
            game_paths = {'/game/' + name: GAME_ROOT / name for name in GAME_FILES}
            game_paths['/graph-layout.js'] = ROOT.parents[1] / 'public' / 'editor' / 'layout.js'
            if self.path in game_paths:
                return self.respond(200, game_paths[self.path].read_bytes(), 'text/javascript; charset=utf-8')
            if self.path not in paths:
                return self.respond(404, {"error": "Finnes ikke."})
            name, mime = paths[self.path]
            self.respond(200, (ROOT / name).read_bytes(), mime)

        def do_POST(self):
            origin = self.headers.get("Origin")
            if not self.valid_host() or (origin and origin != "http://" + self.headers.get("Host", "")) or not secrets.compare_digest(self.headers.get("X-Analytics-Token", ""), token):
                return self.respond(403, {"error": "Åpne lenken fra terminalen for å få lokal tilgang."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_BODY:
                    raise ValueError("Filen eller forespørselen er for stor (maks 64 MiB).")
                data = json.loads(self.rfile.read(length))
                if not isinstance(data, dict):
                    raise ValueError("Forventet et JSON-objekt.")
                if self.path == "/api/load":
                    analytics.load(data)
                    analytics.connection_error = None
                    result = analytics.metadata
                elif self.path == "/api/query":
                    result = analytics.query(data.get("sql"))
                elif self.path == "/api/status":
                    result = analytics.status()
                elif self.path == "/api/refresh":
                    analytics.refresh()
                    result = analytics.status()
                elif self.path == "/api/records":
                    result = {'records': analytics.records(), 'status': analytics.status(), 'published_story': analytics.published_story, 'story_error': analytics.story_error}
                elif self.path == "/api/stop":
                    self.respond(200, {'stopping': True})
                    Thread(target=self.server.shutdown, daemon=True).start()
                    return
                else:
                    return self.respond(404, {"error": "Finnes ikke."})
                self.respond(200, result)
            except (ValueError, TypeError, KeyError, AttributeError, sqlite3.Error, MemoryError, OverflowError) as error:
                self.respond(400, {"error": "Spørringen eller filen ble avvist: " + str(error)})
    return Handler


def main():
    parser = argparse.ArgumentParser(description="Lokalt analyseverktøy med kun lesespørringer.")
    parser.add_argument("snapshot", nargs="?", type=Path, help="Valgfri eldre eksportfil for frakoblet bruk.")
    parser.add_argument("--configure", action="store_true", help="Endre den private databasepåloggingen.")
    parser.add_argument("--port", type=int, default=4175)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    analytics = Analytics()
    if args.snapshot:
        analytics.load(json.loads(args.snapshot.read_text(encoding="utf-8-sig")))
    else:
        if args.configure or not CONFIG_PATH.exists():
            configure()
        analytics.source = MySQLSource()
        print('Henter spillrunder fra MySQL …', flush=True)
        try:
            analytics.refresh()
        except ValueError as error:
            print(str(error), flush=True)
    token = secrets.token_urlsafe(32)
    try:
        server = LocalHTTPServer(("127.0.0.1", args.port), make_handler(analytics, token))
    except OSError:
        raise ValueError('Analyseporten er allerede i bruk. Bruk Start analyse.cmd, eller lukk et gammelt analysevindu i terminalen først.') from None
    url = f"http://127.0.0.1:{server.server_port}/#{token}"
    session_file = instance_path(server.server_port)
    session_file.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(session_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as file:
        json.dump({'url': url, 'token': token}, file)
    print(f"Åpne {url}\nKun lokal tilgang. Stopp med Ctrl+C.", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if analytics.db:
            analytics.db.close()
        try:
            if json.loads(session_file.read_text(encoding='utf-8')).get('token') == token:
                session_file.unlink()
        except (OSError, ValueError):
            pass


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (ValueError, OSError) as error:
        print('Kunne ikke starte: ' + str(error))
        raise SystemExit(1)
