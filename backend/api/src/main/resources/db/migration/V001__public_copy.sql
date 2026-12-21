CREATE TABLE reader (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id varchar(40) NOT NULL UNIQUE,
  display_name varchar(64) NOT NULL
);
CREATE TABLE edition (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  isbn13 varchar(13) UNIQUE CHECK (isbn13 ~ '^(978|979)[0-9]{10}$'),
  title text NOT NULL,
  author text NOT NULL
);
CREATE TABLE book_copy (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_no varchar(9) NOT NULL UNIQUE CHECK (book_no ~ '^B[0-9]{8}$'),
  edition_id bigint REFERENCES edition,
  title text NOT NULL,
  author text NOT NULL,
  cover_key varchar(40),
  publisher_id bigint NOT NULL REFERENCES reader,
  holder_id bigint NOT NULL REFERENCES reader,
  published_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  mode varchar(12) NOT NULL CHECK (mode IN ('DRIFT','LOAN')),
  public_status varchar(24) NOT NULL,
  CHECK (public_status='UNLISTED' OR
    (mode='DRIFT' AND public_status IN ('DRIFT_READY','DRIFT_TRANSIT','DRIFT_READING','TREASURED')) OR
    (mode='LOAN' AND public_status IN ('LOAN_READY','LOAN_OUT')))
);
CREATE TABLE journey_event (
  copy_id bigint NOT NULL REFERENCES book_copy,
  station integer NOT NULL CHECK (station > 0),
  kind varchar(12) NOT NULL CHECK (kind IN ('PUBLISH','RECEIVE','RETURN')),
  city text NOT NULL,
  visible_reader_id bigint REFERENCES reader,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (copy_id,station)
);
