import http.client
import threading
import unittest
from unittest.mock import patch
import server


class Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()

    def get(self, path, **headers):
        conn = http.client.HTTPConnection(*self.http.server_address, timeout=2)
        try:
            conn.request("GET", path, headers=headers)
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def test_files(self):
        for asset in server.ASSETS:
            self.assertEqual(self.get(asset)[0], 200)
        for path in ("/server.py", "/../.git/config", "/api/map?pid=1"):
            self.assertEqual(self.get(path)[0], 404)

    def test_local_only(self):
        for key in ("Host", "Origin", "Sec-Fetch-Site"):
            self.assertEqual(self.get("/api/map", **{key: "cross-site"})[0], 403)

    def test_map(self):
        with patch.object(server, "windows_map", return_value={"pid": 12}):
            self.assertEqual(self.get("/api/map"), (200, b'{"pid": 12}'))
        with patch.object(server, "windows_map", side_effect=PermissionError("Denied")):
            self.assertEqual(self.get("/api/map")[0], 503)

    def test_flags(self):
        self.assertEqual(server.protection(0x104), "RW- Guard")
        self.assertEqual(server.protection(0x20), "R-X")
