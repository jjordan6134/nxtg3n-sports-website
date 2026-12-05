BEGIN;

CREATE TABLE IF NOT EXISTS media_athletes (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);

-- This ID belongs to the existing roster record, independently of its public slug.
INSERT INTO media_athletes (id, slug, name)
VALUES ('93c89e32-08a3-4f4a-a56b-4035942ca85e', 'vynce-overshown', 'Vynce Overshown')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS media_news (
  id uuid PRIMARY KEY,
  external_id text NOT NULL UNIQUE CHECK (external_id ~ '^[0-9a-f]{64}$'),
  slug text NOT NULL UNIQUE,
  athlete_id uuid NOT NULL REFERENCES media_athletes(id),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb NOT NULL,
  approval_id text NOT NULL,
  approved_revision text NOT NULL CHECK (approved_revision ~ '^[0-9a-f]{64}$'),
  reviewer text NOT NULL CHECK (length(trim(reviewer)) > 0),
  approved_at timestamptz NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'withdrawn')),
  CHECK (approval_id = external_id || ':' || approved_revision)
);

CREATE INDEX IF NOT EXISTS media_news_athlete_published
ON media_news (athlete_id, published_at DESC) WHERE status = 'published';

-- Reviewed records are immutable. Editorial removal uses status='withdrawn';
-- corrections require a new locally reviewed revision and explicit resolution.
CREATE OR REPLACE FUNCTION protect_media_news_review() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Reviewed media content is immutable; withdraw and resolve editorially';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS media_news_review_guard ON media_news;
CREATE TRIGGER media_news_review_guard BEFORE UPDATE ON media_news
FOR EACH ROW EXECUTE FUNCTION protect_media_news_review();

COMMIT;
