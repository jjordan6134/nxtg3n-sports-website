"""Review-gated, single-host media monitor. See README before enabling sources."""
from __future__ import annotations

import argparse
import hashlib
import hmac
import html
import ipaddress
import json
import os
import re
import socket
import sqlite3
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import requests
from bs4 import BeautifulSoup
import roster_pipeline as rp

NAME = re.compile(r"\bvynce\s+overshown\b", re.I)
SURNAME = re.compile(r"\bovershown\b", re.I)
CONTEXT = re.compile(r"\b(king|tornado|basketball)\b", re.I)
MAX_BYTES = 3_000_000
UA = "NXTG3N-MediaMonitor/0.1 (editorial research; contact website operator)"


class RateLimited(RuntimeError):
    def __init__(self, retry_after):
        try:
            seconds = float(retry_after)
        except (ValueError, TypeError):
            stamp = date_utc(retry_after)
            seconds = datetime.fromisoformat(stamp).timestamp() - time.time() if stamp else 900
        self.seconds = max(60, seconds)
        super().__init__('Rate limited; deferred until Retry-After has elapsed')


def now():
    return datetime.now(timezone.utc).isoformat()


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def canonical(url):
    p = urlsplit(url)
    if p.scheme != 'https' or not p.hostname or p.username or p.password:
        raise ValueError('Only public HTTPS URLs without credentials are allowed')
    if p.port not in (None, 443):
        raise ValueError('Only HTTPS port 443 is allowed')
    query = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True)
             if not k.lower().startswith('utm_') and k.lower() not in {'fbclid', 'gclid'}]
    return urlunsplit(('https', p.hostname.lower(), p.path or '/', urlencode(sorted(query)), ''))


def validate_url(url, allowed):
    clean = canonical(url)
    host = urlsplit(clean).hostname
    if host not in allowed:
        raise ValueError('Host is outside the configured exact-domain allowlist')
    answers = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    if not answers or any(not ipaddress.ip_address(a[4][0]).is_global for a in answers):
        raise ValueError('Non-public destination blocked')
    return clean


def fetch(url, allowed, *, params=None, headers=None):
    """GET only. Redirects revalidated; secrets never forwarded across redirects.

    Enforce a network egress allowlist as well in production to prevent DNS rebinding.
    Retry transient source failures on the next scheduled run, not a blocking sleep.
    """
    with requests.Session() as session:
        session.trust_env = False
        for _ in range(6):
            url = validate_url(url, allowed)
            with session.get(url, params=params, headers={'User-Agent': UA, **(headers or {})},
                             timeout=(5, 25), allow_redirects=False, stream=True) as response:
                if response.status_code in (301, 302, 303, 307, 308):
                    target = urljoin(url, response.headers['Location'])
                    if headers and urlsplit(target).hostname != urlsplit(url).hostname:
                        raise ValueError('Authenticated cross-host redirect blocked')
                    url, params = target, None
                    continue
                if response.status_code == 429:
                    raise RateLimited(response.headers.get('Retry-After'))
                response.raise_for_status()
                parts, size = [], 0
                for part in response.iter_content(65536):
                    size += len(part)
                    if size > MAX_BYTES:
                        raise ValueError('Response size limit exceeded')
                    parts.append(part)
                return b''.join(parts), response.url
    raise ValueError('Too many redirects')


def date_utc(value):
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace('Z', '+00:00'))
    except ValueError:
        try:
            dt = parsedate_to_datetime(value)
        except (ValueError, TypeError):
            return None
    # A timezone-free date is unknown rather than silently guessed.
    return dt.astimezone(timezone.utc).isoformat() if dt.tzinfo else None


def match(text):
    if NAME.search(text):
        return 'exact'
    if SURNAME.search(text) and CONTEXT.search(text):
        return 'ambiguous'
    return None


def extract(raw, url, source, players=None):
    soup = BeautifulSoup(raw, 'html.parser')
    meta = soup.select_one('meta[property="article:published_time"]')
    published = date_utc(meta.get('content')) if meta else None
    # JSON-LD Article metadata can supply missing headline/date/body.
    article_data = {}
    def walk(obj):
        nonlocal article_data
        if isinstance(obj, list):
            for child in obj:
                walk(child)
        elif isinstance(obj, dict):
            types = obj.get('@type', [])
            types = [types] if isinstance(types, str) else types
            if any(t in {'Article', 'NewsArticle', 'SportsArticle', 'BlogPosting'} for t in types):
                article_data = obj
            if '@graph' in obj:
                walk(obj['@graph'])
    for node in soup.select('script[type="application/ld+json"]'):
        try:
            walk(json.loads(node.get_text()))
        except (ValueError, TypeError):
            pass
    for node in soup.select('nav, aside, footer, header, script, style, .related, .recommended'):
        node.decompose()
    body = soup.select_one(source.get('body_selector') or 'article')
    text = body.get_text(' ', strip=True) if body else article_data.get('articleBody', '')
    if not text.strip():
        raise ValueError('Article body unavailable; check selector, rendering or access restrictions')
    heading = body.select_one('h1') if body else None
    title = (heading.get_text(' ', strip=True) if heading else article_data.get('headline'))
    if not title:
        title = soup.title.get_text(' ', strip=True) if soup.title else 'Untitled update'
    # Do not match site-wide title/navigation if article-specific content is absent.
    published = published or date_utc(article_data.get('datePublished'))
    matches = rp.match_roster(text, players, published) if players is not None else []
    confidence = ('exact' if all(m['confidence'] == 'exact' for m in matches) else 'ambiguous') if matches else match(text) if players is None else None
    if not confidence:
        return None
    sentences = re.split(r'(?<=[.!?])\s+', text)
    evidence = next((s for s in sentences if SURNAME.search(s)), text[:400])
    payload = {'title': title, 'source_name': source['name'], 'source_url': canonical(url),
            'source_published_at': published or date_utc(article_data.get('datePublished')),
            'summary': '', 'snippet': evidence[:450], 'match_evidence': evidence[:450],
            'confidence': confidence, 'content_type': 'article',
            'fingerprint': digest(re.sub(r'\W+', ' ', text.lower()).strip())}
    if players is not None:
        language = soup.html.get('lang', 'und') if soup.html else 'und'
        payload.update({'candidate_matches': matches, 'approved_matches': [],
                        'source_domain': urlsplit(canonical(url)).hostname,
                        'language': language if re.fullmatch(r'[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*|und', language) else 'und'})
        payload['match_evidence'] = ' | '.join(m['evidence'] for m in matches)[:1000]
    return payload


def db(path):
    c = sqlite3.connect(path, timeout=30)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    c.execute('PRAGMA journal_mode=WAL')
    c.executescript('''
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
      payload TEXT NOT NULL, revision TEXT NOT NULL, status TEXT NOT NULL,
      reviewer TEXT, approved_at TEXT, approved_revision TEXT,
      cms_id TEXT, public_url TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt REAL NOT NULL DEFAULT 0, error TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY, cursor TEXT, last_success TEXT, last_error TEXT,
      retry_at REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, item_id TEXT, action TEXT, actor TEXT, at TEXT, detail TEXT
    );
    ''')
    rp.schema(c)
    return c


def audit(c, item, action, actor='collector', detail=''):
    c.execute('INSERT INTO audit(item_id,action,actor,at,detail) VALUES(?,?,?,?,?)',
              (item, action, actor, now(), detail))


def save(c, source_id, payload):
    payload = dict(payload)
    for field in ('title', 'source_name', 'summary'):
        if isinstance(payload.get(field), str):
            payload[field] = payload[field].strip()
    url = canonical(payload['source_url'])
    payload['source_url'] = url
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    rev = digest(encoded)
    old = c.execute('SELECT * FROM items WHERE url=?', (url,)).fetchone()
    if old:
        if old['revision'] == rev:
            return old['id']
        # Never overwrite a pending editor draft or a published item on re-ingestion.
        audit(c, old['id'], 'source_changed', detail=rev)
        return old['id']
    related = [r['id'] for r in c.execute('SELECT id,payload FROM items')
               if payload.get('fingerprint') and json.loads(r['payload']).get('fingerprint') == payload['fingerprint']]
    payload['possible_duplicates'] = related
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    item_id = digest(url)
    c.execute('INSERT INTO items(id,source_id,url,payload,revision,status,created_at) VALUES(?,?,?,?,?,?,?)',
              (item_id, source_id, url, encoded, digest(encoded), 'NEEDS_REVIEW', now()))
    for candidate in payload.get('candidate_matches', []):
        c.execute('INSERT INTO candidate_athletes VALUES(?,?,?,?,?,?)',
                  (item_id, candidate['athlete_id'], candidate['player_name'], candidate['evidence'],
                   candidate['confidence'], 'pending'))
    audit(c, item_id, 'discovered')
    return item_id


def feed_links(raw):
    # ElementTree does not resolve external entities; reject DTDs explicitly.
    if b'<!DOCTYPE' in raw.upper():
        raise ValueError('Feed DTD blocked')
    root = ET.fromstring(raw)
    if root.tag.split('}')[-1] not in {'rss', 'feed', 'RDF'}:
        raise ValueError('Response is not RSS/Atom')
    links = []
    for node in root.iter():
        if node.tag.split('}')[-1] not in {'item', 'entry'}:
            continue
        for link in node:
            if link.tag.split('}')[-1] == 'link':
                if link.get('rel', 'alternate') == 'alternate':
                    value = link.get('href') or link.text
                    if value:
                        links.append(value.strip())
                        break
    return links


def collect(c, config):
    """One serial pass. Source failures isolated; nonzero exit reports degradation."""
    failed = 0
    players = [player for player in rp.roster()['athletes'] if player['active']]
    source_ids = [source['id'] for source in config['sources']]
    if len(set(source_ids)) != len(source_ids):
        raise ValueError('Duplicate source IDs; shared sources must have one registry entry')
    cache = {}
    def once(url, allowed):
        key = canonical(url)
        if urlsplit(key).hostname not in allowed:
            raise ValueError('Host is outside the configured exact-domain allowlist')
        if key not in cache:
            try:
                cache[key] = fetch(url, allowed)
            except (ValueError, RuntimeError, requests.RequestException) as exc:
                cache[key] = exc
        if isinstance(cache[key], Exception):
            raise cache[key]
        return cache[key]
    if not any(s.get('enabled') for s in config['sources']):
        raise ValueError('No sources enabled; complete source verification before scheduling')
    for source in config['sources']:
        if not source.get('enabled'):
            continue
        sid = source['id']
        c.execute('INSERT OR IGNORE INTO sources(id) VALUES(?)', (sid,))
        state = c.execute('SELECT * FROM sources WHERE id=?', (sid,)).fetchone()
        if state['retry_at'] > time.time():
            continue
        try:
            verify_source(source)
            if source['method'] == 'x':
                token = os.environ.get('X_API_TOKEN')
                if not token:
                    raise ValueError('X_API_TOKEN is required')
                params = {'query': source['query'], 'max_results': 100,
                          'tweet.fields': 'created_at,author_id,entities,lang'}
                if state['cursor']:
                    params['since_id'] = state['cursor']
                newest = int(state['cursor'] or 0)
                while True:
                    raw, _ = fetch('https://api.x.com/2/tweets/search/recent', ['api.x.com'],
                                   params=params, headers={'Authorization': 'Bearer ' + token})
                    result = json.loads(raw)
                    if result.get('errors'):
                        raise ValueError('X returned partial API errors; cursor retained')
                    for post in result.get('data', []):
                        matches = rp.match_roster(post['text'], players, date_utc(post.get('created_at')))
                        if matches:
                            save(c, sid, {'title': 'Roster basketball update',
                                 'source_name': source['name'], 'source_url': f"https://x.com/i/status/{post['id']}",
                                 'source_published_at': date_utc(post.get('created_at')),
                                 'summary': '', 'snippet': post['text'][:450],
                                 'match_evidence': post['text'][:450], 'confidence': 'exact' if all(m['confidence'] == 'exact' for m in matches) else 'ambiguous',
                                 'content_type': 'social', 'fingerprint': digest(post['text']),
                                 'candidate_matches': matches, 'approved_matches': [], 'source_domain': 'x.com',
                                 'language': post.get('lang', 'und'),
                                 'linked_urls': [u.get('expanded_url') for u in post.get('entities', {}).get('urls', [])]})
                        newest = max(newest, int(post['id']))
                    c.commit()  # Items durable before moving to the next page.
                    next_token = result.get('meta', {}).get('next_token')
                    if not next_token:
                        break
                    params['next_token'] = next_token
                cursor = str(newest) if newest else state['cursor']
            else:
                raw, final = once(source['url'], source['allowed_domains'])
                if source['method'] == 'rss':
                    links = feed_links(raw)
                elif source['method'] == 'html':
                    soup = BeautifulSoup(raw, 'html.parser')
                    links = [urljoin(final, a['href']) for a in soup.select(source['link_selector']) if a.get('href')]
                    if not links:
                        raise ValueError('Listing selector returned no links; inspect parser')
                else:
                    raise ValueError('Source requires an adapter; supported: rss, html, x')
                for link in dict.fromkeys(links):
                    page, article_url = once(link, source['allowed_domains'])
                    payload = extract(page, article_url, source, players)
                    if payload:
                        save(c, sid, payload)
                    c.commit()
                cursor = state['cursor']
            c.execute('UPDATE sources SET cursor=?,last_success=?,last_error=NULL,retry_at=0 WHERE id=?',
                      (cursor, now(), sid))
            c.commit()
            print(f'{sid}: collected')
        except Exception as exc:
            # Keep tokens/URLs/response bodies out of operational error records.
            message = type(exc).__name__
            if isinstance(exc, (ValueError, RuntimeError)):
                message += ': ' + str(exc)[:180]
            delay = exc.seconds if isinstance(exc, RateLimited) else 900
            if isinstance(exc, requests.HTTPError) and exc.response is not None and exc.response.status_code in (401,403):
                delay = 86400
            c.execute('UPDATE sources SET last_error=?,retry_at=? WHERE id=?', (message, time.time()+delay, sid))
            c.commit()
            print(f'{sid}: DEGRADED — {message}')
            failed += 1
    return failed


def verify_source(source):
    verification = source.get('verification', {})
    required = ('checked_at', 'access_policy', 'positive_sample', 'negative_sample', 'reviewed_by')
    if source['method'] not in {'rss', 'html', 'x'}:
        raise ValueError('Source requires a permitted adapter; supported: rss, html, x')
    if not all(isinstance(verification.get(key), str) and verification[key].strip() for key in required):
        raise ValueError('Enabled source lacks reviewed access policy and positive/negative extraction verification')


def ingest_alert(c, source_id, alert):
    required = {'playerName', 'title', 'sourceName', 'url', 'summary', 'publishedAt'}
    if set(alert) != required or any(not isinstance(alert[key], str) for key in required):
        raise ValueError('Alert must contain exactly playerName, title, sourceName, url, summary, publishedAt strings')
    config = json.loads((Path(__file__).parent/'sources.json').read_text(encoding='utf-8'))
    if source_id not in {source['id'] for source in config['sources']}:
        raise ValueError('Register this shared source before manual alert import')
    players = rp.roster()['athletes']
    if not any(rp.name_key(alert['playerName']) in {rp.name_key(alias) for alias in player['aliases']}
               for player in players if player['active']):
        raise ValueError('Alert playerName is not a known active roster alias')
    text = ' '.join((alert['playerName'], alert['title'], alert['summary']))
    matches = rp.match_roster(text, players, date_utc(alert['publishedAt']))
    url = canonical(alert['url'])
    with c:
        return save(c, source_id, {
            'title': alert['title'], 'source_name': alert['sourceName'], 'source_url': url,
            'source_published_at': date_utc(alert['publishedAt']), 'summary': alert['summary'],
            'content_type': 'article', 'source_domain': urlsplit(url).hostname, 'language': 'und',
            'snippet': text[:450], 'match_evidence': text[:1000], 'confidence': 'ambiguous',
            'candidate_matches': matches, 'approved_matches': [],
            'fingerprint': digest(rp.words(alert['title'] + ' ' + alert['summary'])),
        })


def get_item(c, item_id):
    row = c.execute('SELECT * FROM items WHERE id=?', (item_id,)).fetchone()
    if not row:
        raise ValueError('Unknown item ID')
    return row


def edit(c, item_id, summary, actor):
    rp.authorize(actor)
    if not summary.strip() or len(summary) > 2500:
        raise ValueError('Original summary must contain 1–2500 characters')
    with c:
        c.execute('BEGIN IMMEDIATE')
        row = get_item(c, item_id)
        if row['status'] in {'PUBLISHED', 'PUBLISHING'}:
            raise ValueError('Published/in-flight stories cannot be edited here')
        payload = json.loads(row['payload'])
        payload['summary'] = summary.strip()
        encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        c.execute('UPDATE items SET payload=?,revision=?,status="NEEDS_REVIEW",reviewer=NULL,approved_at=NULL,approved_revision=NULL,attempts=0,next_attempt=0,error=NULL WHERE id=?',
                  (encoded, digest(encoded), item_id))
        audit(c, item_id, 'edited_approval_cleared', actor)


def review(c, item_id, actor, approve=False):
    actor = rp.authorize(actor)
    with c:
        c.execute('BEGIN IMMEDIATE')
        row = get_item(c, item_id)
        if row['status'] != 'NEEDS_REVIEW':
            raise ValueError('Item must be in NEEDS_REVIEW')
        if approve and not json.loads(row['payload']).get('summary', '').strip():
            raise ValueError('Write an original summary before approval')
        payload = json.loads(row['payload'])
        if approve and 'candidate_matches' in payload:
            rp.validate_mappings(c, payload)
            if payload.get('possible_duplicates'):
                raise ValueError('Resolve possible syndicated duplicates before approval')
        c.execute('UPDATE items SET status=?,reviewer=?,approved_at=?,approved_revision=? WHERE id=?',
                  ('APPROVED' if approve else 'REJECTED', actor, now(), row['revision'] if approve else None, item_id))
        audit(c, item_id, 'approved' if approve else 'rejected', actor)
        if approve:
            c.execute('INSERT OR REPLACE INTO approval_revisions VALUES(?,?,?,?,?)',
                      (item_id, row['revision'], row['payload'], actor, now()))


def map_athletes(c, item_id, athlete_ids, actor, evidence=None):
    actor = rp.authorize(actor)
    with c:
        c.execute('BEGIN IMMEDIATE')
        row = get_item(c, item_id)
        if row['status'] in {'PUBLISHED', 'PUBLISHING'}:
            raise ValueError('Published/in-flight stories cannot be remapped')
        payload = json.loads(row['payload'])
        candidates = {match['athlete_id']: match for match in payload.get('candidate_matches', [])}
        if not athlete_ids or len(set(athlete_ids)) != len(athlete_ids) or not set(athlete_ids) <= candidates.keys():
            raise ValueError('Select unique candidate athlete IDs; unknown names require roster review and recollection')
        matches = [dict(candidates[key]) for key in athlete_ids]
        for candidate in matches:
            if evidence:
                candidate['evidence'] = evidence
        payload['approved_matches'] = matches
        rp.validate_mappings(c, payload)
        encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        c.execute('UPDATE items SET payload=?,revision=?,status="NEEDS_REVIEW",reviewer=NULL,approved_at=NULL,approved_revision=NULL,attempts=0,next_attempt=0,error=NULL WHERE id=?',
                  (encoded, digest(encoded), item_id))
        c.execute('UPDATE candidate_athletes SET decision="rejected" WHERE item_id=?', (item_id,))
        for key in athlete_ids:
            c.execute('UPDATE candidate_athletes SET decision="approved" WHERE item_id=? AND athlete_id=?', (item_id, key))
        audit(c, item_id, 'mapping_changed_approval_cleared', actor)


def resolve_syndication(c, item_id, master_id, actor):
    actor = rp.authorize(actor)
    with c:
        c.execute('BEGIN IMMEDIATE')
        row = get_item(c, item_id)
        if row['status'] in {'PUBLISHED', 'PUBLISHING'}:
            raise ValueError('Published/in-flight stories cannot be changed')
        payload = json.loads(row['payload'])
        if master_id not in payload.get('possible_duplicates', []):
            raise ValueError('Master must be a flagged duplicate candidate')
        master = get_item(c, master_id)
        # A syndicated copy is never a second post: retain it as rejected audit evidence.
        c.execute('UPDATE items SET status="REJECTED",reviewer=?,approved_revision=NULL,approved_at=NULL WHERE id=?',
                  (actor, item_id))
        audit(c, item_id, 'syndicated_copy_rejected', actor, master['id'])


def publish_payload(row, athlete_id):
    if row['status'] not in {'APPROVED', 'PUBLISHING'} or row['revision'] != row['approved_revision']:
        raise ValueError('Current revision is not approved')
    payload = json.loads(row['payload'])
    # Re-hash content: a direct DB edit must not retain an obsolete approval.
    if digest(json.dumps(payload, sort_keys=True, ensure_ascii=False)) != row['revision']:
        raise ValueError('Content does not match approved hash')
    if payload.get('demo'):
        raise ValueError('Synthetic demonstration items cannot be published')
    if 'candidate_matches' in payload:
        if not payload.get('approved_matches'):
            raise ValueError('Athlete mappings are not approved')
        snapshot = rp.public_snapshot(payload, row['id'])
        revision = rp.sha(rp.canonical_json(snapshot))
        return snapshot | {'approval_id': row['id'] + ':' + revision,
                           'approved_revision': revision, 'reviewer': row['reviewer'],
                           'approved_at': row['approved_at']}
    if not athlete_id:
        raise ValueError('Configure the real immutable athlete ID')
    return {k: payload[k] for k in ('title', 'source_name', 'source_url', 'source_published_at', 'summary', 'content_type')} | {
        'external_id': row['id'], 'athlete_ids': [athlete_id],
        'tags': ['vynce-overshown', 'mens-basketball', 'media-mention'],
        'approval_id': row['id'] + ':' + row['approved_revision'],
        'approved_revision': row['approved_revision'], 'reviewer': row['reviewer'],
        'approved_at': row['approved_at']}


def publish(c, item_id, live=False):
    row = get_item(c, item_id)
    if row['status'] == 'PUBLISHED':
        return {'already_published': True, 'id': row['cms_id'], 'url': row['public_url']}
    if row['status'] in {'APPROVED', 'PUBLISHING'}:
        approval = c.execute('SELECT snapshot FROM approval_revisions WHERE item_id=? AND revision=?',
                             (item_id, row['approved_revision'])).fetchone()
        if not approval or approval[0] != row['payload']:
            raise ValueError('Authenticated approval snapshot missing or changed; reapproval required')
    if 'candidate_matches' in json.loads(row['payload']):
        rp.validate_mappings(c, json.loads(row['payload']))
    payload = publish_payload(row, os.environ.get('NXTG3N_ATHLETE_ID'))
    if not live:
        return {'dry_run': True, 'payload': payload}
    if os.environ.get('NXTG3N_PUBLISH_ENABLED') != 'true':
        raise ValueError('Live publishing disabled; NXTG3N_PUBLISH_ENABLED must be true after staging verification')
    if Path(os.environ.get('NXTG3N_KILL_FILE', 'STOP_PUBLISHING')).exists():
        raise ValueError('Publishing stopped by kill file')
    endpoint = os.environ.get('NXTG3N_CMS_URL', '')
    token = os.environ.get('NXTG3N_CMS_TOKEN', '')
    secret = os.environ.get('NXTG3N_APPROVAL_SECRET', '')
    if not endpoint or not token or not secret:
        raise ValueError('CMS URL, token and approval secret required for live publishing')
    validate_url(endpoint, [urlsplit(endpoint).hostname])
    with c:
        c.execute('BEGIN IMMEDIATE')
        row = get_item(c, item_id)
        if row['status'] != 'APPROVED' or row['next_attempt'] > time.time() or row['attempts'] >= 5:
            raise ValueError('Job not ready; inspect attempts/state and retry time')
        # Revalidate after acquiring write lock to avoid approval/edit races.
        if 'candidate_matches' in json.loads(row['payload']):
            rp.validate_mappings(c, json.loads(row['payload']))
        payload = publish_payload(row, os.environ.get('NXTG3N_ATHLETE_ID'))
        c.execute('UPDATE items SET status="PUBLISHING",attempts=attempts+1 WHERE id=?', (item_id,))
        audit(c, item_id, 'publish_started', 'publisher')
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()
    stamp = str(int(time.time()))
    signature = hmac.new(secret.encode(), stamp.encode()+b'.'+encoded, hashlib.sha256).hexdigest()
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.post(endpoint, data=encoded, timeout=(5, 30), allow_redirects=False,
                headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json',
                         'Idempotency-Key': row['id'], 'X-NXTG3N-Timestamp': stamp,
                         'X-NXTG3N-Signature': signature})
        if response.status_code not in (200, 201):
            raise RuntimeError(f'CMS HTTP {response.status_code}; inspect backend before retry')
        result = response.json()
        if not result.get('id') or not result.get('url') or result.get('status') != 'published':
            raise ValueError('CMS response missing published status, id or URL')
        public_url = canonical(result['url'])
        with c:
            c.execute('UPDATE items SET status="PUBLISHED",cms_id=?,public_url=?,error=NULL WHERE id=?',
                      (str(result['id']), public_url, item_id))
            audit(c, item_id, 'published', 'publisher')
        return result
    except Exception as exc:
        with c:
            c.execute('UPDATE items SET status="APPROVED",error=?,next_attempt=? WHERE id=?',
                      (type(exc).__name__, time.time()+min(3600, 60 * 2**row['attempts']), item_id))
            audit(c, item_id, 'publish_failed', 'publisher', type(exc).__name__)
        raise


def publish_approved(c, live=False):
    failed = 0
    ready = c.execute('SELECT id FROM items WHERE status="APPROVED" AND next_attempt<=? AND attempts<5 ORDER BY created_at',
                      (time.time(),)).fetchall()
    for row in ready:
        try:
            result = publish(c, row['id'], live)
            print(row['id'], 'published' if not result.get('dry_run') else 'dry-run; not sent')
        except (ValueError, RuntimeError, requests.RequestException) as exc:
            # Report failure without leaking response bodies, endpoint details or credentials.
            detail = str(exc) if type(exc) in (ValueError, RuntimeError) else type(exc).__name__
            print(row['id'], 'publish failed:', detail)
            failed += 1
    exhausted = c.execute('SELECT COUNT(*) FROM items WHERE status="APPROVED" AND attempts>=5').fetchone()[0]
    if exhausted:
        print(f'{exhausted} approved job(s) exhausted retries; operator investigation required')
    return int(bool(failed or exhausted))


def cycle(c, config, live=False):
    if os.environ.get('NXTG3N_RUN_ENABLED') != 'true':
        print('Recurring collection disabled; set NXTG3N_RUN_ENABLED=true only after source verification')
        return 0
    if Path(os.environ.get('NXTG3N_KILL_FILE', 'STOP_PUBLISHING')).exists():
        print('Collection and publishing stopped by kill file')
        return 0
    try:
        collection_failed = bool(collect(c, config))
    except ValueError as exc:
        print('Collection configuration:', str(exc))
        collection_failed = True
    # A degraded collector must not prevent independent, previously reviewed work.
    publish_failed = publish_approved(c, live)
    return int(collection_failed or bool(publish_failed))


def export_review(c, path):
    cards = []
    for row in c.execute('SELECT * FROM items ORDER BY created_at DESC'):
        p = json.loads(row['payload'])
        e = lambda s: html.escape(str(s or ''))
        cards.append(f'''<article><span>{e(row['status'])} · {e(p['confidence'])}</span>
        <h2>{e(p['title'])}</h2><p>{e(p['source_name'])} · {e(p.get('source_published_at') or 'Date unknown')}</p>
        <a href="{e(p['source_url'])}" rel="noopener noreferrer">Original source</a>
        <p><b>Evidence:</b> {e(p['match_evidence'])}</p><p><b>Original summary:</b> {e(p.get('summary') or 'Editor required')}</p>
        <p>Possible duplicates: {e(', '.join(p.get('possible_duplicates', [])) or 'None detected')}</p>
        <p>Candidate athletes: {e(json.dumps(p.get('candidate_matches', []), ensure_ascii=False))}</p>
        <p>Reviewed mappings: {e(json.dumps(p.get('approved_matches', []), ensure_ascii=False))}</p>
        <code>{e(row['id'])}</code></article>''')
    Path(path).write_text('''<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
    <title>NXTG3N Editorial Review</title><style>body{background:#0b0e16;color:#edf0f8;font:16px system-ui;max-width:960px;margin:40px auto;padding:20px}h1{color:#b3fd42}article{background:#171c28;border:1px solid #344052;border-radius:14px;padding:24px;margin:20px 0}a{color:#b3fd42}code{overflow-wrap:anywhere}span{color:#aab7c9}p{line-height:1.6}</style>
    <h1>NXTG3N · Media Review</h1><p>Read-only local review export. Approvals are recorded through the CLI. No buttons publish content.</p>'''
    + ''.join(cards) + '</html>', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', default='monitor.db')
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('init')
    sub.add_parser('demo')
    sub.add_parser('health')
    col = sub.add_parser('collect'); col.add_argument('--config', default='sources.json')
    scheduled = sub.add_parser('cycle'); scheduled.add_argument('--config', default='sources.json')
    scheduled.add_argument('--live', action='store_true')
    batch = sub.add_parser('publish-approved'); batch.add_argument('--live', action='store_true')
    registry = sub.add_parser('review-roster'); registry.add_argument('--reviewer', required=True)
    mapping = sub.add_parser('map-athletes'); mapping.add_argument('id')
    mapping.add_argument('--athlete-id', action='append', required=True)
    mapping.add_argument('--reviewer', required=True); mapping.add_argument('--evidence')
    duplicate = sub.add_parser('resolve-syndication'); duplicate.add_argument('id')
    duplicate.add_argument('--master-id', required=True); duplicate.add_argument('--reviewer', required=True)
    incoming = sub.add_parser('ingest-alert'); incoming.add_argument('--source-id', required=True)
    incoming.add_argument('--payload-file', required=True)
    ls = sub.add_parser('list'); ls.add_argument('--status')
    ex = sub.add_parser('export'); ex.add_argument('--out', default='review.html')
    for name in ('edit', 'approve', 'reject', 'publish', 'recover'):
        p = sub.add_parser(name); p.add_argument('id')
        if name in ('edit', 'approve', 'reject'):
            p.add_argument('--reviewer', required=True)
        if name == 'edit':
            p.add_argument('--summary-file', required=True)
        if name == 'publish':
            p.add_argument('--live', action='store_true')
    args = parser.parse_args()
    c = db(args.db)
    try:
        if args.command == 'init':
            print('Database ready; sources remain disabled until configured.')
        elif args.command == 'demo':
            payload = extract((Path(__file__).parent/'fixtures/article.html').read_bytes(),
                              'https://example.com/synthetic-demo', {'name': 'SYNTHETIC DEMO'})
            payload['demo'] = True
            with c:
                print(save(c, 'demo', payload))
        elif args.command == 'collect':
            return int(bool(collect(c, json.loads(Path(args.config).read_text()))))
        elif args.command == 'cycle':
            return cycle(c, json.loads(Path(args.config).read_text()), args.live)
        elif args.command == 'publish-approved':
            return publish_approved(c, args.live)
        elif args.command == 'review-roster':
            rp.review_roster(c, args.reviewer, now())
            print('Roster aliases and affiliation history reviewed for this exact configuration.')
        elif args.command == 'map-athletes':
            map_athletes(c, args.id, args.athlete_id, args.reviewer, args.evidence)
        elif args.command == 'resolve-syndication':
            resolve_syndication(c, args.id, args.master_id, args.reviewer)
        elif args.command == 'ingest-alert':
            print(ingest_alert(c, args.source_id, json.loads(Path(args.payload_file).read_text(encoding='utf-8'))))
        elif args.command == 'list':
            rows = c.execute('SELECT id,status,payload FROM items WHERE (? IS NULL OR status=?)', (args.status, args.status))
            for row in rows:
                print(row['id'], row['status'], json.loads(row['payload'])['title'])
        elif args.command == 'health':
            print(json.dumps([dict(r) for r in c.execute('SELECT * FROM sources')], indent=2))
        elif args.command == 'export':
            export_review(c, args.out); print(args.out)
        elif args.command == 'edit':
            edit(c, args.id, Path(args.summary_file).read_text(), args.reviewer)
        elif args.command in ('approve', 'reject'):
            review(c, args.id, args.reviewer, args.command == 'approve')
        elif args.command == 'publish':
            print(json.dumps(publish(c, args.id, args.live), indent=2))
        elif args.command == 'recover':
            # Only run after confirming no worker remains in flight. Backend idempotency is mandatory.
            with c:
                row = get_item(c, args.id)
                if row['status'] != 'PUBLISHING':
                    raise ValueError('Only interrupted PUBLISHING jobs may be recovered')
                c.execute('UPDATE items SET status="APPROVED",next_attempt=0 WHERE id=?', (args.id,))
                audit(c, args.id, 'manually_recovered', 'operator')
    except Exception as exc:
        print(type(exc).__name__ + ': ' + str(exc)); return 1
    finally:
        c.close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
