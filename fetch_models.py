"""Install and verify both local models. Inference never needs network access."""
from pathlib import Path
from fetch_generator import _download, _verified, main as install_generator

ROOT = Path(__file__).resolve().parent / ".models"
REVISION = "233902d25c440f23af6f7d6e94d2946bac0bee0a"
BASE = f"https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2/resolve/{REVISION}"
RANKER = {
    "onnx/model.onnx": (91_011_230, "5d3e70fd0c9ff14b9b5169a51e957b7a9c74897afd0a35ce4bd318150c1d4d4a"),
    "tokenizer.json": (711_396, "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66"),
}

def browser_ranker():
    name = "model_quint8_avx2.onnx"
    path = ROOT / name
    size = 23_200_716
    sha = "c80a8b34256ea453093d612e3ac48d3d965a0c0a48c7906709af8b8e28461bf9"
    if not _verified(path, size, sha):
        ROOT.mkdir(exist_ok=True, parents=True)
        _download("onnx/" + name, path, size, sha, BASE)
    return path


def main():
    ROOT.mkdir(exist_ok=True)
    for name, (size, digest) in RANKER.items():
        dest = ROOT / Path(name).name
        if not _verified(dest, size, digest):
            print("Fetching", name)
            _download(name, dest, size, digest, BASE)
        print("Verified", name)
    install_generator()


if __name__ == "__main__":
    main()
