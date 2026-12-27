import sqlite3
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import calendar_files as calendar, db


class CalendarActivity(unittest.TestCase):
    def setUp(self):
        conn = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.executescript(db.SCHEMA)
        self.addCleanup(conn.close)
        for p in (patch.object(db, "_conn", conn), patch.object(db, "_pg", return_value=False),
                  patch.object(calendar, "put_blob", new_callable=AsyncMock)):
            p.start()
            self.addCleanup(p.stop)
        self.user = dict(username="client", role="client", client_id=calendar.CLIENT)
        app = FastAPI()
        app.include_router(calendar.routes(lambda request: self.user))
        self.client = TestClient(app, base_url="http://testserver/api/calendar/")

    def test_upload_alert_only_once_after_completion(self):
        c = self.client
        start = c.post("files", json={"name": "design.psd", "size": calendar.CHUNK + 1}).json()
        url = "files/" + start["key"]
        self.assertEqual(c.put(url + "/0", content=b"x"*calendar.CHUNK).status_code, 200)
        self.assertEqual(c.get("activity").json()["items"], [])
        for _ in range(2):
            self.assertEqual(c.put(url + "/1", content=b"x").status_code, 200)
        self.user["role"] = "admin"
        self.assertEqual(c.get("activity").json()["unread"], 1)

    def test_isolation_and_read_boundary(self):
        c = self.client
        self.assertEqual(c.post("comments", json={"text":" "}).status_code, 400)
        c.post("comments", json={"text":"One"})
        first = c.get("activity").json()["latest"]
        c.post("comments", json={"text":"Two"})
        url = f"activity/seen/{first}"
        self.assertEqual(c.post(url).status_code, 403)
        self.user["client_id"] = "other"
        self.assertEqual(c.get("activity").status_code, 403)
        self.assertEqual(c.post("comments", json={"text":"Three"}).status_code, 403)
        self.user["role"] = "admin"
        c.post("comments", json={"text":"Reply"})
        c.post(url)
        self.assertEqual(c.get("activity").json()["unread"], 1)
