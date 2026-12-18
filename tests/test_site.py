from pathlib import Path
import json
import pytest

def test_static_bundle_contract(tmp_path):
    import importlib.util
    assert importlib.util.find_spec('build_site')
    import build_site
    if not build_site.DEP.exists():
        pytest.skip('Static builder dependencies missing')
    build_site.build(tmp_path)
    assert (tmp_path/'index.html').read_text(encoding='utf-8').count('ort.wasm.min.js')==1
    files=[p for p in tmp_path.rglob('*') if p.is_file()]
    assert all(p.stat().st_size<25*1024*1024 for p in files)
    assert not any(p.suffix in ('.py','.xlsx','.log','.toml') for p in files)
    for name, row in json.loads((tmp_path/'weights/index.json').read_text()).items():
        assert sum((tmp_path/'weights'/part).stat().st_size for part in row['parts'])==build_site.MODELS[name].stat().st_size
    # Skydive agent, voice streaming, design tokens and the buyer portal demo
    for name in build_site.OPTIONAL_WEB:
        assert (tmp_path/name).is_file(), name
    for name in build_site.BUYER:
        assert (tmp_path/'buyer'/name).is_file(), 'buyer/'+name
    assert not (tmp_path/'gateway').exists()


def test_ranker_cold_payload():
    import build_site
    if not build_site.DEP.exists():
        pytest.skip('Build the browser dependencies first')
    build_site.fetch_models.browser_ranker()
    model = build_site.MODELS['ranker']
    assert model.stat().st_size <= 24 * 1024**2
    assert model.name == 'model_quint8_avx2.onnx'
