import json
from pathlib import Path
import sys
from unittest.mock import Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import monitor as m


@pytest.fixture
def conn(tmp_path):
    c = m.db(tmp_path/'test.db')
    yield c
    c.close()


def payload(url='https://publisher.example/story'):
    return m.extract(b'<article><h1>Vynce Overshown update</h1><p>Vynce Overshown played basketball.</p></article>',
                     url, {'name':'Test publisher'})


def add(c):
    with c:
        return m.save(c, 'test', payload())


def approved(c):
    key = add(c)
    m.edit(c, key, 'An original editorial summary for testing.', 'editor')
    m.review(c, key, 'editor', True)
    return key


def test_sidebar_is_not_a_match():
    assert m.extract(b'<nav>Vynce Overshown</nav><article><h1>Other game</h1><p>Different players.</p></article>',
                     'https://publisher.example/story', {'name':'Test'}) is None


def test_jsonld_body_and_date():
    p = m.extract(b'<script type="application/ld+json">{"@type":"NewsArticle","headline":"Update","articleBody":"Vynce Overshown news.","datePublished":"2026-10-26T10:00:00-04:00"}</script>',
                  'https://publisher.example/story', {'name':'Test'})
    assert p['title'] == 'Update'
    assert p['source_published_at'] == '2026-10-26T14:00:00+00:00'


def test_dates_and_identity():
    assert m.date_utc('2026-10-26') is None
    assert m.match('King basketball: Overshown') == 'ambiguous'
    assert m.match('Overshown plumbing') is None
    assert m.match('VYNCE  OVERSHOWN') == 'exact'


def test_duplicate_tracking_urls(conn):
    with conn:
        first = m.save(conn, 'test', payload('https://publisher.example/story?utm_source=x'))
        second = m.save(conn, 'test', payload('https://publisher.example/story#fragment'))
    assert first == second
    assert conn.execute('SELECT COUNT(*) FROM items').fetchone()[0] == 1


def test_syndication_flag(conn):
    key = add(conn)
    with conn:
        other = m.save(conn, 'test2', payload('https://another.example/story'))
    assert json.loads(m.get_item(conn, other)['payload'])['possible_duplicates'] == [key]


def test_unapproved_publish_blocked(conn):
    with pytest.raises(ValueError, match='not approved'):
        m.publish_payload(m.get_item(conn, add(conn)), 'vynce-id')


def test_approval_requires_original_summary(conn):
    with pytest.raises(ValueError, match='summary'):
        m.review(conn, add(conn), 'editor', True)


def test_edit_invalidates_approval(conn):
    key = approved(conn)
    m.edit(conn, key, 'Changed editorial summary.', 'editor')
    row = m.get_item(conn, key)
    assert row['status'] == 'NEEDS_REVIEW' and row['approved_revision'] is None


def test_rejected_cannot_publish(conn):
    key = add(conn)
    m.review(conn, key, 'editor', False)
    with pytest.raises(ValueError):
        m.publish_payload(m.get_item(conn, key), 'athlete-id')


def test_tampered_approved_payload(conn):
    key = approved(conn)
    p = json.loads(m.get_item(conn,key)['payload']); p['summary'] = 'tampered'
    conn.execute('UPDATE items SET payload=? WHERE id=?', (json.dumps(p),key)); conn.commit()
    with pytest.raises(ValueError, match='approved hash'):
        m.publish_payload(m.get_item(conn,key), 'athlete-id')


def test_demo_can_never_publish(conn):
    p = payload(); p['demo'] = True
    with conn:
        key = m.save(conn, 'demo', p)
    m.edit(conn,key,'Original demo summary.','editor'); m.review(conn,key,'editor',True)
    with pytest.raises(ValueError, match='demonstration'):
        m.publish_payload(m.get_item(conn,key),'athlete-id')


def test_dry_run_sends_nothing(conn, monkeypatch):
    key = approved(conn)
    monkeypatch.setenv('NXTG3N_ATHLETE_ID','real-vynce-id')
    monkeypatch.setattr(m.requests, 'Session', lambda: pytest.fail('Network forbidden in dry run'))
    result = m.publish(conn,key)
    assert result['dry_run'] and result['payload']['athlete_ids'] == ['real-vynce-id']
    assert m.get_item(conn,key)['status'] == 'APPROVED'


def test_feed_parsing_and_bad_feed():
    assert m.feed_links(b'<rss><channel><item><link>https://p.example/a</link></item></channel></rss>') == ['https://p.example/a']
    assert m.feed_links(b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><link href="https://p.example/b"/></entry></feed>') == ['https://p.example/b']
    with pytest.raises(ValueError):
        m.feed_links(b'<html>not a feed</html>')


def test_private_destination_blocked(monkeypatch):
    monkeypatch.setattr(m.socket,'getaddrinfo',lambda *a,**kw:[(2,1,6,'',('127.0.0.1',443))])
    with pytest.raises(ValueError, match='Non-public'):
        m.validate_url('https://p.example/a',['p.example'])


def test_domain_credential_and_port_validation():
    with pytest.raises(ValueError): m.validate_url('https://evil.example/a',['good.example'])
    with pytest.raises(ValueError): m.canonical('https://user:password@p.example/a')
    with pytest.raises(ValueError): m.canonical('https://p.example:8443/a')


def test_html_export_escapes_untrusted_text(conn,tmp_path):
    p = payload(); p['title'] = '<script>alert(1)</script>'
    with conn: m.save(conn,'test',p)
    m.export_review(conn,tmp_path/'review.html')
    result = (tmp_path/'review.html').read_text()
    assert '<script>' not in result and '&lt;script&gt;' in result


def test_source_failure_does_not_stop_others(conn,monkeypatch,verified_source):
    def fake(url,*a,**kw):
        if 'bad' in url: raise RuntimeError('failure')
        if '/rss' in url: return b'<rss><channel><item><link>https://p.example/story</link></item></channel></rss>',url
        return b'<article>Vynce Overshown news.</article>',url
    monkeypatch.setattr(m,'fetch',fake)
    config = {'sources':[verified_source({'id':i,'name':i,'method':'rss','enabled':True,'url':f'https://{i}.example/rss','allowed_domains':[f'{i}.example', 'p.example']}) for i in ['bad','good']]}
    assert m.collect(conn,config) == 1
    assert conn.execute('SELECT COUNT(*) FROM items').fetchone()[0] == 1


def test_cms_success_uses_signature_and_idempotency(conn,monkeypatch):
    monkeypatch.setenv('NXTG3N_PUBLISH_ENABLED', 'true')
    key = approved(conn)
    for k,v in {'NXTG3N_ATHLETE_ID':'vynce-id','NXTG3N_CMS_URL':'https://cms.example/api','NXTG3N_CMS_TOKEN':'secret','NXTG3N_APPROVAL_SECRET':'signing-secret'}.items():
        monkeypatch.setenv(k,v)
    monkeypatch.setattr(m,'validate_url',lambda url,allowed:url)
    response = Mock(status_code=201)
    response.json.return_value = {'id':'news-1','url':'https://site.example/news/story','status':'published'}
    session = Mock(); session.__enter__=Mock(return_value=session); session.__exit__=Mock(return_value=False)
    session.post.return_value = response
    monkeypatch.setattr(m.requests,'Session',lambda:session)
    assert m.publish(conn,key,True)['id'] == 'news-1'
    headers = session.post.call_args.kwargs['headers']
    assert headers['Idempotency-Key'] == key and headers['X-NXTG3N-Signature']
    assert m.get_item(conn,key)['status'] == 'PUBLISHED'
    assert m.publish(conn,key,True)['already_published']
    assert session.post.call_count == 1


def test_cms_timeout_retains_approval_and_backoff(conn,monkeypatch):
    monkeypatch.setenv('NXTG3N_PUBLISH_ENABLED', 'true')
    key = approved(conn)
    for k,v in {'NXTG3N_ATHLETE_ID':'v','NXTG3N_CMS_URL':'https://cms.example/api','NXTG3N_CMS_TOKEN':'t','NXTG3N_APPROVAL_SECRET':'s'}.items(): monkeypatch.setenv(k,v)
    monkeypatch.setattr(m,'validate_url',lambda url,allowed:url)
    session=Mock(); session.__enter__=Mock(return_value=session); session.__exit__=Mock(return_value=False)
    session.post.side_effect=m.requests.Timeout('timed out')
    monkeypatch.setattr(m.requests,'Session',lambda:session)
    with pytest.raises(m.requests.Timeout): m.publish(conn,key,True)
    row=m.get_item(conn,key)
    assert row['status']=='APPROVED' and row['attempts']==1 and row['next_attempt']>m.time.time()
