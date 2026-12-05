import json
from unittest.mock import Mock

import pytest
import monitor as m


def test_missing_article_body_is_health_failure():
    with pytest.raises(ValueError,match='Article body unavailable'):
        m.extract(b'<html><nav>Vynce Overshown</nav><div>Loading...</div></html>',
                  'https://p.example/a',{'name':'Publisher'})


def test_retry_after_is_honored(tmp_path,monkeypatch,verified_source):
    c=m.db(tmp_path/'db')
    def fail(*args,**kwargs): raise m.RateLimited('3600')
    monkeypatch.setattr(m,'fetch',fail)
    m.collect(c,{'sources':[verified_source({'id':'s','name':'S','enabled':True,'method':'rss','url':'https://p.example/rss','allowed_domains':['p.example']})]})
    assert c.execute('SELECT retry_at FROM sources').fetchone()[0] >= m.time.time()+3590
    c.close()


def test_x_page_failure_does_not_advance_cursor(tmp_path,monkeypatch,verified_source):
    c=m.db(tmp_path/'db'); monkeypatch.setenv('X_API_TOKEN','fake')
    calls=0
    def fake(*args,**kwargs):
        nonlocal calls
        calls+=1
        if calls==2: raise RuntimeError('page two failed')
        return json.dumps({'data':[{'id':'100','text':'Vynce Overshown update.'}], 'meta':{'next_token':'page2'}}).encode(),'https://api.x.com'
    monkeypatch.setattr(m,'fetch',fake)
    assert m.collect(c,{'sources':[verified_source({'id':'x','name':'X','enabled':True,'method':'x','query':'test'})]}) == 1
    assert c.execute('SELECT cursor FROM sources').fetchone()[0] is None
    assert c.execute('SELECT COUNT(*) FROM items').fetchone()[0] == 1
    c.close()
