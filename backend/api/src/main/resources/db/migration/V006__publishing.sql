ALTER TABLE edition
  ADD COLUMN publisher text NOT NULL DEFAULT '',
  ADD COLUMN published_year text NOT NULL DEFAULT '',
  ADD COLUMN category text NOT NULL DEFAULT '',
  ADD COLUMN cover_key text,
  ADD COLUMN source text NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN fetched_at timestamptz NOT NULL DEFAULT now();

CREATE SEQUENCE copy_number_seq MINVALUE 1 MAXVALUE 99999999 NO CYCLE;
CREATE TABLE copy_number (
  book_no varchar(9) PRIMARY KEY CHECK(book_no ~ '^B[0-9]{8}$')
);
INSERT INTO copy_number SELECT book_no FROM book_copy;
SELECT setval('copy_number_seq',greatest(10000,coalesce(max(substring(book_no,2)::integer),0)+1),false)
FROM copy_number;

ALTER TABLE book_copy
  ADD CONSTRAINT permanent_number FOREIGN KEY(book_no) REFERENCES copy_number,
  ADD COLUMN request_id uuid,
  ADD UNIQUE(publisher_id,request_id),
  ADD COLUMN isbn13 varchar(13),
  ADD COLUMN publisher text NOT NULL DEFAULT '',
  ADD COLUMN published_year text NOT NULL DEFAULT '',
  ADD COLUMN category text NOT NULL DEFAULT '文学',
  ADD COLUMN conditions text NOT NULL DEFAULT '',
  ADD COLUMN condition_note text NOT NULL DEFAULT '',
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN exit_reason text NOT NULL DEFAULT '';
UPDATE book_copy b SET isbn13=e.isbn13 FROM edition e WHERE b.edition_id=e.id;
UPDATE book_copy SET updated_at=published_at;
ALTER TABLE journey_event ADD COLUMN message text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX first_station ON journey_event(copy_id) WHERE kind='PUBLISH';
CREATE INDEX visit_city ON journey_event(city,copy_id);
CREATE INDEX fresh_copy ON book_copy(published_at DESC,book_no);
CREATE INDEX live_queue ON queue_entry(copy_id,joined_at,id) WHERE left_at IS NULL;
CREATE INDEX by_category ON book_copy(category,public_status);

CREATE TABLE media_asset(
  id uuid PRIMARY KEY, owner_id bigint NOT NULL REFERENCES reader,
  bytes integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  retired boolean NOT NULL DEFAULT false
);
CREATE TABLE copy_photo(
  copy_id bigint NOT NULL REFERENCES book_copy ON DELETE CASCADE,
  asset_id uuid NOT NULL UNIQUE REFERENCES media_asset,
  position smallint NOT NULL CHECK(position BETWEEN 0 AND 2),
  PRIMARY KEY(copy_id,position)
);

-- These are derived facts. A return changes location but is not a new read.
CREATE VIEW catalog_copy AS
SELECT b.*, coalesce(b.isbn13,e.isbn13) AS isbn, last.city, last.occurred_at AS arrived_at,
       greatest(b.updated_at,b.published_at,last.occurred_at) AS changed,
       b.public_status NOT IN ('UNLISTED','TREASURED') AS active
FROM book_copy b LEFT JOIN edition e ON e.id=b.edition_id
JOIN LATERAL (SELECT city,occurred_at FROM journey_event j WHERE j.copy_id=b.id
              ORDER BY station DESC LIMIT 1) last ON true;
