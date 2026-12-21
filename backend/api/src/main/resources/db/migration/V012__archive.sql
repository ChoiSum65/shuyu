-- Bind every confirmation to a particular revision, including queue updates.
ALTER TABLE book_copy ADD COLUMN archive_revision uuid NOT NULL DEFAULT gen_random_uuid();
CREATE FUNCTION revise_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.archive_revision=gen_random_uuid();
  RETURN NEW;
END
$$;
CREATE TRIGGER revise_archive BEFORE UPDATE ON book_copy
FOR EACH ROW EXECUTE FUNCTION revise_archive();

-- The registry reserves retired numbers. Keep the actor and before/after facts
-- independently of public attribution and without any address or media data.
CREATE TABLE archive_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_no varchar(9) NOT NULL REFERENCES copy_number,
  actor_id bigint NOT NULL REFERENCES reader,
  publisher_id bigint NOT NULL REFERENCES reader,
  action text NOT NULL CHECK (action IN ('UNLIST','RESTORE','ANONYMIZE','DELETE')),
  occurred_at timestamptz NOT NULL,
  active_before integer NOT NULL,
  active_after integer NOT NULL,
  credit_delta integer NOT NULL CHECK (credit_delta BETWEEN -1 AND 0),
  paused boolean NOT NULL,
  request_id uuid
);
CREATE INDEX archive_activity ON archive_log(book_no,id DESC);
CREATE UNIQUE INDEX retired_publish_request ON archive_log(publisher_id,request_id) WHERE request_id IS NOT NULL;
ALTER TABLE circulation_cycle ADD COLUMN sender_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN recipient_hidden boolean NOT NULL DEFAULT false;

-- Archive actions can be performed in private even after the public name is gone.
CREATE VIEW signed_copy AS
SELECT DISTINCT j.copy_id,j.visible_reader_id AS reader_id,
       (b.public_status IN ('UNLISTED','TREASURED') OR b.holder_id<>j.visible_reader_id) AS erasable
FROM journey_event j JOIN book_copy b ON b.id=j.copy_id
WHERE j.visible_reader_id IS NOT NULL AND j.kind IN ('PUBLISH','RECEIVE');

-- A returned loan is part of the existing loan, not a fresh attribution.
CREATE FUNCTION respect_anonymous_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='RETURN' AND EXISTS(SELECT FROM journey_event WHERE copy_id=NEW.copy_id
      AND kind='PUBLISH' AND visible_reader_id IS NULL) THEN
    NEW.visible_reader_id=NULL;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER anonymous_return BEFORE INSERT ON journey_event
FOR EACH ROW EXECUTE FUNCTION respect_anonymous_owner();
