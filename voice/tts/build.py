"""Prepare hash-pinned same-origin Kokoro speech assets."""

import hashlib
import io
import json
from pathlib import Path
import shutil
import tarfile
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUTPUT = ROOT / "artifacts" / "tts"
ASSETS = ROOT / "artifacts" / "cloud-assets" / "node_modules" / "onnxruntime-web"
HF = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/"
NPM = "https://registry.npmjs.org/misaki-js/-/misaki-js-0.2.0.tgz"
MODEL = "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478"
VOICE = "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b"
TOKENIZER = "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34"
MISAKI = "f6c44c37adf6a5c86c6e4a1174f555ef21442be817c2ddd3deae6fcc3ba05640"
CHUNK_SIZE = 20 * 1024**2
MISAKI_FILES = (
    "LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md", "licenses/spacy.txt", "licenses/phonemis-MIT.txt",
    "src/index.js", "src/bart.js", "src/g2p.js", "src/lexicon.js", "src/normalize.js",
    "src/num2words-en.js", "src/tagger.js", "src/tokenizer.js",
    "data/bart-us.bin", "data/bart-us.json", "data/us_gold.json", "data/us_silver.json",
    "data/spacy-tokenizer.json", "data/tagger.json",
)


def verified(name, url, digest):
    path = HERE / name
    if path.is_file():
        data = path.read_bytes()
    else:
        with urlopen(url, timeout=90) as response:
            data = response.read(101 * 1024**2)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {name}")
    if not path.exists():
        path.write_bytes(data)
    return data


def build():
    runtime_manifest = json.loads((ASSETS / "package.json").read_text(encoding="utf-8"))
    if runtime_manifest["version"] != "1.31.1":
        raise ValueError("Install the workspace's pinned onnxruntime-web 1.31.1 first.")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name in ("index.mjs", "worker.mjs", "text.mjs", "NOTICES.md", "APACHE-LICENSE.txt"):
        shutil.copyfile(HERE / name, OUTPUT / name)
    for name in ("ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"):
        shutil.copyfile(ASSETS / "dist" / name, OUTPUT / name)
    for name in ("ORT-LICENSE.txt", "ORT-ThirdPartyNotices.txt"):
        shutil.copyfile(HERE / name, OUTPUT / name)

    for name, remote, digest in (
        ("af_heart.bin", "voices/af_heart.bin?download=true", VOICE),
        ("tokenizer.json", "tokenizer.json", TOKENIZER),
    ):
        (OUTPUT / name).write_bytes(verified(name, HF + remote, digest))
    package = verified("misaki-js.tgz", NPM, MISAKI)
    with tarfile.open(fileobj=io.BytesIO(package), mode="r:gz") as archive:
        for name in MISAKI_FILES:
            path = OUTPUT / "misaki" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(archive.extractfile(f"package/{name}").read())

    model = verified("kokoro.onnx", HF + "onnx/model_quantized.onnx?download=true", MODEL)
    parts = []
    for offset in range(0, len(model), CHUNK_SIZE):
        part = model[offset:offset + CHUNK_SIZE]
        name = f"kokoro-q8-{MODEL[:10]}-{len(parts)}.bin"
        (OUTPUT / name).write_bytes(part)
        parts.append({"name": name, "offset": offset, "length": len(part)})
    (OUTPUT / "model.json").write_text(
        json.dumps({"size": len(model), "sha256": MODEL, "parts": parts}), encoding="utf-8"
    )
    for path in OUTPUT.rglob("*"):
        if path.is_file() and path.stat().st_size >= 24 * 1024**2:
            raise ValueError(f"{path.name} exceeds the 24 MiB limit")


if __name__ == "__main__":
    build()
