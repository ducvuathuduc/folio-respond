from pathlib import Path
from fastapi.testclient import TestClient
import pytest
import server

def test_no_private_provider_on_default_server():
    with TestClient(server.app) as c:
        assert c.get('/cartesia/adapter.mjs').status_code==404
        r=c.get('/voice-provider.mjs')
        assert r.status_code==200 and 'configure = null' in r.text
        assert 'cartesia.ai' not in r.headers.get('content-security-policy','')
        assert "worker-src 'self'" in r.headers['content-security-policy']
        assert "'wasm-unsafe-eval'" in r.headers['content-security-policy']

def test_voice_worker_paths():
    if not Path('artifacts/asr/index.mjs').is_file() or not Path('artifacts/tts/index.mjs').is_file():
        pytest.skip('Build optional local voice files first')
    with TestClient(server.app) as c:
        for name in ('tts/index.mjs','asr/index.mjs','tts/worker.mjs','asr/worker.mjs','voice.mjs'):
            r=c.get('/'+name)
            assert r.status_code==200 and 'javascript' in r.headers['content-type'],name
        assert c.get('/asr/example.wav').content[:4]==b'RIFF'

def test_private_provider_is_explicit(monkeypatch):
    assert hasattr(server,'PRIVATE_VOICE')
    if not Path('integrations/cartesia/dist/adapter.mjs').exists():
        pytest.skip('Build private local adapter first')
    monkeypatch.setattr(server,'PRIVATE_VOICE',True)
    with TestClient(server.app) as c:
        r=c.get('/voice-provider.mjs')
        assert 'createRemoteProvider' in r.text
        assert 'https://api.cartesia.ai' in r.headers['content-security-policy']
        assert c.get('/cartesia/adapter.mjs').status_code==200
        assert c.get('/cartesia/mint.mjs').status_code==404
        assert c.get('/cartesia/adapter.mjs',headers={'Origin':'https://example.com'}).status_code==403
