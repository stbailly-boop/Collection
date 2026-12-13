#!/usr/bin/env python3
"""Serveur local de consultation d'une collection importée depuis Excel."""

import io
import json
import os
import posixpath
import sqlite3
import sys
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("COLLECTION_DATA_DIR", Path.home() / ".collection"))
DB_PATH = DATA_DIR / "collection.sqlite3"
SHEETS = ("Hors Maiden", "Iron Maiden", "Marillion", "Tee shirts")
MAX_UPLOAD = 30 * 1024 * 1024
MAX_UNCOMPRESSED = 150 * 1024 * 1024
MAX_CELLS = 5_000_000
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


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

    def send_data(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, status, value):
        self.send_data(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        if not self.valid_host():
            self.send_error(403)
            return
        static_files = {
            "/": (ROOT / "index.html", "text/html"),
            "/app.js": (ROOT / "app.js", "text/javascript"),
            "/style.css": (ROOT / "style.css", "text/css"),
        }
        if self.path in static_files:
            file, content_type = static_files[self.path]
            self.send_data(200, file.read_bytes(), content_type + "; charset=utf-8")
        elif self.path == "/api/collections":
            with connect() as db:
                row = db.execute("SELECT collections, imported_at FROM imports WHERE id = 1").fetchone()
            self.send_json(200, {"collections": json.loads(row[0]), "importedAt": row[1]} if row else
                           {"collections": {}, "importedAt": None})
        elif self.path == "/api/source":
            with connect() as db:
                row = db.execute("SELECT workbook FROM imports WHERE id = 1").fetchone()
            if row:
                self.send_data(200, row[0], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            else:
                self.send_error(404)
        else:
            self.send_error(404)

    def do_POST(self):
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
            collections = read_workbook(data)
            save_import(data, collections)
            self.send_json(200, {"message": "Import terminé.", "counts": {
                name: len(collection["rows"]) for name, collection in collections.items()
            }})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})


def main():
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
