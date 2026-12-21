-- Each accepted cycle already has an immutable outbound leg id.
CREATE TABLE delivery (
    leg_id uuid PRIMARY KEY REFERENCES circulation_cycle(leg_id),
    revision uuid NOT NULL DEFAULT gen_random_uuid(),
    method text NOT NULL CHECK(method IN ('EXPRESS','IN_PERSON')),
    tracking text,
    tracking_entered_at timestamptz,
    delivered_at timestamptz NOT NULL,
    confirmed_at timestamptz,
    automatic boolean,
    CHECK ((method='EXPRESS')=(tracking IS NOT NULL) AND (tracking IS NULL)=(tracking_entered_at IS NULL)),
    CHECK ((confirmed_at IS NULL)=(automatic IS NULL))
);
CREATE INDEX auto_receipt_due ON delivery(delivered_at) WHERE confirmed_at IS NULL;
CREATE TABLE tracking_history (
    tracking text PRIMARY KEY CHECK(tracking ~ '^[A-Z0-9]{8,22}$'),
    leg_id uuid NOT NULL REFERENCES circulation_cycle(leg_id),
    entered_at timestamptz NOT NULL
);
ALTER TABLE journey_event ADD COLUMN leg_id uuid UNIQUE REFERENCES delivery,
    ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE reading_segment (
    copy_id bigint NOT NULL,
    station integer NOT NULL,
    started_at timestamptz NOT NULL,
    finished_at timestamptz,
    ended_at timestamptz,
    PRIMARY KEY(copy_id,station),
    FOREIGN KEY(copy_id,station) REFERENCES journey_event ON DELETE CASCADE
);
INSERT INTO reading_segment(copy_id,station,started_at,ended_at)
SELECT copy_id,station,occurred_at,next FROM (
  SELECT *,lead(occurred_at) OVER (PARTITION BY copy_id ORDER BY station) AS next FROM journey_event
) j WHERE kind<>'RETURN';
CREATE UNIQUE INDEX current_reading ON reading_segment(copy_id) WHERE ended_at IS NULL;
CREATE FUNCTION record_station() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE reading_segment SET ended_at=NEW.occurred_at WHERE copy_id=NEW.copy_id AND ended_at IS NULL;
    IF NEW.kind<>'RETURN' THEN
      INSERT INTO reading_segment(copy_id,station,started_at) VALUES(NEW.copy_id,NEW.station,NEW.occurred_at);
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER station_segments AFTER INSERT ON journey_event FOR EACH ROW EXECUTE FUNCTION record_station();
CREATE TABLE credit_change (
    leg_id uuid PRIMARY KEY REFERENCES delivery,
    reader_id bigint NOT NULL REFERENCES reader,
    delta integer NOT NULL,
    reason text NOT NULL,
    occurred_at timestamptz NOT NULL
);
CREATE TABLE wait_message (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    cycle_id bigint UNIQUE NOT NULL REFERENCES circulation_cycle,
    recipient_id bigint NOT NULL REFERENCES reader,
    created_at timestamptz NOT NULL,
    read_at timestamptz
);
CREATE INDEX inbox_recent ON wait_message(recipient_id,created_at DESC);
CREATE TABLE journey_seen (
    reader_id bigint NOT NULL REFERENCES reader,
    copy_id bigint NOT NULL,
    station integer NOT NULL,
    PRIMARY KEY(reader_id,copy_id),
    FOREIGN KEY(copy_id,station) REFERENCES journey_event ON DELETE CASCADE
);
CREATE VIEW past_journey AS
WITH mine AS (
  SELECT DISTINCT ON (visible_reader_id,copy_id) visible_reader_id AS reader_id,copy_id,station,occurred_at
  FROM journey_event WHERE kind='RECEIVE' AND visible_reader_id IS NOT NULL
  ORDER BY visible_reader_id,copy_id,station DESC
)
SELECT m.reader_id,m.copy_id,m.station AS mine,m.occurred_at AS received_at,
       last.station,last.occurred_at AS latest_at,last.station>coalesce(s.station,0) AS unseen,
       CASE WHEN last.kind='RETURN' THEN '已归还原主'
            WHEN NOT EXISTS(SELECT FROM journey_event old WHERE old.copy_id=m.copy_id AND old.station<last.station AND old.city=last.city)
            THEN '抵达新城市' ELSE '有新读者接过' END AS update_label,
       greatest(1,ceil(extract(epoch FROM (next.occurred_at-m.occurred_at))/86400))::int AS days
FROM mine m
JOIN journey_event next ON next.copy_id=m.copy_id AND next.station=m.station+1
JOIN LATERAL (SELECT * FROM journey_event j WHERE j.copy_id=m.copy_id ORDER BY station DESC LIMIT 1) last ON true
LEFT JOIN journey_seen s ON s.copy_id=m.copy_id AND s.reader_id=m.reader_id;
