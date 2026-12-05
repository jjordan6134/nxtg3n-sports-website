import json
from copy import deepcopy
from unittest.mock import Mock

import pytest
import monitor as m
import roster_pipeline as rp


@pytest.fixture
def queue(tmp_path):
    c = m.db(tmp_path/'queue.db')
    rp.review_roster(c, 'editor', m.now())
    yield c
    c.close()


def players():
    return rp.roster()['athletes']


def player(slug):
    return next(entry for entry in players() if entry['slug'] == slug)


def candidate(c, text, url='https://publisher.example/multi'):
    payload = m.extract(f'<html lang="lt"><article><h1>Roster report</h1>{text}</article></html>'.encode(),
                        url, {'name': 'Test publisher'}, players())
    with c:
        return m.save(c, 'eurobasket', payload)


def approve(c, key, ids):
    m.map_athletes(c, key, ids, 'editor')
    m.edit(c, key, 'An original human-reviewed editorial summary.', 'editor')
    m.review(c, key, 'editor', True)


def test_multi_athlete_matching_and_explicit_mapping_approval(queue):
    key = candidate(queue, 'Vynce Overshown at King University and Darrion Brooks of ACM Trojans played basketball.')
    row = m.get_item(queue, key)
    assert len(json.loads(row['payload'])['candidate_matches']) == 2
    m.edit(queue, key, 'Human summary.', 'editor')
    with pytest.raises(ValueError, match='Explicit review'):
        m.review(queue, key, 'editor', True)
    ids = [player(slug)['athlete_id'] for slug in ['vynce-overshown', 'darrion-brooks']]
    approve(queue, key, ids)
    result = m.publish_payload(m.get_item(queue, key), None)
    assert set(result['athlete_ids']) == set(ids)
    assert result['language'] == 'lt'
    assert result['agency_id'] == 'nxtg3n' and result['schema_version'] == 2
    assert result['source_domain'] == 'publisher.example'
    reviewed = {key: value for key, value in result.items()
                if key not in {'approved_revision', 'approval_id', 'approved_at', 'reviewer'}}
    assert result['approved_revision'] == rp.sha(rp.canonical_json(reviewed))
    assert queue.execute('SELECT COUNT(*) FROM candidate_athletes WHERE decision="approved"').fetchone()[0] == 2
    assert queue.execute('SELECT COUNT(*) FROM approval_revisions').fetchone()[0] == 1


def test_similar_names_do_not_match():
    assert rp.match_roster('Darrin Brooks and Marcus Barr joined Caleb Colemans.', players()) == []
    assert rp.match_roster('Marquis Carver-Smithson', players()) == []


@pytest.mark.parametrize('name', ["De'Marcus Barr", 'De\u2019Marcus Barr', 'DeMarcus Barr', 'De Marcus Barr'])
def test_spelling_variants_and_semo_prep_disambiguation(name):
    good = rp.match_roster(f'{name} plays for SEMO Prep Huskies.', players())
    assert len(good) == 1 and good[0]['confidence'] == 'exact'
    wrong = rp.match_roster(f'{name} plays for Southeast Missouri State Redhawks.', players())
    assert len(wrong) == 1 and wrong[0]['confidence'] == 'ambiguous'
    missing = rp.match_roster(f'{name} scored.', players())
    assert missing[0]['confidence'] == 'ambiguous'
    assert rp.match_roster(f'{name} at Connecticut Huskies.', players())[0]['confidence'] == 'ambiguous'


def test_redhawks_mapping_cannot_be_approved(queue):
    key = candidate(queue, "De'Marcus Barr scored for the Redhawks.")
    with pytest.raises(ValueError, match='SEMO Prep'):
        m.map_athletes(queue, key, [player('demarcus-barr')['athlete_id']], 'editor')


def test_lithuanian_team_alias_and_player_variants():
    for text in ['Langston J. Wilson BC Gargždai', 'Langston Wilson BC Gargzdai',
                 'Langston Jake Wilson Gargždų']:
        matches = rp.match_roster(text, players())
        assert len(matches) == 1 and matches[0]['athlete_id'] == player('langston-wilson')['athlete_id']
    assert rp.name_key('Gargždai') == rp.name_key('Gargzdai')


def test_transfers_keep_athlete_identity_and_preserve_history(queue):
    config = deepcopy(player('langston-wilson'))
    config['affiliations'] = [
        {'name': 'Milwaukee', 'from': '2023-01-01', 'until': '2024-12-31'},
        {'name': 'BC Gargždai', 'from': '2026-01-01', 'until': None},
    ]
    old = rp.match_roster('Langston Wilson Milwaukee basketball', [config], '2024-06-01T00:00:00Z')[0]
    new = rp.match_roster('Langston Wilson BC Gargždai', [config], '2026-06-01T00:00:00Z')[0]
    conflict = rp.match_roster('Langston Wilson Milwaukee', [config], '2026-06-01T00:00:00Z')[0]
    assert old['athlete_id'] == new['athlete_id'] and old['confidence'] == new['confidence'] == 'exact'
    assert conflict['confidence'] == 'ambiguous'
    assert queue.execute('SELECT COUNT(*) FROM affiliation_history WHERE athlete_id=?', (config['athlete_id'],)).fetchone()[0] >= 3


def test_caleb_requires_verified_external_identity_anchor(queue):
    key = candidate(queue, 'Caleb Coleman Prairie View basketball.')
    with pytest.raises(ValueError, match='identity anchor'):
        m.map_athletes(queue, key, [player('caleb-coleman')['athlete_id']], 'editor')
    configured = deepcopy(player('caleb-coleman'))
    configured['verified_external_ids'] = [{'provider': 'test-only', 'url': 'https://identity.example/verified'}]
    assert rp.match_roster('Caleb Coleman https://identity.example/verified', [configured])[0]['confidence'] == 'exact'


def test_mapping_or_content_edit_invalidates_review_and_tampering_blocks(queue):
    key = candidate(queue, 'Vynce Overshown and Darrion Brooks basketball.')
    ids = [entry['athlete_id'] for entry in players() if entry['slug'] in ['vynce-overshown', 'darrion-brooks']]
    approve(queue, key, ids)
    m.map_athletes(queue, key, ids[:1], 'editor')
    assert m.get_item(queue, key)['approved_revision'] is None
    with pytest.raises(ValueError, match='not approved'):
        m.publish_payload(m.get_item(queue, key), None)
    m.review(queue, key, 'editor', True)
    payload = json.loads(m.get_item(queue, key)['payload'])
    payload['approved_matches'][0]['evidence'] = 'Tampered mapping evidence'
    queue.execute('UPDATE items SET payload=? WHERE id=?', (json.dumps(payload), key)); queue.commit()
    with pytest.raises(ValueError, match='approved hash'):
        m.publish_payload(m.get_item(queue, key), None)


def test_roster_changes_require_review_again(queue, monkeypatch):
    key = candidate(queue, 'Vynce Overshown basketball.')
    approve(queue, key, [player('vynce-overshown')['athlete_id']])
    changed = deepcopy(rp.roster())
    changed['athletes'][0]['team_keywords'].append('Transfer team')
    monkeypatch.setattr(rp, 'roster', lambda: changed)
    with pytest.raises(ValueError, match='changed or not reviewed'):
        m.publish(queue, key)
    rp.review_roster(queue, 'editor', m.now())
    assert m.get_item(queue, key)['status'] == 'NEEDS_REVIEW'
    assert m.get_item(queue, key)['approved_revision'] is None


def test_invalid_mapping_transaction_preserves_reviewed_revision(queue):
    key = candidate(queue, 'Vynce Overshown basketball.')
    approve(queue, key, [player('vynce-overshown')['athlete_id']])
    before = dict(m.get_item(queue, key))
    with pytest.raises(ValueError, match='unique candidate'):
        m.map_athletes(queue, key, ['nonexistent-athlete'], 'editor')
    assert dict(m.get_item(queue, key)) == before


def test_old_queue_migration_preserves_ids_and_published_content_but_requires_reapproval(tmp_path):
    path = tmp_path/'old.db'
    c = m.db(path)
    payload = m.extract(b'<article>Vynce Overshown basketball.</article>', 'https://p.example/old', {'name': 'Old'})
    with c:
        key = m.save(c, 'old', payload)
        c.execute('UPDATE items SET status="APPROVED",approved_revision=revision,reviewer="old-label" WHERE id=?', (key,))
        c.execute('DELETE FROM queue_migrations')
    c.close()
    c = m.db(path)
    row = m.get_item(c, key)
    assert row['id'] == key and row['status'] == 'NEEDS_REVIEW' and row['approved_revision'] is None
    c.close()


def test_os_authentication_cannot_be_spoofed_by_reviewer_label(queue, monkeypatch):
    key = candidate(queue, 'Vynce Overshown basketball.')
    with pytest.raises(ValueError, match='authenticated OS'):
        m.edit(queue, key, 'Summary', 'someone-else')
    monkeypatch.setenv('NXTG3N_REVIEWERS', 'different-principal')
    with pytest.raises(ValueError, match='authenticated OS'):
        rp.review_roster(queue, 'editor', m.now())


def test_shared_source_and_duplicate_articles_are_fetched_once(queue, monkeypatch, verified_source):
    calls = []
    def fake(url, *args, **kwargs):
        calls.append(url)
        if url.endswith('/feed'):
            return b'<rss><channel><item><link>https://p.example/story</link></item><item><link>https://p.example/story</link></item></channel></rss>', url
        return b'<article>Darrion Brooks and Marquis Carver-Smith played basketball.</article>', url
    monkeypatch.setattr(m, 'fetch', fake)
    source = verified_source({'id': 'shared', 'name': 'Shared', 'method': 'rss',
                              'enabled': True, 'url': 'https://p.example/feed', 'allowed_domains': ['p.example']})
    assert m.collect(queue, {'sources': [source]}) == 0
    assert calls == ['https://p.example/feed', 'https://p.example/story']
    assert queue.execute('SELECT COUNT(*) FROM items').fetchone()[0] == 1
    assert queue.execute('SELECT COUNT(*) FROM candidate_athletes').fetchone()[0] == 2


def test_unverified_enabled_source_is_a_failure_without_network(queue, monkeypatch):
    monkeypatch.setattr(m, 'fetch', lambda *args: pytest.fail('Unverified route must not be fetched'))
    assert m.collect(queue, {'sources': [{'id': 'unverified', 'name': 'Unverified', 'method': 'rss', 'enabled': True}]}) == 1


def test_same_article_across_listings_and_failed_fetches_are_not_repeated(queue, monkeypatch, verified_source):
    calls = []
    def fake(url, *args, **kwargs):
        calls.append(url)
        if url.endswith('/feed'):
            return b'<rss><channel><item><link>https://p.example/story</link></item></channel></rss>', url
        raise m.requests.Timeout()
    monkeypatch.setattr(m, 'fetch', fake)
    sources = [verified_source({'id': key, 'name': key, 'method': 'rss', 'enabled': True,
                               'url': 'https://p.example/feed', 'allowed_domains': ['p.example']})
               for key in ['one', 'two']]
    assert m.collect(queue, {'sources': sources}) == 2
    assert calls == ['https://p.example/feed', 'https://p.example/story']


def test_duplicate_syndication_stays_pending_until_editor_rejects_copy(queue):
    first = candidate(queue, 'Vynce Overshown basketball.', 'https://one.example/story')
    second = candidate(queue, 'Vynce Overshown basketball.', 'https://two.example/story')
    m.map_athletes(queue, second, [player('vynce-overshown')['athlete_id']], 'editor')
    m.edit(queue, second, 'Original summary', 'editor')
    with pytest.raises(ValueError, match='syndicated'):
        m.review(queue, second, 'editor', True)
    m.resolve_syndication(queue, second, first, 'editor')
    assert m.get_item(queue, second)['status'] == 'REJECTED'
    assert m.get_item(queue, first)['status'] == 'NEEDS_REVIEW'


def test_approved_multi_athlete_cms_timeout_retries_same_key(queue, monkeypatch):
    key = candidate(queue, 'Vynce Overshown and Darrion Brooks basketball.')
    approve(queue, key, [player(slug)['athlete_id'] for slug in ['vynce-overshown', 'darrion-brooks']])
    for name, value in {'NXTG3N_PUBLISH_ENABLED': 'true', 'NXTG3N_CMS_URL': 'https://cms.example/api',
                        'NXTG3N_CMS_TOKEN': 'test-token', 'NXTG3N_APPROVAL_SECRET': 'test-signing'}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(m, 'validate_url', lambda *args: None)
    response = Mock(status_code=200)
    response.json.return_value = {'id': 'same-master', 'url': 'https://site.example/news/same-master', 'status': 'published'}
    session = Mock()
    session.__enter__ = Mock(return_value=session); session.__exit__ = Mock(return_value=False)
    session.post.side_effect = [m.requests.Timeout(), response]
    monkeypatch.setattr(m.requests, 'Session', lambda: session)
    with pytest.raises(m.requests.Timeout):
        m.publish(queue, key, True)
    queue.execute('UPDATE items SET next_attempt=0 WHERE id=?', (key,)); queue.commit()
    assert m.publish(queue, key, True)['id'] == 'same-master'
    requests = session.post.call_args_list
    assert requests[0].kwargs['data'] == requests[1].kwargs['data']
    assert requests[0].kwargs['headers']['Idempotency-Key'] == requests[1].kwargs['headers']['Idempotency-Key'] == key


def test_architecture_six_field_alert_is_pending_not_published(queue):
    key = m.ingest_alert(queue, 'acm-athletics', {
        'playerName': 'Darrion Brooks', 'title': 'ACM Trojans update', 'sourceName': 'ACM',
        'url': 'https://acmtrojans.com/test-only', 'summary': 'Unreviewed incoming summary.',
        'publishedAt': '2026-10-27T00:00:00Z',
    })
    row = m.get_item(queue, key)
    assert row['status'] == 'NEEDS_REVIEW' and row['approved_revision'] is None
    assert not json.loads(row['payload'])['approved_matches']
    with pytest.raises(ValueError):
        m.publish_payload(row, None)
