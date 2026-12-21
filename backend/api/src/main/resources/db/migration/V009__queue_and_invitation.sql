-- Contribution survives a passive loss of the last active copy.
ALTER TABLE reader
  ADD COLUMN first_published_at timestamptz,
  ADD COLUMN queue_paused_at timestamptz,
  ADD COLUMN grace_processed_at timestamptz,
  ADD COLUMN credits integer NOT NULL DEFAULT 0;
UPDATE reader r SET first_published_at=(SELECT min(published_at) FROM book_copy b WHERE b.publisher_id=r.id);
CREATE FUNCTION grant_queue_on_publish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE reader SET first_published_at=coalesce(first_published_at,NEW.published_at),
    queue_paused_at=NULL,grace_processed_at=NULL WHERE id=NEW.publisher_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER queue_after_publish AFTER INSERT ON book_copy FOR EACH ROW EXECUTE FUNCTION grant_queue_on_publish();

ALTER TABLE queue_entry ADD COLUMN entry_ref uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  ADD COLUMN left_reason text;
CREATE UNIQUE INDEX active_reader_copy ON queue_entry(reader_id,copy_id) WHERE left_at IS NULL;
CREATE INDEX copies_by_holder ON book_copy(holder_id);
CREATE INDEX copies_by_publisher ON book_copy(publisher_id);
CREATE UNIQUE INDEX active_cycle ON circulation_cycle(copy_id) WHERE closed_at IS NULL;
ALTER TABLE circulation_cycle
  ADD COLUMN sender_id bigint REFERENCES reader,
  ADD COLUMN prior_status text,
  ADD COLUMN accepted_at timestamptz,
  ADD COLUMN leg_id uuid UNIQUE,
  ADD COLUMN close_reason text;
UPDATE circulation_cycle c SET sender_id=b.holder_id,prior_status=b.mode||'_READY'
  FROM book_copy b WHERE c.copy_id=b.id;
ALTER TABLE circulation_cycle ALTER COLUMN sender_id SET NOT NULL,
  ALTER COLUMN prior_status SET NOT NULL,
  ADD CONSTRAINT accepted_leg CHECK ((accepted_at IS NULL)=(leg_id IS NULL));
CREATE INDEX unanswered ON circulation_cycle(invited_at) WHERE closed_at IS NULL AND accepted_at IS NULL;
CREATE INDEX grace_due ON reader(queue_paused_at) WHERE queue_paused_at IS NOT NULL AND grace_processed_at IS NULL;

-- A snapshot has no address-book FK. Deleting an address cannot change a live handoff.
CREATE TABLE cycle_address (
  cycle_id bigint NOT NULL REFERENCES circulation_cycle ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('OUTBOUND','RETURN')),
  captured_at timestamptz NOT NULL,
  name text NOT NULL, phone text NOT NULL, province text NOT NULL, city text NOT NULL,
  district text NOT NULL, detail text NOT NULL,
  PRIMARY KEY(cycle_id,purpose)
);
CREATE VIEW queue_quota AS
SELECT r.id,r.public_id,r.credits,r.first_published_at,r.queue_paused_at,
  (SELECT count(*)::int FROM (
    SELECT q.copy_id FROM queue_entry q JOIN book_copy b ON b.id=q.copy_id
      WHERE q.reader_id=r.id AND q.left_at IS NULL AND b.public_status NOT IN ('UNLISTED','TREASURED')
    UNION
    SELECT b.id FROM book_copy b WHERE b.holder_id=r.id AND b.publisher_id<>r.id
      AND b.public_status NOT IN ('UNLISTED','TREASURED')
  ) occupied) AS used
FROM reader r;
