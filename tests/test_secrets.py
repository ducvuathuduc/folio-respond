"""No Groq key in the repository or the built site, and no server-side file in the site.

Reports file paths only, never the matched text."""
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
KEY = re.compile(rb'gsk_[A-Za-z0-9]{20,}')
TEST_ONLY = b'gsk_TESTONLY_not_a_real_key_000000000000'
SKIP_DIRS = ('.agents/', '.venv/', 'node_modules/', 'artifacts/')
BINARY = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.wav', '.mp3', '.mp4', '.onnx', '.bin', '.wasm', '.woff', '.woff2', '.xlsx', '.zip', '.pdf'}


def leaks(paths):
    hits = []
    for path in paths:
        try:
            data = path.read_bytes()
        except OSError:
            continue
        if any(not data.startswith(TEST_ONLY, m.start()) for m in KEY.finditer(data)):
            hits.append(str(path))
    return hits


def git_files():
    out = []
    for args in (['ls-files'], ['ls-files', '--others', '--exclude-standard']):
        listing = subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        out += [line for line in listing.splitlines() if line]
    return [ROOT / name for name in sorted(set(out))
            if not name.startswith(SKIP_DIRS) and Path(name).suffix.lower() not in BINARY and Path(name).name != '.dev.vars']


def test_dev_vars_is_ignored():
    assert subprocess.run(['git', 'check-ignore', '-q', '.dev.vars'], cwd=ROOT).returncode == 0


def test_scanner_finds_a_key_shaped_value(tmp_path):
    planted = tmp_path / 'planted.mjs'
    planted.write_bytes(b'const k = "' + b'gsk' + b'_' + b'A1' * 20 + b'"')
    allowed = tmp_path / 'allowed.mjs'
    allowed.write_bytes(b'const k = "' + TEST_ONLY + b'"')
    assert leaks([planted, allowed]) == [str(planted)]


def test_no_key_in_repository_files():
    files = git_files()
    assert files, 'git listed no files'
    assert leaks(files) == []


def test_no_key_or_server_file_in_built_site(tmp_path):
    import build_site
    if not build_site.DEP.exists():
        pytest.skip('Static builder dependencies missing')
    build_site.build(tmp_path)
    built = [p for p in tmp_path.rglob('*') if p.is_file()]
    names = {p.name for p in built}
    assert '.dev.vars' not in names
    server = {p.read_bytes() for p in (ROOT / 'gateway').glob('*.mjs')}
    assert [str(p) for p in built if p.suffix == '.mjs' and p.read_bytes() in server] == [], 'gateway modules must stay server-side'
    assert not (tmp_path / 'gateway').exists()
    text_files = [p for p in built if p.suffix.lower() not in BINARY]
    assert leaks(text_files) == []
    # The browser talks only to the same-origin gateway, never to Groq directly.
    assert [str(p) for p in text_files if b'api.groq.com' in p.read_bytes() or b'GROQ_API_KEY' in p.read_bytes()] == []
