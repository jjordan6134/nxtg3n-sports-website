import json

import pytest
import monitor as m


def item(c, url, summary=''):
    p = m.extract(b'<article>Vynce Overshown played basketball.</article>', url, {'name': 'Test'})
    with c:
        key = m.save(c, 'test', p)
    if summary:
        m.edit(c, key, summary, 'editor')
    return key


def test_publisher_requires_explicit_live_switch(tmp_path, monkeypatch):
    with m.db(tmp_path/'queue.db') as c:
        key = item(c, 'https://publisher.example/one', 'Original summary.')
        m.review(c, key, 'editor', True)
        monkeypatch.setenv('NXTG3N_ATHLETE_ID', 'athlete-id')
        monkeypatch.delenv('NXTG3N_PUBLISH_ENABLED', raising=False)
        with pytest.raises(ValueError, match='Live publishing disabled'):
            m.publish(c, key, True)
        monkeypatch.setenv('NXTG3N_PUBLISH_ENABLED', 'true')
        stop = tmp_path/'STOP'
        stop.touch()
        monkeypatch.setenv('NXTG3N_KILL_FILE', str(stop))
        with pytest.raises(ValueError, match='kill file'):
            m.publish(c, key, True)
        assert m.get_item(c, key)['status'] == 'APPROVED'


def test_batch_only_sends_current_approved_ready_records(tmp_path, monkeypatch):
    with m.db(tmp_path/'queue.db') as c:
        unapproved = item(c, 'https://publisher.example/one')
        rejected = item(c, 'https://publisher.example/two')
        m.review(c, rejected, 'editor', False)
        edited = item(c, 'https://publisher.example/three', 'Original summary.')
        m.review(c, edited, 'editor', True)
        m.edit(c, edited, 'Changed after review.', 'editor')
        approved = item(c, 'https://publisher.example/four', 'Reviewed summary.')
        m.review(c, approved, 'editor', True)
        called = []
        monkeypatch.setattr(m, 'publish', lambda conn, key, live: called.append(key) or {'dry_run': True})
        assert m.publish_approved(c) == 0
        assert called == [approved]
        assert m.get_item(c, unapproved)['status'] == 'NEEDS_REVIEW'


def test_cycle_disabled_and_kill_file_prevent_all_network(tmp_path, monkeypatch):
    with m.db(tmp_path/'queue.db') as c:
        monkeypatch.setattr(m, 'collect', lambda *args: pytest.fail('Collection forbidden'))
        monkeypatch.setattr(m, 'publish_approved', lambda *args: pytest.fail('Publishing forbidden'))
        monkeypatch.delenv('NXTG3N_RUN_ENABLED', raising=False)
        assert m.cycle(c, {'sources': []}, True) == 0
        monkeypatch.setenv('NXTG3N_RUN_ENABLED', 'true')
        stop = tmp_path/'STOP'; stop.touch()
        monkeypatch.setenv('NXTG3N_KILL_FILE', str(stop))
        assert m.cycle(c, {'sources': []}, True) == 0


def test_degraded_collection_does_not_skip_approved_jobs(tmp_path, monkeypatch):
    with m.db(tmp_path/'queue.db') as c:
        monkeypatch.setenv('NXTG3N_RUN_ENABLED', 'true')
        monkeypatch.setenv('NXTG3N_KILL_FILE', str(tmp_path/'absent'))
        monkeypatch.setattr(m, 'collect', lambda *args: 1)
        called = []
        monkeypatch.setattr(m, 'publish_approved', lambda *args: called.append(True) or 0)
        assert m.cycle(c, {'sources': []}) == 1
        assert called == [True]


def test_checked_in_sources_are_all_disabled():
    config = json.loads((m.Path(m.__file__).parent/'sources.json').read_text())
    assert all(not source['enabled'] for source in config['sources'])
