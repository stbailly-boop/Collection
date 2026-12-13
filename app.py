#!/usr/bin/env python3
"""Serveur local de consultation d'une collection importée depuis Excel."""

import hashlib
import hmac
import io
import json
import os
import posixpath
import re
import secrets
import sqlite3
import sys
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("COLLECTION_DATA_DIR", Path.home() / ".collection"))
DB_PATH = DATA_DIR / "collection.sqlite3"
SHEETS = ("Hors Maiden", "Iron Maiden", "Marillion", "Tee shirts")
ADDED = "Ajouté le"
SOURCE_NAME = "cds2014-3.xlsx"
AUTH = None
MAX_UPLOAD = 30 * 1024 * 1024
MAX_UNCOMPRESSED = 150 * 1024 * 1024
MAX_CELLS = 5_000_000
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


# ---------- authentification de l'administration ----------
PBKDF2_ITER = 200_000
SESSIONS = {}
FAILS = {"count": 0, "until": 0.0}
SESSION_TTL = 8 * 3600


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), PBKDF2_ITER).hex()
    return {"salt": salt, "hash": digest, "iterations": PBKDF2_ITER}


def load_auth():
    """Mot de passe : variable COLLECTION_ADMIN_PASSWORD, sinon fichier admin.json (créé au premier lancement)."""
    env = os.environ.get("COLLECTION_ADMIN_PASSWORD")
    if env:
        return hash_password(env)
    path = DATA_DIR / "admin.json"
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    return None


def set_password(password):
    DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = DATA_DIR / "admin.json"
    path.write_text(json.dumps(hash_password(password)), encoding="utf-8")
    os.chmod(path, 0o600)


def check_password(auth, password):
    if not auth:
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), auth["salt"].encode(), auth.get("iterations", PBKDF2_ITER)).hex()
    return hmac.compare_digest(digest, auth["hash"])


def xml_file(archive, name):
    data = archive.read(name)
    if b"\x00" in data or b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("Le classeur contient une déclaration XML non autorisée.")
    return ET.fromstring(data)


def column_index(reference):
    value = 0
    for char in reference:
        if not char.isalpha() or not char.isascii():
            break
        value = value * 26 + ord(char.upper()) - ord("A") + 1
    if not 1 <= value <= 16384:
        raise ValueError("Référence de colonne invalide.")
    return value - 1


def read_workbook(data):
    """Lit les quatre feuilles sans modifier le classeur original."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
            if sum(item.file_size for item in infos) > MAX_UNCOMPRESSED:
                raise ValueError("Le classeur décompressé est trop volumineux.")
            if len({item.filename for item in infos}) != len(infos):
                raise ValueError("Le classeur contient des fichiers en double.")
            workbook = xml_file(archive, "xl/workbook.xml")
            relationships = xml_file(archive, "xl/_rels/workbook.xml.rels")
            targets = {}
            for rel in relationships:
                if rel.get("TargetMode") == "External":
                    continue
                target = rel.get("Target", "")
                path = posixpath.normpath(
                    target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)
                )
                if path.startswith("xl/"):
                    targets[rel.get("Id")] = path
            shared = []
            if "xl/sharedStrings.xml" in archive.namelist():
                strings = xml_file(archive, "xl/sharedStrings.xml")
                shared = ["".join(node.itertext()) for node in strings.findall("m:si", NS)]
            found = {}
            for sheet in workbook.findall("m:sheets/m:sheet", NS):
                name = sheet.get("name")
                if name not in SHEETS:
                    continue
                target = targets.get(sheet.get(REL))
                if not target:
                    raise ValueError(f"Onglet inaccessible : {name}.")
                root = xml_file(archive, target)
                rows = []
                width = 0
                for row in root.findall("m:sheetData/m:row", NS):
                    cells = {}
                    for cell in row.findall("m:c", NS):
                        index = column_index(cell.get("r", ""))
                        value = cell.findtext("m:v", default="", namespaces=NS)
                        kind = cell.get("t")
                        if kind == "s":
                            value = shared[int(value)]
                        elif kind == "inlineStr":
                            inline = cell.find("m:is", NS)
                            value = "".join(inline.itertext()) if inline is not None else ""
                        elif kind == "b":
                            value = "VRAI" if value == "1" else "FAUX"
                        elif cell.find("m:f", NS) is not None and not value:
                            value = "=" + (cell.findtext("m:f", default="", namespaces=NS))
                        cells[index] = value
                        width = max(width, index + 1)
                    if any(value != "" for value in cells.values()):
                        rows.append(cells)
                    if width * len(rows) > MAX_CELLS:
                        raise ValueError(f"L'onglet {name} contient trop de cellules à afficher.")
                if not rows:
                    found[name] = {"columns": [], "rows": []}
                    continue
                columns = [rows[0].get(i, "") for i in range(width)]
                found[name] = {
                    "columns": columns,
                    "rows": [[row.get(i, "") for i in range(width)] for row in rows[1:]],
                }
            missing = [name for name in SHEETS if name not in found]
            if missing:
                raise ValueError("Onglets manquants : " + ", ".join(missing))
            return {name: found[name] for name in SHEETS}
    except (zipfile.BadZipFile, KeyError, IndexError, ET.ParseError, OverflowError) as exc:
        raise ValueError("Classeur XLSX invalide ou incomplet.") from exc


def clean(value):
    value = str(value).strip()
    if re.fullmatch(r"-?\d+\.0", value):
        return value[:-2]
    return value


def decade(year):
    return f"{year[:3]}0-{year[:3]}9" if re.fullmatch(r"\d{4}", year) else ""


# Libellés d'affichage : les en-têtes vides ou manifestement erronés du classeur
# (« Joe Keery », « Supp. ») sont déduits du contenu des colonnes. Le classeur original reste intact.
HORS = {1: "Artiste", 2: "Tag prix", 3: "Titre", 4: "Année", 5: "Support", 6: "Style", 7: "Pays",
        8: "Note", 9: "Commentaire", 10: "Commentaire achat", 11: "Lettre", 12: "Comm2", 13: "Nb", 14: "Prix"}
IRON = {0: "Artiste", 1: "Titre", 2: "Année", 3: "Support", 4: "Picture disc", 5: "Commentaire",
        6: "Nb", 7: "Prix", 8: "Commentaire 2"}
MARILLION = {0: "Artiste", 1: "Titre", 2: "Année", 3: "Support", 4: "Colonne E", 5: "Nb",
             6: "Colonne G", 7: "Colonne H", 8: "Commentaire"}


def normalize(sheets):
    """Transforme les onglets bruts en articles : retire titres, totaux et lignes vides."""
    result = {}
    for name, sheet in sheets.items():
        raw = sheet["rows"]
        out, skipped = [], 0
        if name == "Tee shirts":
            columns = ["Bloc", "Tee-shirt", "Année", "Nb", "Provenance"]
            marks = ["Grumpy Mood", "VB", "FHMC", "Autres concerts"]
            for row in raw:
                row = row + [""] * (10 - len(row))
                for block, base in (("Iron Maiden", 0), ("Autres groupes", 3)):
                    if re.search(r"[^\W\d_]", row[base]):
                        origin = ", ".join(m for m, v in zip(marks, row[6:10]) if v.strip() and base == 3)
                        out.append([block, clean(row[base]), clean(row[base + 1]), clean(row[base + 2]), origin])
                    elif any(str(v).strip() for v in row[base:base + 3]):
                        skipped += 1
            out = [[clean(v) for v in r] for r in out]
        else:
            if name == "Hors Maiden":
                labels, art, rows = HORS, 1, raw
                width = 16
            elif name == "Iron Maiden":
                labels, art, rows = IRON, 0, raw
                width = 9
            else:
                labels, art, rows = MARILLION, 0, [sheet["columns"]] + raw
                width = 9
            columns = [labels[i] for i in sorted(labels)] if name != "Hors Maiden" else [labels[i] for i in range(1, 15)]
            first = 1 if name == "Hors Maiden" else 0
            for row in rows:
                row = [clean(v) for v in row] + [""] * width
                keep = row[art] and (name != "Iron Maiden" or row[1])
                if not keep:
                    if any(row[:width]):
                        skipped += 1
                    continue
                out.append(row[first:first + len(columns)])
            year_i = columns.index("Année")
            columns.append("Décennie")
            for r in out:
                r.append(decade(r[year_i]))
        if name == "Tee shirts":
            columns.append("Décennie")
            for r in out:
                r.append(decade(r[2]))
        columns.append(ADDED)
        for r in out:
            r.append("")
        result[name] = {"columns": columns, "rows": out, "skipped": skipped}
    return result


def connect():
    DATA_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    os.chmod(DB_PATH, 0o600)
    db.execute(
        "CREATE TABLE IF NOT EXISTS imports "
        "(id INTEGER PRIMARY KEY CHECK (id = 1), workbook BLOB NOT NULL, "
        "collections TEXT NOT NULL, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    )
    return db


def save_collections(collections):
    """Enregistre les modifications faites dans l'application (le classeur original reste intact)."""
    with connect() as db:
        cur = db.execute("UPDATE imports SET collections = ? WHERE id = 1",
                         (json.dumps(collections, ensure_ascii=False),))
        if cur.rowcount != 1:
            raise ValueError("Importez d'abord un classeur.")


def validate_collections(value):
    if not isinstance(value, dict) or set(value) != set(SHEETS):
        raise ValueError("Structure de collections invalide.")
    for name, sheet in value.items():
        cols, rows = sheet.get("columns"), sheet.get("rows")
        if not isinstance(cols, list) or not isinstance(rows, list) or not all(isinstance(c, str) for c in cols):
            raise ValueError("Structure de collections invalide.")
        for row in rows:
            if not isinstance(row, list) or len(row) != len(cols) or not all(isinstance(v, str) for v in row):
                raise ValueError("Ligne invalide dans " + name)
        sheet["skipped"] = int(sheet.get("skipped", 0))
    return value


def build_payload(path):
    """Données du site statique (GitHub Pages) générées depuis le classeur."""
    data = Path(path).read_bytes()
    payload = {"collections": normalize(read_workbook(data)), "version": hashlib.sha256(data).hexdigest()[:12],
               "importedAt": "classeur " + SOURCE_NAME}
    password = os.environ.get("ADMIN_PASSWORD")
    if password:
        payload["auth"] = hash_password(password)
    return payload


def save_import(data, collections):
    with connect() as db:
        db.execute(
            "INSERT OR REPLACE INTO imports (id, workbook, collections, imported_at) "
            "VALUES (1, ?, ?, CURRENT_TIMESTAMP)",
            (data, json.dumps(collections, ensure_ascii=False)),
        )


class Handler(BaseHTTPRequestHandler):
    def valid_host(self):
        return self.headers.get("Host", "") == f"127.0.0.1:{self.server.server_port}"

    def send_data(self, status, data, content_type, headers=()):
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, status, value, headers=()):
        self.send_data(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8", headers)

    def session_token(self):
        for part in self.headers.get("Cookie", "").split(";"):
            name, _, value = part.strip().partition("=")
            if name == "session":
                return value
        return None

    def is_admin(self):
        token = self.session_token()
        expires = SESSIONS.get(token)
        if expires and expires > time.time():
            return True
        SESSIONS.pop(token, None)
        return False

    def require_admin(self):
        """Écritures réservées à l'administrateur authentifié (cookie de session + même origine)."""
        if (not self.valid_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}"):
            self.send_error(403)
            return False
        if not self.is_admin():
            self.send_json(401, {"error": "Authentification requise."})
            return False
        return True

    def post_login(self):
        if not self.valid_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return
        if time.time() < FAILS["until"]:
            self.send_json(429, {"error": "Trop de tentatives, réessayez dans quelques instants."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                raise ValueError
            password = str(json.loads(self.rfile.read(length)).get("password", ""))
        except (ValueError, AttributeError):
            self.send_json(400, {"error": "Requête invalide."})
            return
        if check_password(AUTH, password):
            FAILS["count"] = 0
            token = secrets.token_urlsafe(32)
            SESSIONS[token] = time.time() + SESSION_TTL
            cookie = f"session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_TTL}"
            self.send_json(200, {"admin": True}, [("Set-Cookie", cookie)])
        else:
            FAILS["count"] += 1
            FAILS["until"] = time.time() + min(2 ** FAILS["count"], 60)
            self.send_json(401, {"error": "Mot de passe incorrect."})

    def post_logout(self):
        SESSIONS.pop(self.session_token(), None)
        self.send_json(200, {"admin": False}, [("Set-Cookie", "session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")])

    def do_GET(self):
        if not self.valid_host():
            self.send_error(403)
            return
        static_files = {
            "/": (ROOT / "index.html", "text/html"),
            "/app.js": (ROOT / "app.js", "text/javascript"),
            "/style.css": (ROOT / "style.css", "text/css"),
            "/charts.js": (ROOT / "charts.js", "text/javascript"),
            "/table.js": (ROOT / "table.js", "text/javascript"),
        }
        if self.path in static_files:
            file, content_type = static_files[self.path]
            self.send_data(200, file.read_bytes(), content_type + "; charset=utf-8")
        elif self.path == "/api/collections":
            with connect() as db:
                row = db.execute("SELECT collections, imported_at FROM imports WHERE id = 1").fetchone()
            self.send_json(200, {"collections": json.loads(row[0]), "importedAt": row[1]} if row else
                           {"collections": {}, "importedAt": None})
        elif self.path == "/api/session":
            self.send_json(200, {"admin": self.is_admin(), "configured": AUTH is not None})
        elif self.path == "/api/source":
            if not self.is_admin():
                self.send_json(401, {"error": "Authentification requise."})
                return
            with connect() as db:
                row = db.execute("SELECT workbook FROM imports WHERE id = 1").fetchone()
            if row:
                self.send_data(200, row[0], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            else:
                self.send_error(404)
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path == "/api/login":
            return self.post_login()
        if self.path == "/api/logout":
            return self.post_logout()
        if self.path in ("/api/save", "/api/refresh", "/api/import") and not self.require_admin():
            return
        if self.path == "/api/save":
            return self.post_save()
        if self.path == "/api/refresh":
            return self.post_refresh()
        if (not self.valid_host() or self.path != "/api/import" or
                self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}" or
                self.headers.get("Content-Type") != "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"):
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_UPLOAD:
                raise ValueError("La taille du fichier doit être comprise entre 1 octet et 30 Mo.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("Le fichier reçu est incomplet.")
            collections = normalize(read_workbook(data))
            save_import(data, collections)
            self.send_json(200, {"message": "Import terminé.", "counts": {
                name: len(collection["rows"]) for name, collection in collections.items()
            }})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})


def _post_save(self):
    if (not self.valid_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}"
            or self.headers.get("Content-Type") != "application/json"):
        self.send_error(403)
        return
    try:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_UPLOAD:
            raise ValueError("Taille de requête invalide.")
        save_collections(validate_collections(json.loads(self.rfile.read(length))))
        self.send_json(200, {"message": "Modifications enregistrées."})
    except (ValueError, TypeError, AttributeError) as exc:
        self.send_json(400, {"error": str(exc)})


Handler.post_save = _post_save


def _post_refresh(self):
    """Réimporte cds2014-3.xlsx (présent à côté de l'application) et remplace toutes les données."""
    if not self.valid_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}":
        self.send_error(403)
        return
    try:
        source = ROOT / SOURCE_NAME
        if not source.is_file():
            raise ValueError(f"Fichier {SOURCE_NAME} introuvable à côté de l'application.")
        data = source.read_bytes()
        collections = normalize(read_workbook(data))
        save_import(data, collections)
        self.send_json(200, {"message": "Données mises à jour.", "counts": {n: len(c["rows"]) for n, c in collections.items()}})
    except ValueError as exc:
        self.send_json(400, {"error": str(exc)})


Handler.post_refresh = _post_refresh


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--export-static":
        out = Path(sys.argv[2] if len(sys.argv) > 2 else "data.json")
        payload = build_payload(ROOT / SOURCE_NAME)
        out.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{out} généré : " + ", ".join(f"{n} {len(c['rows'])}" for n, c in payload["collections"].items()))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "--import":
        data = Path(sys.argv[2]).read_bytes()
        collections = normalize(read_workbook(data))
        save_import(data, collections)
        for name, sheet in collections.items():
            print(f"{name} : {len(sheet['rows'])} articles ({sheet['skipped']} lignes ignorées : totaux/notes)")
        return
    global AUTH
    if len(sys.argv) >= 2 and sys.argv[1] == "--set-password":
        import getpass
        password = sys.argv[2] if len(sys.argv) > 2 else getpass.getpass("Nouveau mot de passe administrateur : ")
        if len(password) < 8:
            sys.exit("Le mot de passe doit contenir au moins 8 caractères.")
        set_password(password)
        print("Mot de passe enregistré.")
        return
    AUTH = load_auth()
    if AUTH is None:
        password = secrets.token_urlsafe(9)
        set_password(password)
        AUTH = load_auth()
        print(f"Premier lancement — mot de passe administrateur généré : {password}\n"
              "(changez-le avec : python3 app.py --set-password)", flush=True)
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Collection disponible sur http://127.0.0.1:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
