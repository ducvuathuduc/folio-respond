
"""Serve Folio over loopback and process files without retaining them."""

import argparse
from base64 import b64decode
from binascii import Error as Base64Error
from io import BytesIO
import logging
import mimetypes
from pathlib import Path
import re
from typing import Annotated, Literal

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints
from pypdf import PdfReader
from starlette.datastructures import Headers, MutableHeaders

from drafting import SPLIT_PASSAGES, suggest
from sample import VARIANTS, make_sample
from workbook import MAX_QUESTIONS, MAX_UPLOAD, export_book, extract_rows, inspect_book


BODY_LIMIT = 48 * 1024 * 1024
ROOT = Path(__file__).resolve().parent
PRIVATE_VOICE = False
FILE_FIELD_LIMIT = 4 * ((MAX_UPLOAD + 2) // 3)
GENERATION_BODY_LIMIT = 40 * 1024
SOURCE_TEXT_LIMIT = 200_000
MAX_PDF_PAGES = 100
LOOPBACK_HOST = re.compile(r"(?:localhost|127[.]0[.]0[.]1|\[::1\])(?::[0-9]{1,5})?")
XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CSP = (
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
    "font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
    "object-src 'none'; worker-src 'self' blob:; base-uri 'none'; "
    "frame-ancestors 'none'; form-action 'none'"
)

pdf_logger = logging.getLogger("pypdf")
pdf_logger.addHandler(logging.NullHandler())
pdf_logger.propagate = False


def problem(message, status=400):
    return JSONResponse({"detail": message}, status_code=status)


class LocalBoundary:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        host = headers.get("host", "").lower()
        peer = (scope.get("client") or ("", 0))[0]
        test_client = peer == "testclient" and host == "testserver"
        origin = headers.get("origin")

        async def send_local(message):
            if message["type"] == "http.response.start":
                response_headers = MutableHeaders(scope=message)
                response_headers["Content-Security-Policy"] = (
                    CSP.replace("connect-src 'self';", "connect-src 'self' https://api.cartesia.ai wss://api.cartesia.ai;")
                    if PRIVATE_VOICE else CSP
                )
                response_headers["Permissions-Policy"] = "microphone=(self), camera=(), geolocation=()"
                response_headers["X-Content-Type-Options"] = "nosniff"
                response_headers["Referrer-Policy"] = "no-referrer"
                response_headers["Cross-Origin-Resource-Policy"] = "same-origin"
                response_headers["Cache-Control"] = "no-store"
            await send(message)

        if (len(headers.getlist("host")) != 1
                or not (test_client or (peer in {"127.0.0.1", "::1"} and LOOPBACK_HOST.fullmatch(host)))
                or headers.get("sec-fetch-site") in {"cross-site", "same-site"}
                or (origin is not None and origin != f"{scope['scheme']}://{host}")):
            await problem("This service accepts requests from its local origin only.", 403)(
                scope, receive, send_local
            )
            return

        bounded_receive = receive
        if scope["method"] == "POST" and scope["path"].startswith("/api/"):
            content_type = headers.get("content-type", "").partition(";")[0].strip().lower()
            if content_type != "application/json":
                await problem("Send an application/json request.")(scope, receive, send_local)
                return

            path = scope["path"].rstrip("/")
            limit = BODY_LIMIT
            if path == "/api/generate":
                limit = min(limit, GENERATION_BODY_LIMIT)
            elif path != "/api/export":
                limit = min(limit, FILE_FIELD_LIMIT + 4096)
            content_length = headers.get("content-length", "")
            if content_length and (
                not content_length.isascii() or not content_length.isdecimal()
                or len(content_length) > 10 or int(content_length) > limit
            ):
                await problem("Request body is too large.")(scope, receive, send_local)
                return
            body = bytearray()
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                if len(body) + len(chunk) > limit:
                    await problem("Request body is too large.")(scope, receive, send_local)
                    return
                body.extend(chunk)
                if not message.get("more_body", False):
                    break

            delivered = False

            async def bounded_receive():
                nonlocal delivered
                if delivered:
                    return await receive()
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, bounded_receive, send_local)


class FileInput(BaseModel):
    data: str = Field(min_length=1, max_length=FILE_FIELD_LIMIT)

    def decode(self):
        try:
            data = b64decode(self.data, validate=True)
        except (Base64Error, ValueError):
            raise ValueError("Upload a valid base64 file.") from None
        if not 0 < len(data) <= MAX_UPLOAD:
            raise ValueError("Upload a file of at most 5 MiB.")
        return data


class MappingInput(FileInput):
    sheet: str = Field(min_length=1, max_length=64)
    question_col: str = Field(min_length=1, max_length=3)
    answer_col: str = Field(min_length=1, max_length=3)
    start_row: int = Field(strict=True, ge=1, le=1_048_576)

    def rows(self, book):
        return extract_rows(book, self.sheet, self.question_col, self.answer_col, self.start_row)


class Review(BaseModel):
    row: int = Field(strict=True, ge=1, le=1_048_576)
    answer: str = Field(min_length=1, max_length=32_767)
    status: Literal["approved", "gap"]


class ExportInput(MappingInput):
    reviews: list[Review] = Field(min_length=1, max_length=MAX_QUESTIONS)


class Source(BaseModel):
    id: str = Field(min_length=1, max_length=200)
    title: str = Field(default="", max_length=500)
    text: str = Field(max_length=SOURCE_TEXT_LIMIT)
    scope: Literal["company", "provider"]
    entity: str = Field(min_length=1, max_length=500)
    expires: str = Field(default="", max_length=64)
    revision: int = Field(default=1, strict=True, ge=1)


class DraftInput(BaseModel):
    questions: list[Annotated[str, StringConstraints(min_length=1, max_length=32_767)]] = Field(
        min_length=1, max_length=MAX_QUESTIONS
    )
    sources: list[Source] = Field(max_length=100)
    company: str = Field(min_length=1, max_length=500)


class GenerationInput(BaseModel):
    question: str = Field(min_length=1, max_length=2_000)
    quote: str = Field(min_length=1, max_length=1_200)


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(LocalBoundary)


@app.exception_handler(RequestValidationError)
async def invalid_input(_request: Request, exc: RequestValidationError):
    error = exc.errors()[0]
    if error["type"] == "json_invalid":
        return problem("Send a valid JSON request.")
    location = error["loc"]
    field = ".".join(str(part) for part in location[1:])
    return problem(f"Check the request field {field}." if field else "Send a valid JSON request.")


@app.exception_handler(ValueError)
async def invalid_value(_request: Request, exc: ValueError):
    return problem(str(exc))


@app.get("/api/sample")
def sample(variant: Annotated[int, Query(ge=0, lt=len(VARIANTS))] = 0):
    return make_sample(variant)


@app.post("/api/inspect")
def inspect(payload: FileInput):
    return inspect_book(payload.decode())


@app.post("/api/rows")
def rows(payload: MappingInput):
    return payload.rows(payload.decode())


@app.post("/api/export")
def export(payload: ExportInput):
    book = payload.decode()
    expected = {row["row"] for row in payload.rows(book)}
    answers = {review.row: review.answer for review in payload.reviews}
    if answers.keys() != expected or len(answers) != len(payload.reviews):
        raise ValueError("Provide one approved answer or recorded gap for every question.")
    if any(not answer.strip() for answer in answers.values()):
        raise ValueError("Every approved answer or recorded gap needs text.")
    return Response(
        export_book(book, payload.sheet, payload.answer_col, answers),
        media_type=XLSX_MEDIA,
        headers={"Content-Disposition": 'attachment; filename="Folio-reviewed.xlsx"'},
    )


@app.post("/api/draft")
def draft(payload: DraftInput):
    if not payload.company.strip():
        raise ValueError("Enter the company name before drafting.")
    if sum(len(source.text) for source in payload.sources) > SOURCE_TEXT_LIMIT:
        raise ValueError("Evidence must contain at most 200,000 characters in total.")
    if sum(len(SPLIT_PASSAGES.split(source.text)) for source in payload.sources) > 1_500:
        raise ValueError("Evidence must contain at most 1,500 passages in total.")
    return suggest(payload.questions, [source.model_dump() for source in payload.sources], payload.company)


@app.post("/api/generate")
def generate(payload: GenerationInput):
    if not payload.question.strip() or not payload.quote.strip():
        raise ValueError("Provide a question and an evidence excerpt.")
    try:
        from generation import generate as generate_locally

        return generate_locally(payload.question, payload.quote)
    except ImportError:
        raise ValueError("The optional local generation backend is unavailable.") from None


@app.post("/api/pdf")
def pdf(payload: FileInput):
    data = payload.decode()
    if not data.startswith(b"%PDF-"):
        raise ValueError("Upload a readable PDF with selectable text.")
    parts = []
    length = 0
    try:
        reader = PdfReader(BytesIO(data), xref_stream_maximum_entries=100_000,
                           xref_rebuild_maximum_entries=100_000)
        if reader.is_encrypted or len(reader.pages) > MAX_PDF_PAGES:
            return problem("Upload an unencrypted PDF with at most 100 pages.")
        for page in reader.pages:
            part = page.extract_text().strip()
            length += len(part) + 2
            if length > SOURCE_TEXT_LIMIT:
                return problem("PDF text must contain at most 200,000 characters.")
            if part:
                parts.append(part)
    except Exception:
        return problem("Upload a readable PDF with selectable text.")
    if not parts:
        raise ValueError("This PDF contains no selectable text. Paste the relevant evidence instead.")
    return {"text": "\n\n".join(parts)}


mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")


@app.get("/voice-provider.mjs")
def provider_module():
    if PRIVATE_VOICE:
        return FileResponse(ROOT / "integrations/cartesia/provider.mjs", media_type="text/javascript")
    return FileResponse(ROOT / "web/voice-provider.mjs", media_type="text/javascript")


@app.get("/cartesia/adapter.mjs")
def private_adapter():
    path = ROOT / "integrations/cartesia/dist/adapter.mjs"
    if not PRIVATE_VOICE or not path.is_file():
        return problem("The optional voice provider is not installed.", 404)
    return FileResponse(path, media_type="text/javascript")


for component in ("asr", "tts"):
    directory = ROOT / "artifacts" / component
    if directory.is_dir():
        app.mount("/" + component, StaticFiles(directory=directory), name=component)
app.mount("/", StaticFiles(directory=Path(__file__).resolve().parent / "web", html=True), name="folio")


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description="Run Folio on this computer.")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--private-voice", action="store_true", help="Offer opt-in Cartesia on loopback")
    args = parser.parse_args()
    PRIVATE_VOICE = args.private_voice
    uvicorn.run(app, host="127.0.0.1", port=args.port, access_log=False, proxy_headers=False)
