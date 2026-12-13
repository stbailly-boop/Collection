import io
import os
import unittest
import zipfile

import app


def workbook(missing=False):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        sheets = app.SHEETS[:-1] if missing else app.SHEETS
        archive.writestr("xl/workbook.xml", (
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
            "".join(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>' for i, name in enumerate(sheets, 1)) +
            "</sheets></workbook>"
        ))
        archive.writestr("xl/_rels/workbook.xml.rels", (
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            "".join(f'<Relationship Id="rId{i}" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(sheets) + 1)) +
            "</Relationships>"
        ))
        for i in range(1, len(sheets) + 1):
            archive.writestr(f"xl/worksheets/sheet{i}.xml", (
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                '<row r="1"><c r="A1" t="inlineStr"><is><t>Artiste</t></is></c>'
                '<c r="C1" t="inlineStr"><is><t>Référence</t></is></c></row>'
                '<row r="2"><c r="A2" t="inlineStr"><is><t>Épreuve</t></is></c>'
                '<c r="C2" t="inlineStr"><is><t>00123</t></is></c></row>'
                '<row r="3"><c r="A3" s="1"/></row>'
                '</sheetData></worksheet>'
            ))
    return data.getvalue()


class WorkbookTests(unittest.TestCase):
    def test_imports_all_four_sheets_without_losing_sparse_columns(self):
        result = app.read_workbook(workbook())
        self.assertEqual(list(result), list(app.SHEETS))
        for sheet in result.values():
            self.assertEqual(sheet["columns"], ["Artiste", "", "Référence"])
            self.assertEqual(sheet["rows"], [["Épreuve", "", "00123"]])

    def test_missing_sheet_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Tee shirts"):
            app.read_workbook(workbook(missing=True))

    def test_invalid_archive_is_rejected(self):
        with self.assertRaises(ValueError):
            app.read_workbook(b"not an xlsx")


class RealWorkbookTests(unittest.TestCase):
    @unittest.skipUnless(os.path.exists("cds2014-3.xlsx"), "classeur absent")
    def test_article_counts(self):
        with open("cds2014-3.xlsx", "rb") as f:
            result = app.normalize(app.read_workbook(f.read()))
        counts = {n: len(s["rows"]) for n, s in result.items()}
        self.assertEqual(counts, {"Hors Maiden": 4153, "Iron Maiden": 989, "Marillion": 63, "Tee shirts": 263})
        self.assertEqual(result["Hors Maiden"]["rows"][0][3], "1997")
        for sheet in result.values():
            self.assertEqual(sheet["columns"][-1], app.ADDED)
            self.assertTrue(all(len(r) == len(sheet["columns"]) and r[-1] == "" for r in sheet["rows"]))


class SaveTests(unittest.TestCase):
    def collections(self):
        return {name: {"columns": ["Artiste", "Titre"], "rows": [["A", "B"]], "skipped": 0} for name in app.SHEETS}

    def test_valid_collections_are_accepted(self):
        self.assertEqual(app.validate_collections(self.collections())["Marillion"]["rows"], [["A", "B"]])

    def test_row_width_mismatch_is_rejected(self):
        data = self.collections()
        data["Marillion"]["rows"] = [["seul"]]
        with self.assertRaises(ValueError):
            app.validate_collections(data)

    def test_missing_collection_is_rejected(self):
        data = self.collections()
        del data["Tee shirts"]
        with self.assertRaises(ValueError):
            app.validate_collections(data)


class StaticExportTests(unittest.TestCase):
    @unittest.skipUnless(os.path.exists("cds2014-3.xlsx"), "classeur absent")
    def test_static_payload(self):
        payload = app.build_payload("cds2014-3.xlsx")
        self.assertEqual(len(payload["collections"]["Iron Maiden"]["rows"]), 989)
        self.assertEqual(len(payload["version"]), 12)


if __name__ == "__main__":
    unittest.main()


class AuthTests(unittest.TestCase):
    def test_writes_require_login(self):
        import json
        import threading
        import urllib.error
        import urllib.request
        from http.server import ThreadingHTTPServer
        app.AUTH = app.hash_password("secret-123")
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"

        def post(path, body, cookie=None):
            headers = {"Content-Type": "application/json", "Origin": base}
            if cookie:
                headers["Cookie"] = cookie
            req = urllib.request.Request(base + path, json.dumps(body).encode(), headers)
            try:
                return urllib.request.urlopen(req)
            except urllib.error.HTTPError as exc:
                return exc
        try:
            self.assertEqual(post("/api/refresh", {}).code, 401)
            app.FAILS["until"] = 0
            self.assertEqual(post("/api/login", {"password": "faux"}).code, 401)
            app.FAILS["until"] = 0
            res = post("/api/login", {"password": "secret-123"})
            self.assertEqual(res.status, 200)
            cookie = res.headers["Set-Cookie"].split(";")[0]
            self.assertIn("HttpOnly", res.headers["Set-Cookie"])
            self.assertNotEqual(post("/api/save", {}, cookie).code, 401)
        finally:
            server.shutdown()
            app.AUTH = None
            app.SESSIONS.clear()
            app.FAILS.update(count=0, until=0.0)


class StaticAuthTests(unittest.TestCase):
    def test_payload_has_hash_only_when_password_set(self):
        os.environ["ADMIN_PASSWORD"] = "secret-123"
        try:
            auth = app.build_payload(app.ROOT / app.SOURCE_NAME)["auth"]
        finally:
            del os.environ["ADMIN_PASSWORD"]
        self.assertNotIn("secret-123", str(auth))
        self.assertTrue(app.check_password(auth, "secret-123"))
        self.assertFalse(app.check_password(auth, "autre"))
