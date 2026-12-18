"""Run the shipped ONNX WASM runtime and MiniLM in Chromium against real evidence."""

from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

from sample import COMPANY, CONTROLS, make_sample


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "artifacts" / "site"


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript",
                      ".js": "text/javascript", ".wasm": "application/wasm"}

    def __init__(self, *args):
        super().__init__(*args, directory=str(SITE))

    def translate_path(self, path):
        if path in ("/rank.mjs", "/weights.mjs"):
            return str(ROOT / "cloud" / path.lstrip("/"))
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def test_static_ranker_in_chromium():
    assert (SITE / "ort.wasm.min.js").is_file(), "Build the static site assets first."
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            page = browser.new_page()
            page.goto(f"http://127.0.0.1:{server.server_port}/weights/index.json")
            page.add_script_tag(url="/ort.wasm.min.js")
            sample = make_sample()
            result, revised, ranked = page.evaluate("""async ({company, sources, questions}) => {
                globalThis.ort.env.wasm.numThreads = 1;
                globalThis.ort.env.wasm.wasmPaths = "/";
                const { draft } = await import("/rank.mjs");
                const first = await draft({company, sources, questions});
                const changed = sources.map(source => source.text.includes("30 days")
                  ? {...source, revision: 2, text: source.text.replace("30 days", "14 days")}
                  : source);
                const second = await draft({company, sources: changed, questions: [questions[1]]});
                const alternate = {...sources[0], id: "summary", text: "Customer data is encrypted at rest."};
                const third = await draft({company, sources: [alternate, sources[0]], questions: [questions[0]]});
                return [first, second, third];
            }""", {
                "company": COMPANY,
                "sources": sample["sources"],
                "questions": [question for _, question, _ in CONTROLS],
            })
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join()

    assert result["engine"] == "MiniLM cross-encoder (ONNX WASM)"
    assert result["calls"] == 1
    assert [draft["answer"] for draft in result["drafts"]] == [
        text.split(". ", 1)[0] + "." if index == 0 else "" if index == 3 else text
        for index, (_, _, text) in enumerate(CONTROLS)
    ]
    assert result["drafts"][3]["blocked"]
    assert revised["drafts"][0]["answer"] == "Customer data is deleted within 14 days after account closure."
    assert ranked["calls"] == 1
    assert ranked["drafts"][0]["answer"] == "Customer data is encrypted at rest using AES-256."
