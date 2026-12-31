"""Private DSM shoot references and isolated client file libraries."""
import re
import secrets
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from vercel.blob import delete_blob, get_blob, put_blob

from . import db

CLIENT = "dhanalakshmi-swarna-mahal"
CHUNK = 3 * 1024 * 1024
PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
IMAGES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
          "gif": "image/gif", "webp": "image/webp", "avif": "image/avif"}
ALLOWED = set(IMAGES) | set("heic heif tif tiff bmp dng cr2 cr3 nef arw psd psb ai eps svg cdr pdf indd fig sketch zip pptx mp4 mov".split())


class Comment(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


def record(who, kind, key, body, client=CLIENT):
    db.x("""INSERT INTO calendar_activity(client_id,event_key,author,from_client,kind,body,created_at)
            VALUES(?,?,?,?,?,?,?) ON CONFLICT(event_key) DO NOTHING""",
         (client, key, who["username"], who["role"] == "client", kind, body, db.now()))


class Incoming(BaseModel):
    name: str = Field(min_length=1, max_length=240)
    size: int = Field(gt=0, le=100 * 1024 * 1024)


LIBRARIES = {
    "sk": ("sk-jewellers-yeshwanthpur", "SK Jewellers"),
    "adeshwar": ("adeshwar-diamonds", "Adeshwar Diamonds"),
    "dsm": (CLIENT, "DSM"),
}


def libraries(who):
    if not who:
        return {}
    return {slug: title for slug, (client, title) in LIBRARIES.items()
            if who["role"] == "admin" or who.get("client_id") == client
            or "files_" + slug in who.get("features", [])}


def part(key, index, client=CLIENT):
    if client != CLIENT:
        return f"libraries/{client}/{key}/{index}"
    return f"dsm/uploads/{key}/{index}"


def routes(current):
    router = APIRouter(prefix="/api/calendar")

    def user(request):
        who = current(request)
        if not who:
            raise HTTPException(401, "Sign in to access the shoot")
        if who["role"] != "admin" and who.get("client_id") != CLIENT:
            raise HTTPException(403, "This shoot belongs to another client")
        return who

    @router.get("/activity")
    def activity(request: Request, response: Response, summary: bool = False):
        who = user(request)
        response.headers.update(PRIVATE)
        admin = who["role"] == "admin"
        data = db.q1("""SELECT COALESCE(MAX(id),0) AS latest,
                       COUNT(CASE WHEN from_client=1 AND seen=0 THEN 1 END) AS unread
                       FROM calendar_activity WHERE client_id=?""", (CLIENT,))
        if not admin:
            data["unread"] = 0
        if not summary:
            data["items"] = db.q("""SELECT id,author,from_client,kind,body,created_at,seen
                                    FROM calendar_activity WHERE client_id=? AND id<=?
                                    ORDER BY id DESC""", (CLIENT, data["latest"]))
            for item in data["items"]:
                if not admin:
                    item.pop("seen")
                if not item["from_client"]:
                    item["author"] = "KYU"
        return data

    @router.post("/comments")
    def comment(request: Request, body: Comment):
        who = user(request)
        text = body.text.strip()
        if not text or chr(0) in text:
            raise HTTPException(400, "Please enter a comment")
        record(who, "comment", secrets.token_hex(16), text)
        return {"ok": True}

    @router.post("/activity/seen/{through}")
    def seen(request: Request, through: int):
        if user(request)["role"] != "admin":
            raise HTTPException(403)
        db.x("UPDATE calendar_activity SET seen=1 WHERE client_id=? AND from_client=1 AND id<=?", (CLIENT, through))
        return {"ok": True}

    @router.get("/reference/{name}")
    async def reference(request: Request, name: str):
        user(request)
        if not re.fullmatch(r"(model-[123]|look-([1-9]|1[0-9]|2[0-3]))", name):
            raise HTTPException(404)
        photo = await get_blob(f"dsm/calendar-dec26/{name}.jpg", access="private")
        return Response(photo.body, media_type="image/jpeg", headers=PRIVATE)


    return file_routes(router, user, CLIENT)


def library_routes(current, slug):
    client, _ = LIBRARIES[slug]
    router = APIRouter(prefix="/api/uploads/" + slug)

    def user(request):
        who = current(request)
        if not who:
            raise HTTPException(401, "Sign in to access uploads")
        if slug not in libraries(who):
            raise HTTPException(403, "No access to this library")
        return who

    # Keep DSM library records and blobs separate from private calendar references.
    return file_routes(router, user, "dsm-social" if slug == "dsm" else client)


def file_routes(router, user, client):
    order = "created_at DESC" if client == CLIENT else "created_at ASC, name ASC"

    @router.get("/files")
    def files(request: Request, response: Response):
        who = user(request)
        response.headers.update(PRIVATE)
        rows = db.q("SELECT file_key,name,size,created_at,owner FROM client_files WHERE client_id=? AND received=size ORDER BY " + order, (client,))
        return [{**{k: row[k] for k in ("file_key", "name", "size", "created_at")},
                 "can_delete": can_delete(who, row)} for row in rows]

    def can_delete(who, row):
        return client != CLIENT and (who["role"] == "admin" or row["owner"] == who["username"])

    if client != CLIENT:
        @router.delete("/files/{key}")
        async def remove(request: Request, key: str):
            who = user(request)
            row = db.q1("SELECT owner,size FROM client_files WHERE client_id=? AND file_key=? AND received=size", (client, key))
            if not row:
                raise HTTPException(404)
            if not can_delete(who, row):
                raise HTTPException(403, "Only the uploader or an administrator can delete this file.")
            # Keep the record available for retry if storage fails.
            await delete_blob([part(key, i, client) for i in range((row["size"] + CHUNK - 1) // CHUNK)])
            db.x("DELETE FROM calendar_activity WHERE client_id=? AND event_key=? AND kind='upload'", (client, key))
            db.x("DELETE FROM client_files WHERE client_id=? AND file_key=?", (client, key))
            return {"deleted": True}

    @router.post("/files")
    def begin(request: Request, body: Incoming):
        owner = user(request)["username"]
        name = body.name.strip()
        if (not re.fullmatch(r"[^/\\\x00-\x1f]+[.][a-zA-Z0-9]+", name)
                or name.split(".")[-1].lower() not in ALLOWED):
            raise HTTPException(400, "Unsupported file. Use a ZIP for other design formats.")
        key = secrets.token_hex(16)
        db.x("INSERT INTO client_files(file_key,client_id,owner,name,size,created_at) VALUES(?,?,?,?,?,?)",
             (key, client, owner, name, body.size, db.now()))
        return {"key": key, "chunk": CHUNK}

    @router.put("/files/{key}/{index}")
    async def upload(request: Request, key: str, index: int):
        who = user(request)
        owner = who["username"]
        row = db.q1("SELECT * FROM client_files WHERE client_id=? AND file_key=? AND owner=?", (client,key,owner))
        if not row:
            raise HTTPException(404)
        offset = index * CHUNK
        if offset < 0 or offset >= row["size"] or offset > row["received"]:
            raise HTTPException(409, "Unexpected file part")
        if row["received"] == row["size"]:
            record(who, "upload", key, row["name"], client)
        if offset < row["received"]:
            return {"received": row["received"]}
        size = min(CHUNK, row["size"] - offset)
        if request.headers.get("content-length") != str(size):
            raise HTTPException(400, "Incomplete file part")
        data = await request.body()
        if len(data) != size:
            raise HTTPException(400)
        await put_blob(part(key,index,client), data, access="private", content_type="application/octet-stream")
        db.x("UPDATE client_files SET received=? WHERE file_key=? AND received=?", (offset+size,key,offset))
        if offset + size == row["size"]:
            record(who, "upload", key, row["name"], client)
        return {"received": offset+size}

    @router.get("/files/{key}")
    async def download(request: Request, key: str, preview: bool = False):
        user(request)
        row = db.q1("SELECT * FROM client_files WHERE client_id=? AND file_key=? AND received=size", (client,key))
        if not row:
            raise HTTPException(404)
        mime = IMAGES.get(row["name"].split(".")[-1].lower()) if preview else None
        disposition = "inline" if mime else "attachment"
        headers = {**PRIVATE, "Content-Length": str(row["size"]), "Content-Security-Policy": "default-src 'none'; sandbox",
                   "Content-Disposition": disposition + "; filename*=UTF-8''" + quote(row["name"], safe="")}

        async def stream():
            for i in range((row["size"] + CHUNK - 1) // CHUNK):
                yield (await get_blob(part(key,i,client), access="private")).body

        return StreamingResponse(stream(), headers=headers, media_type=mime or "application/octet-stream")

    return router
