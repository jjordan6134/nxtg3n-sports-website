import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import roster_pipeline as rp
import monitor as m


@pytest.fixture(autouse=True)
def authenticated_test_editor(monkeypatch):
    monkeypatch.setattr(rp, 'os_principal', lambda: 'editor')
    monkeypatch.setenv('NXTG3N_REVIEWERS', 'editor')


@pytest.fixture
def verified_source():
    def verified(source):
        return source | {'verification': {
            'checked_at': m.now(), 'access_policy': 'Offline fixture permission',
            'positive_sample': 'Offline matching sample', 'negative_sample': 'Offline nonmatching sample',
            'reviewed_by': 'editor',
        }}
    return verified
