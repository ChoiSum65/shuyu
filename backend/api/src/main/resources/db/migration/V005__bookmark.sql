-- Durable, idempotent resume of the V14/V15 bookmark intent.
CREATE TABLE bookmark (
  reader_id bigint NOT NULL REFERENCES reader,
  copy_id bigint NOT NULL REFERENCES book_copy,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(reader_id,copy_id)
);
