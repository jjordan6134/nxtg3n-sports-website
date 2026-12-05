"""Roster identity matching and OS-authenticated editorial review."""
import hashlib
import json
import os
import re
import subprocess
import unicodedata
from pathlib import Path

ROSTER_PATH = Path(__file__).resolve().parents[2] / 'src' / 'data' / 'media-roster.json'


def canonical_json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))


def sha(value):
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def roster():
    config = json.loads(Path(os.environ.get('NXTG3N_ROSTER_PATH') or ROSTER_PATH).read_text(encoding='utf-8'))
    if config.get('agency_id') != 'nxtg3n':
        raise ValueError('This worker may only process NXTG3N-owned athletes')
    required = {'athlete_id', 'player_name', 'aliases', 'team_keywords', 'rss_urls',
                'source_ids', 'verified_external_ids', 'active'}
    ids = set()
    aliases = {}
    for player in config['athletes']:
        if not required <= player.keys() or player['athlete_id'] in ids:
            raise ValueError('Invalid or duplicate roster record')
        ids.add(player['athlete_id'])
        for alias in player['aliases']:
            key = name_key(alias)
            if key in aliases and aliases[key] != player['athlete_id']:
                raise ValueError('Ambiguous roster alias; resolve before collection')
            aliases[key] = player['athlete_id']
    return config


def folded(value):
    return ''.join(char for char in unicodedata.normalize('NFKD', value)
                   if not unicodedata.combining(char)).casefold()


def name_key(value):
    return ''.join(char for char in folded(value) if char.isalnum())


def words(value):
    return re.sub(r'[^\w]+', ' ', folded(value)).strip()


def contains(text, phrase):
    return bool(re.search(r'(?<!\w)' + re.escape(words(phrase)) + r'(?!\w)', words(text)))


def name_present(text, alias):
    # Apostrophes and initials are punctuation, not a license for fuzzy name matching.
    tokens = re.findall(r'\w+', folded(alias))
    pattern = r"[\s.'\u2019-]*".join(re.escape(token) for token in tokens)
    return bool(re.search(r'(?<!\w)' + pattern + r'(?!\w)', folded(text)))


def match_roster(text, players, published_at=None):
    matches = []
    for player in players:
        if not player['active']:
            continue
        alias = next((alias for alias in player['aliases'] if name_present(text, alias)), None)
        if not alias:
            continue
        context = any(contains(text, keyword) for keyword in player.get('required_team_keywords', player['team_keywords']))
        excluded = any(contains(text, keyword) for keyword in player.get('excluded_team_keywords', []))
        anchors = [anchor for anchor in player['verified_external_ids']
                   if anchor.get('url') and anchor['url'] in text]
        reason = None
        if player.get('require_team_context') and (not context or excluded):
            reason = 'Resolve SEMO Prep Huskies identity; Redhawks affiliation is not equivalent'
        if player.get('require_identity_anchor') and not anchors:
            reason = 'Verified external identity anchor required; name/team alone is insufficient'
        affiliations = [entry for entry in player.get('affiliations', []) if contains(text, entry['name'])]
        if published_at and affiliations and all(
                (entry.get('from') and published_at[:10] < entry['from']) or
                (entry.get('until') and published_at[:10] > entry['until']) for entry in affiliations):
            reason = 'Affiliation date conflicts with publication date; verify transfer history'
        sentences = re.split(r'(?<=[.!?])\s+', text)
        evidence = next((sentence for sentence in sentences if name_present(sentence, alias)), text)[:1000]
        matches.append({
            'athlete_id': player['athlete_id'], 'player_name': alias,
            'evidence': evidence, 'identity_anchor': anchors[0]['url'] if anchors else None,
            'confidence': 'ambiguous' if reason else 'exact',
            'review_warning': reason,
            'source_published_at': published_at,
            'affiliation_evidence': affiliations,
        })
    return matches


def os_principal():
    # whoami obtains the authenticated OS principal, not USER/USERNAME environment strings.
    return subprocess.check_output(['whoami'], text=True, timeout=5).strip()


def authorize(actor):
    principal = os_principal()
    allowed = {value.strip().casefold() for value in os.environ.get('NXTG3N_REVIEWERS', '').split(',') if value.strip()}
    if principal.casefold() not in allowed or actor.casefold() != principal.casefold():
        raise ValueError('Review requires an authenticated OS principal in NXTG3N_REVIEWERS; reviewer must equal whoami')
    return principal


def schema(c):
    c.executescript('''
    CREATE TABLE IF NOT EXISTS roster_reviews (
      athlete_id TEXT PRIMARY KEY, config TEXT NOT NULL, revision TEXT NOT NULL,
      reviewer TEXT NOT NULL, reviewed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS roster_review_history (
      athlete_id TEXT NOT NULL, revision TEXT NOT NULL, config TEXT NOT NULL,
      reviewer TEXT NOT NULL, reviewed_at TEXT NOT NULL,
      PRIMARY KEY(athlete_id,revision)
    );
    CREATE TABLE IF NOT EXISTS reviewed_aliases (
      athlete_id TEXT NOT NULL, normalized_alias TEXT NOT NULL UNIQUE,
      alias TEXT NOT NULL, registry_revision TEXT NOT NULL,
      PRIMARY KEY(athlete_id, normalized_alias)
    );
    CREATE TABLE IF NOT EXISTS affiliation_history (
      athlete_id TEXT NOT NULL, name TEXT NOT NULL, valid_from TEXT, valid_until TEXT,
      registry_revision TEXT NOT NULL, PRIMARY KEY(athlete_id,name)
    );
    CREATE TABLE IF NOT EXISTS candidate_athletes (
      item_id TEXT NOT NULL REFERENCES items(id), athlete_id TEXT NOT NULL,
      extracted_name TEXT NOT NULL, evidence TEXT NOT NULL, confidence TEXT NOT NULL,
      decision TEXT NOT NULL CHECK(decision IN ('pending','approved','rejected')),
      PRIMARY KEY(item_id,athlete_id)
    );
    CREATE TABLE IF NOT EXISTS approval_revisions (
      item_id TEXT NOT NULL REFERENCES items(id), revision TEXT NOT NULL,
      snapshot TEXT NOT NULL, reviewer TEXT NOT NULL, approved_at TEXT NOT NULL,
      PRIMARY KEY(item_id,revision)
    );
    CREATE TABLE IF NOT EXISTS queue_migrations (version TEXT PRIMARY KEY);
    ''')
    if not c.execute('SELECT version FROM queue_migrations WHERE version="roster-v2"').fetchone():
        with c:
            c.execute('''INSERT INTO audit(item_id,action,actor,at,detail)
              SELECT id,'queue_upgrade_reapproval_required','schema-migration',
              strftime('%Y-%m-%dT%H:%M:%fZ','now'),'Authenticated content and athlete review required'
              FROM items WHERE status="APPROVED"''')
            c.execute('UPDATE items SET status="NEEDS_REVIEW",reviewer=NULL,approved_at=NULL,approved_revision=NULL WHERE status="APPROVED"')
            c.execute('INSERT INTO queue_migrations VALUES("roster-v2")')


def review_roster(c, actor, at):
    actor = authorize(actor)
    config = roster()
    with c:
        c.execute('BEGIN IMMEDIATE')
        for player in config['athletes']:
            revision = sha(canonical_json(player))
            previous = c.execute('SELECT revision FROM roster_reviews WHERE athlete_id=?', (player['athlete_id'],)).fetchone()
            if previous and previous[0] != revision:
                for item in c.execute('SELECT id,payload FROM items WHERE status NOT IN ("PUBLISHED","PUBLISHING","REJECTED")').fetchall():
                    payload = json.loads(item['payload'])
                    if any(match['athlete_id'] == player['athlete_id'] for match in
                           payload.get('candidate_matches', []) + payload.get('approved_matches', [])):
                        c.execute('UPDATE items SET status="NEEDS_REVIEW",approved_revision=NULL,approved_at=NULL,reviewer=NULL WHERE id=?', (item['id'],))
                        c.execute('INSERT INTO audit(item_id,action,actor,at,detail) VALUES(?,?,?,?,?)',
                                  (item['id'], 'roster_changed_approval_cleared', actor, at, player['athlete_id']))
            c.execute('INSERT OR REPLACE INTO roster_reviews VALUES(?,?,?,?,?)',
                      (player['athlete_id'], canonical_json(player), revision, actor, at))
            c.execute('INSERT OR IGNORE INTO roster_review_history VALUES(?,?,?,?,?)',
                      (player['athlete_id'], revision, canonical_json(player), actor, at))
            c.execute('DELETE FROM reviewed_aliases WHERE athlete_id=?', (player['athlete_id'],))
            for key, alias in {name_key(alias): alias for alias in player['aliases']}.items():
                c.execute('INSERT INTO reviewed_aliases VALUES(?,?,?,?)', (player['athlete_id'], key, alias, revision))
            for affiliation in player['affiliations']:
                c.execute('INSERT OR REPLACE INTO affiliation_history VALUES(?,?,?,?,?)',
                          (player['athlete_id'], affiliation['name'], affiliation['from'], affiliation['until'], revision))


def validate_mappings(c, payload):
    approved = payload.get('approved_matches')
    if not approved:
        raise ValueError('Explicit review of athlete mappings is required')
    players = {player['athlete_id']: player for player in roster()['athletes']}
    if len({match['athlete_id'] for match in approved}) != len(approved):
        raise ValueError('Duplicate athlete mappings')
    for match in approved:
        player = players.get(match['athlete_id'])
        reviewed = c.execute('SELECT revision FROM roster_reviews WHERE athlete_id=?', (match['athlete_id'],)).fetchone()
        if not player or not player['active'] or not reviewed or reviewed[0] != sha(canonical_json(player)):
            raise ValueError('Athlete roster configuration is inactive, changed or not reviewed')
        if not any(name_key(match['player_name']) == name_key(alias) for alias in player['aliases']):
            raise ValueError('Extracted player name is not a reviewed alias')
        if not match.get('evidence', '').strip():
            raise ValueError('Athlete identity evidence required')
        if player.get('require_team_context'):
            if not any(contains(match['evidence'], keyword) for keyword in player.get('required_team_keywords', player['team_keywords'])) or any(
                    contains(match['evidence'], keyword) for keyword in player.get('excluded_team_keywords', [])):
                raise ValueError('SEMO Prep evidence must distinguish Huskies from Redhawks')
        if player.get('require_identity_anchor') and (not match.get('identity_anchor') or match.get('identity_anchor') not in {
                anchor['url'] for anchor in player['verified_external_ids']}):
            raise ValueError('Verified external identity anchor required')
    return approved


def public_snapshot(payload, external_id):
    matches = sorted(payload['approved_matches'], key=lambda match: match['athlete_id'])
    players = {player['athlete_id']: player for player in roster()['athletes']}
    return {key: payload[key] for key in ('title', 'source_name', 'source_url',
            'source_published_at', 'summary', 'content_type')} | {
        'schema_version': 2, 'agency_id': 'nxtg3n', 'external_id': external_id,
        'source_domain': payload['source_domain'], 'language': payload.get('language', 'und'),
        'content_fingerprint': payload['fingerprint'],
        'athlete_ids': [match['athlete_id'] for match in matches],
        'player_names': [match['player_name'] for match in matches],
        'athlete_matches': [{key: match.get(key) for key in
                            ('athlete_id', 'player_name', 'evidence', 'identity_anchor')} for match in matches],
        'tags': sorted(['media-mention', 'mens-basketball'] +
                       [players[match['athlete_id']]['slug'] for match in matches]),
    }
