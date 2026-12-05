BEGIN;

ALTER TABLE media_athletes ADD COLUMN IF NOT EXISTS agency_id text NOT NULL DEFAULT 'nxtg3n';
ALTER TABLE media_athletes ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE media_athletes ADD COLUMN IF NOT EXISTS registry_revision text;
ALTER TABLE media_news ADD COLUMN IF NOT EXISTS agency_id text NOT NULL DEFAULT 'nxtg3n';
ALTER TABLE media_news ADD COLUMN IF NOT EXISTS source_url text;
ALTER TABLE media_news ADD COLUMN IF NOT EXISTS content_fingerprint text;
ALTER TABLE media_news ALTER COLUMN athlete_id DROP NOT NULL;

DROP TRIGGER IF EXISTS media_news_review_guard ON media_news;
UPDATE media_news SET source_url = payload->>'source_url' WHERE source_url IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS media_news_original_url ON media_news(agency_id, source_url);
CREATE UNIQUE INDEX IF NOT EXISTS media_news_fingerprint
ON media_news(agency_id, content_fingerprint) WHERE content_fingerprint IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS media_athletes_owner_key ON media_athletes(agency_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS media_news_owner_key ON media_news(agency_id, id);

CREATE TABLE IF NOT EXISTS media_athlete_aliases (
  agency_id text NOT NULL,
  athlete_id uuid NOT NULL,
  alias text NOT NULL,
  normalized_alias text NOT NULL,
  reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  registry_revision text NOT NULL,
  PRIMARY KEY (agency_id, normalized_alias),
  FOREIGN KEY (agency_id, athlete_id) REFERENCES media_athletes(agency_id, id)
);
CREATE TABLE IF NOT EXISTS media_affiliations (
  agency_id text NOT NULL,
  athlete_id uuid NOT NULL,
  name text NOT NULL,
  valid_from date,
  valid_until date,
  reviewed_by text NOT NULL,
  registry_revision text NOT NULL,
  PRIMARY KEY (agency_id, athlete_id, name),
  FOREIGN KEY (agency_id, athlete_id) REFERENCES media_athletes(agency_id, id),
  CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from)
);
CREATE TABLE IF NOT EXISTS media_news_athletes (
  agency_id text NOT NULL,
  news_id uuid NOT NULL,
  athlete_id uuid NOT NULL,
  extracted_name text NOT NULL,
  match_evidence text NOT NULL,
  PRIMARY KEY (news_id, athlete_id),
  FOREIGN KEY (agency_id, news_id) REFERENCES media_news(agency_id, id),
  FOREIGN KEY (agency_id, athlete_id) REFERENCES media_athletes(agency_id, id)
);
INSERT INTO media_news_athletes(agency_id, news_id, athlete_id, extracted_name, match_evidence)
SELECT n.agency_id, n.id, n.athlete_id, a.name, 'Legacy reviewed Vynce relationship'
FROM media_news n JOIN media_athletes a ON a.id = n.athlete_id
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS media_approval_revisions (
  agency_id text NOT NULL,
  news_id uuid NOT NULL,
  revision text NOT NULL,
  reviewer text NOT NULL,
  approved_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (news_id, revision),
  FOREIGN KEY (agency_id, news_id) REFERENCES media_news(agency_id, id)
);
INSERT INTO media_approval_revisions
SELECT agency_id, id, approved_revision, reviewer, approved_at, payload FROM media_news
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION protect_media_news_review() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Reviewed media content is immutable; withdraw and resolve editorially';
  END IF;
  IF NEW.status = 'published' AND NOT EXISTS (
    SELECT 1 FROM media_news_athletes WHERE news_id = NEW.id AND agency_id = NEW.agency_id
  ) THEN
    RAISE EXCEPTION 'Published news requires approved athlete relationships';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER media_news_review_guard BEFORE UPDATE ON media_news
FOR EACH ROW EXECUTE FUNCTION protect_media_news_review();

CREATE OR REPLACE FUNCTION protect_media_relationship() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.news_id ELSE NEW.news_id END;
  IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM media_news WHERE id = OLD.news_id AND status = 'published') THEN
    RAISE EXCEPTION 'Published relationships are immutable';
  END IF;
  IF EXISTS (SELECT 1 FROM media_news WHERE id = target AND status = 'published') THEN
    RAISE EXCEPTION 'Published relationships are immutable; withdraw before editorial resolution';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS media_relationship_guard ON media_news_athletes;
CREATE TRIGGER media_relationship_guard BEFORE INSERT OR UPDATE OR DELETE ON media_news_athletes
FOR EACH ROW EXECUTE FUNCTION protect_media_relationship();

CREATE OR REPLACE FUNCTION require_reviewed_media_publication() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE current_row media_news%ROWTYPE;
BEGIN
  SELECT * INTO current_row FROM media_news WHERE id = NEW.id;
  IF current_row.status = 'published' THEN
    IF NOT EXISTS (SELECT 1 FROM media_approval_revisions WHERE news_id = NEW.id
        AND revision = current_row.approved_revision AND agency_id = current_row.agency_id)
      OR EXISTS (
        SELECT value::uuid FROM jsonb_array_elements_text(current_row.payload->'athlete_ids')
        EXCEPT SELECT athlete_id FROM media_news_athletes WHERE news_id = NEW.id
      ) OR EXISTS (
        SELECT athlete_id FROM media_news_athletes WHERE news_id = NEW.id
        EXCEPT SELECT value::uuid FROM jsonb_array_elements_text(current_row.payload->'athlete_ids')
      ) OR NOT EXISTS (SELECT 1 FROM media_news_athletes WHERE news_id = NEW.id) THEN
      RAISE EXCEPTION 'Publication requires every approved relationship and revision';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER media_publication_guard AFTER INSERT OR UPDATE ON media_news
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_reviewed_media_publication();

CREATE TABLE IF NOT EXISTS media_migrations (
  version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO media_migrations(version) VALUES ('002');

COMMIT;
