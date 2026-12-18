import hashlib
from pathlib import Path
def test_ranker_assets():
    import importlib.util
    assert importlib.util.find_spec('fetch_models') is not None
    import fetch_models as models
    for name,(length,sha) in models.RANKER.items():
        p=Path('.models')/Path(name).name
        assert p.stat().st_size==length
        assert hashlib.sha256(p.read_bytes()).hexdigest()==sha
