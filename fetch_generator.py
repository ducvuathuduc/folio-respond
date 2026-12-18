"""Fetch the optional public FLAN-T5-small checkpoint and verify its hashes."""

import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from generation import DECODER, ENCODER, MODEL_DIR, TOKENIZER

REVISION = "311454e83bc784267fd7eef5940ee854144abbec"
BASE_URL = f"https://huggingface.co/Xenova/flan-t5-small/resolve/{REVISION}"
FILES = {
    f"onnx/{ENCODER}": (
        35_759_127, "968ce399b8dcdfd4c36833db51e9f78f327f7272ee9e2777fc2b3c8693208e90",
    ),
    f"onnx/{DECODER}": (
        58_943_318, "7f090cbd1281a9c896a070b424ceb18df45da6e78d16895a14c72387708db216",
    ),
    TOKENIZER: (
        2_422_164, "d7af4599a1914d04aaf44839418757f40ccca4c78033edeba369484978378335",
    ),
}


def _verified(path, expected_size, expected_hash):
    if not path.is_file() or path.stat().st_size != expected_size:
        return False
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest() == expected_hash


def _download(relative_url, destination, size, checksum, base_url=BASE_URL):
    temporary = None
    try:
        with NamedTemporaryFile(dir=destination.parent, delete=False) as file:
            temporary = Path(file.name)
            received = 0
            with urlopen(f"{base_url}/{relative_url}?download=true", timeout=60) as response:
                while chunk := response.read(1024 * 1024):
                    received += len(chunk)
                    if received > size:
                        raise ValueError(f"{relative_url} exceeded its expected size.")
                    file.write(chunk)
        if not _verified(temporary, size, checksum):
            raise ValueError(f"SHA-256 or size mismatch for {relative_url}.")
        temporary.replace(destination)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main():
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    for relative_url, (size, checksum) in FILES.items():
        destination = MODEL_DIR / Path(relative_url).name
        if not _verified(destination, size, checksum):
            print(f"Fetching {destination.name} ({size:,} bytes)")
            _download(relative_url, destination, size, checksum)
        print(f"Verified {destination.name}")


if __name__ == "__main__":
    main()
