"""Verify pinned Whisper and runtime downloads, then stage the self-hosted ASR bundle."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from pathlib import Path
from shutil import copyfile, copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
import json
import tarfile

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
OUT = HERE.parents[1] / "artifacts" / "asr"
REVISION = "794207fec2761281fe63a23a94b7e9f53a4efbc1"
MODEL = f"https://huggingface.co/onnx-community/whisper-tiny.en/resolve/{REVISION}"
DECODER = "decoder_model_merged_quantized.onnx"
PART_SIZE = 16 * 1024 * 1024
MAX_SIZE = 24 * 1024 * 1024
MODEL_FILES = {
    "config.json": "251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233",
    "generation_config.json": "7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9",
    "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
    "tokenizer_config.json": "93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c",
    "tokenizer.json": "5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0",
    "onnx/encoder_model_quantized.onnx": "e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25",
    f"onnx/{DECODER}": "c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52",
}
ORT_SOURCE = "https://raw.githubusercontent.com/microsoft/onnxruntime/89f8206ba4"
WHISPER_SOURCE = "https://raw.githubusercontent.com/openai/whisper/31243bad24cc746f07d4c8bfdd2d974872cb1803"
EXTRAS = {
    "transformers.tgz": (
        "https://registry.npmjs.org/@huggingface/transformers/-/transformers-3.8.1.tgz",
        "207714c36765b87accfd9b7b0672c3505805af97140990e0d9f8ac6e3cd5471e",
    ),
    "ort.tgz": (
        "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.22.0-dev.20250409-89f8206ba4.tgz",
        "9758fa28ba1acc1b5c9ffef8d60c97b56fd2105a9476a690ed4db16a5588ae10",
    ),
    "ORT-LICENSE.txt": (f"{ORT_SOURCE}/LICENSE", "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"),
    "ORT-NOTICES.txt": (f"{ORT_SOURCE}/ThirdPartyNotices.txt", "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc"),
    "WHISPER-LICENSE.txt": (f"{WHISPER_SOURCE}/LICENSE", "b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d"),
}


def matches(path, sha256):
    if path.is_file():
        with path.open("rb") as data:
            return file_digest(data, "sha256").hexdigest() == sha256
    return False


def fetch(name, url, sha256):
    output = CACHE / Path(name).name
    if matches(output, sha256):
        return
    with NamedTemporaryFile(dir=CACHE, delete=False) as temporary:
        path = Path(temporary.name)
        try:
            with urlopen(url, timeout=60) as response:
                copyfileobj(response, temporary)
        except Exception:
            temporary.close()
            path.unlink(missing_ok=True)
            raise
    try:
        if not matches(path, sha256):
            raise ValueError(f"SHA-256 mismatch for {name}")
        path.replace(output)
    finally:
        path.unlink(missing_ok=True)


def unpack_member(archive, name, destination):
    with archive.extractfile(f"package/{name}") as source, destination.open("wb") as output:
        copyfileobj(source, output)


def main():
    CACHE.mkdir(exist_ok=True)
    models = OUT / "models" / "whisper-tiny.en"
    vendor = OUT / "vendor"
    vendor.mkdir(parents=True, exist_ok=True)
    (models / "onnx").mkdir(parents=True, exist_ok=True)
    downloads = [(name, f"{MODEL}/{name}?download=true", sha) for name, sha in MODEL_FILES.items()]
    downloads.extend((name, url, sha) for name, (url, sha) in EXTRAS.items())
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda item: fetch(*item), downloads))
    for name in ("ORT-LICENSE.txt", "ORT-NOTICES.txt", "WHISPER-LICENSE.txt"):
        copyfile(CACHE / name, vendor / name)
    with tarfile.open(CACHE / "transformers.tgz") as archive:
        unpack_member(archive, "LICENSE", vendor / "TRANSFORMERS-AND-ONNX-MODEL-APACHE-2.0.txt")
        with archive.extractfile("package/dist/transformers.web.min.js") as member:
            library = member.read().decode("utf8")
        # A module worker cannot use the document's import map. Resolve the
        # two ORT imports to the same pinned, self-hosted WASM-only build.
        for package in ("onnxruntime-common", "onnxruntime-web"):
            original = f'from"{package}"'
            assert library.count(original) == 1
            library = library.replace(original, 'from"./ort.wasm.min.mjs"')
        (vendor / "transformers.web.min.js").write_text(library, encoding="utf8")
    with tarfile.open(CACHE / "ort.tgz") as archive:
        for name in ("ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"):
            unpack_member(archive, f"dist/{name}", vendor / name)
    chunks = []
    for name, sha in MODEL_FILES.items():
        source = CACHE / Path(name).name
        if source.name != DECODER:
            copyfile(source, models / name)
            continue
        with source.open("rb") as data:
            while part := data.read(PART_SIZE):
                filename = f"decoder-{sha[:12]}-{len(chunks)}.bin"
                (models / "onnx" / filename).write_bytes(part)
                chunks.append(filename)
        model = {"size": source.stat().st_size, "sha256": sha, "parts": chunks}
        (OUT / "split-model.mjs").write_text(f"export const splitModel = {json.dumps(model)};\n", encoding="utf8")
    for name in ("index.mjs", "worker.mjs", "wav.mjs", "example.wav", "next-gap.wav",
                 "what-changed.wav", "EXAMPLE-LICENSE.txt"):
        copyfile(HERE / name, OUT / name)
    files = [path for path in OUT.rglob("*") if path.is_file()]
    assert all(path.stat().st_size < MAX_SIZE for path in files)
    print(f"Built {len(files)} ASR assets ({sum(path.stat().st_size for path in files):,} bytes)")


if __name__ == "__main__":
    main()
