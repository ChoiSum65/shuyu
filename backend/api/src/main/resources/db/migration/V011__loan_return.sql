-- Keep M4 outbound identifiers. A return is another leg of the same loan.
ALTER TABLE circulation_cycle ADD COLUMN borrowed_at timestamptz;
CREATE TABLE transfer_leg (
  leg_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id bigint NOT NULL REFERENCES circulation_cycle,
  returning_book boolean NOT NULL,
  opened_at timestamptz NOT NULL,
  UNIQUE(cycle_id,returning_book)
);
INSERT INTO transfer_leg SELECT leg_id,id,false,accepted_at FROM circulation_cycle WHERE leg_id IS NOT NULL;
ALTER TABLE delivery DROP CONSTRAINT delivery_leg_id_fkey,
  ADD FOREIGN KEY(leg_id) REFERENCES transfer_leg(leg_id);
ALTER TABLE tracking_history DROP CONSTRAINT tracking_history_leg_id_fkey,
  ADD FOREIGN KEY(leg_id) REFERENCES transfer_leg(leg_id);

-- The latest address remains available to the shipping service. Versions are independent
-- of the address book and only post-receipt changes enter the borrower's inbox.
CREATE TABLE return_address_version (
  sequence_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  cycle_id bigint NOT NULL REFERENCES circulation_cycle,
  captured_at timestamptz NOT NULL,
  name text NOT NULL,phone text NOT NULL,province text NOT NULL,city text NOT NULL,
  district text NOT NULL,detail text NOT NULL,
  recipient_id bigint REFERENCES reader,
  reroute boolean NOT NULL DEFAULT false,
  acknowledged_at timestamptz
);
CREATE INDEX return_versions ON return_address_version(cycle_id,sequence_no DESC);
CREATE INDEX changes_for_reader ON return_address_version(recipient_id,captured_at DESC) WHERE recipient_id IS NOT NULL;
INSERT INTO return_address_version(cycle_id,captured_at,name,phone,province,city,district,detail)
  SELECT cycle_id,captured_at,name,phone,province,city,district,detail FROM cycle_address WHERE purpose='RETURN';

CREATE VIEW active_handoff AS
SELECT c.*,q.reader_id AS borrower_id,back.leg_id AS return_leg,
       CASE WHEN c.borrowed_at IS NULL THEN c.leg_id ELSE back.leg_id END AS current_leg
FROM circulation_cycle c JOIN queue_entry q ON q.id=c.selected_entry
LEFT JOIN transfer_leg back ON back.cycle_id=c.id AND back.returning_book
WHERE c.closed_at IS NULL AND (q.left_at IS NULL OR c.borrowed_at IS NOT NULL);

CREATE VIEW reader_inbox AS
SELECT w.id,w.cycle_id,w.recipient_id,q.reader_id AS author_id,w.created_at,w.read_at,
       false AS important,false AS reroute,0::bigint AS sequence_no
FROM wait_message w JOIN circulation_cycle c ON c.id=w.cycle_id JOIN queue_entry q ON q.id=c.selected_entry
UNION ALL
SELECT v.id,v.cycle_id,v.recipient_id,c.sender_id,v.captured_at,v.acknowledged_at,true,v.reroute,v.sequence_no
FROM return_address_version v JOIN circulation_cycle c ON c.id=v.cycle_id WHERE v.recipient_id IS NOT NULL;
