-- A provider cover URL is longer than the original local artwork identifier.
DROP VIEW catalog_copy;
ALTER TABLE book_copy ALTER COLUMN cover_key TYPE text;

CREATE VIEW catalog_copy AS
SELECT b.*, coalesce(b.isbn13,e.isbn13) AS isbn, last.city, last.occurred_at AS arrived_at,
       greatest(b.updated_at,b.published_at,last.occurred_at) AS changed,
       b.public_status NOT IN ('UNLISTED','TREASURED') AS active
FROM book_copy b LEFT JOIN edition e ON e.id=b.edition_id
JOIN LATERAL (SELECT city,occurred_at FROM journey_event j WHERE j.copy_id=b.id
              ORDER BY station DESC LIMIT 1) last ON true;
