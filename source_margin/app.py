from __future__ import annotations

from collections import OrderedDict
from functools import lru_cache
import json
import logging
from pathlib import Path
from secrets import token_urlsafe
from threading import Lock
from time import monotonic, perf_counter
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from starlette.datastructures import UploadFile
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
import pymupdf

from .collection import corpus, manifest, publication, source_pdf
from .model import get_model
from .review import LexicalIndex, Policy, candidates, decide
from .sources import DATA, draft_claims, extract_pdf, render_page


STATIC = Path(__file__).resolve().parent / "static"
MAX_FILE = 8 * 1024 * 1024
MAX_TOTAL = 20 * 1024 * 1024
MAX_FILES = 5
MAX_CLAIMS = 24
MAX_CLAIM_LENGTH = 420
UPLOAD_TTL = 30 * 60
MAX_SESSIONS = 6
DEMO_IDS = ("C064", "C041", "C051", "C049", "C078", "C044")
LOG = logging.getLogger(__name__)

app = FastAPI(title="Source Margin", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]"])
app.mount("/static", StaticFiles(directory=STATIC), name="static")
_sessions: OrderedDict[str, tuple[float, dict[str, bytes]]] = OrderedDict()
_sessions_lock = Lock()


@app.middleware("http")
async def local_request(request: Request, call_next):
    if request.method == "POST":
        origin = request.headers.get("origin")
        if origin and urlsplit(origin).netloc != request.headers.get("host"):
            return Response("This endpoint accepts requests from the local app.", status_code=403)
        length = request.headers.get("content-length")
        if length is None or not length.isdecimal() or int(length) > MAX_TOTAL + 128 * 1024:
            return Response("Request exceeds the local upload limit.", status_code=413)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
        "object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    )
    if request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-store"
    return response


@lru_cache(maxsize=1)
def evaluation():
    return json.loads((DATA / "evaluation.json").read_text("utf-8"))


def purge_sessions():
    cutoff = monotonic() - UPLOAD_TTL
    for key, (created, _) in list(_sessions.items()):
        if created < cutoff:
            del _sessions[key]


def store_uploads(blobs: dict[str, bytes]) -> str:
    key = token_urlsafe(22)
    with _sessions_lock:
        purge_sessions()
        if len(_sessions) >= MAX_SESSIONS:
            _sessions.popitem(last=False)
        _sessions[key] = (monotonic(), blobs)
    return key


@app.get("/")
def home():
    return FileResponse(STATIC / "index.html")


@app.get("/api/demo")
def demo():
    rows = {r["id"]: r for r in evaluation()["rows"]}
    selected = [rows[key] for key in DEMO_IDS]
    return {"draft": "\n".join(row["claim"] for row in selected), "session": "demo",
            "sources": [{**value, "url": publication(source)}
                        for source, value in manifest().items() if value["split"] == "holdout"],
            "results": [{"claim": row["claim"], "candidates": row["candidates"], **row["systems"]["guarded"]}
                        for row in selected]}


@app.get("/api/evaluation")
def benchmark():
    return evaluation()


def do_review(draft: str, uploads: list[tuple[str, bytes]]) -> dict:
    claims = draft_claims(draft)
    if not claims or len(claims) > MAX_CLAIMS or any(len(claim) > MAX_CLAIM_LENGTH for claim in claims):
        raise HTTPException(422, f"Enter 1–{MAX_CLAIMS} claims of at most {MAX_CLAIM_LENGTH} characters each.")
    start = perf_counter()
    blobs = {}
    if uploads:
        passages = []
        for i, (title, blob) in enumerate(uploads, start=1):
            source = str(i)
            try:
                passages.extend(extract_pdf(blob, source, title))
            except (ValueError, pymupdf.FileDataError, RuntimeError) as exc:
                message = str(exc) if isinstance(exc, ValueError) else f"{title} could not be read as a PDF."
                raise HTTPException(422, message) from exc
            blobs[source] = blob
        index = LexicalIndex(passages)
    else:
        index = corpus("holdout")
    try:
        model = get_model()
        policy = Policy(**evaluation()["policy"])
        results = [decide(claim, candidates(model, index, claim), policy) for claim in claims]
    except Exception as exc:
        LOG.exception("Local verification failed")
        raise HTTPException(503, "Local verification failed. See the server log and try again.") from exc
    return {"results": results, "session": store_uploads(blobs) if blobs else "demo",
            "elapsed_ms": round((perf_counter() - start) * 1000)}


@app.post("/api/review")
async def review(request: Request):
    async with request.form(max_files=MAX_FILES, max_fields=2, max_part_size=12_000) as form:
        draft = form.get("draft")
        files = form.getlist("sources")
        if not isinstance(draft, str) or len(draft) > 10_080 or any(not isinstance(item, UploadFile) for item in files):
            raise HTTPException(422, "Send a draft and up to five PDF sources.")
        uploads = []
        total = 0
        for item in files:
            content = await item.read(MAX_FILE + 1)
            title = (item.filename or "Untitled PDF").replace("\\", "/").rsplit("/", 1)[-1][:120]
            total += len(content)
            if len(content) > MAX_FILE or total > MAX_TOTAL:
                raise HTTPException(413, "Upload up to 8 MB per PDF and 20 MB total.")
            if not content.startswith(b"%PDF-"):
                raise HTTPException(422, f"{title} is not a PDF.")
            uploads.append((title, content))
    return await run_in_threadpool(do_review, draft, uploads)


@app.get("/api/page/{session}/{source}/{page}")
def page_image(session: str, source: str, page: int):
    if session == "demo" and source in manifest():
        blob = source_pdf(source).read_bytes()
    else:
        with _sessions_lock:
            purge_sessions()
            entry = _sessions.get(session)
            blob = entry[1].get(source) if entry else None
    if not blob:
        raise HTTPException(404, "This source view has expired. Run the review again.")
    try:
        return Response(render_page(blob, page), media_type="image/png")
    except IndexError as exc:
        raise HTTPException(404, "Page not found.") from exc


@app.get("/api/source/{source}")
def public_source(source: str):
    if source not in manifest():
        raise HTTPException(404)
    return FileResponse(source_pdf(source), media_type="application/pdf")
