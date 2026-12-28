import base64
import http.client
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class ApiTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/"test.db"
        self.http = server.create(0, self.path)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": .02}, daemon=True).start()

    def request(self, action="state", data=None, status=200, headers=None):
        client = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=25)
        self.addCleanup(client.close)
        route = action if action.startswith("/") else "/api/"+action
        client.request("GET" if data is None else "POST", route, None if data is None else json.dumps(data),
                       {"Content-Type":"application/json", **(headers or {})})
        result = client.getresponse()
        body = result.read()
        self.assertEqual(result.status, status, body[:200])
        return json.loads(body) if "application/json" in result.getheader("Content-Type") else body

    def test_pages(self):
        for path in ['/', '/ledger', '/verify']:
            self.assertIn(b'aria-current="page"', self.request(path))
        self.assertIn(b'fetch(', self.request('/pages.js'))
        self.request('/pages.py', status=404)

    def test_routes(self):
        self.assertIn(b"app.js", self.request("/"))
        self.assertIn(b"fetch(", self.request("/app.js"))
        self.assertIn(b"accent", self.request("/style.css"))
        self.request("/local-data/x.db", status=404)
        self.request(headers={"Origin":"https://example.org"}, status=403)
        self.request(headers={"Host":"example.org"}, status=403)
        route = next(iter(server.service.ROUTES))
        self.request(route, [], 400)
        self.request(route, {}, 415, {"Content-Type":"text/plain"})

    def test_chain(self):
        p = {"tip":"0"*64,"record":"hello","votes":["A","B"]}
        a = self.request("blocks",p)
        self.request("blocks",p,422)
        b = self.request("blocks",dict(p,tip=a["digest"]))
        self.assertEqual(b["previous"],a["digest"])
        self.assertEqual(self.request("verify",{})["count"],2)
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE blocks SET record='changed' WHERE height=0")
        self.assertFalse(self.request("verify",{})["valid"])

    def test_quorum(self):
        for votes in [["A"],["A","A"],["A","X"]]:
            self.request("blocks",{"tip":"0"*64,"record":"hello","votes":votes},422)
        self.assertEqual(self.request()["blocks"],[])
