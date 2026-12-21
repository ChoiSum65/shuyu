-- List recency is independent of the last public reading station.
CREATE FUNCTION touch_copy_for_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE book_copy SET updated_at=greatest(updated_at,now()) WHERE id=NEW.copy_id;
  RETURN NEW;
END
$$;
CREATE TRIGGER queue_activity AFTER INSERT OR UPDATE OF left_at ON queue_entry
FOR EACH ROW EXECUTE FUNCTION touch_copy_for_line();
CREATE TRIGGER invitation_activity AFTER INSERT OR UPDATE OF closed_at ON circulation_cycle
FOR EACH ROW EXECUTE FUNCTION touch_copy_for_line();
UPDATE book_copy b SET updated_at=greatest(updated_at,
  (SELECT max(greatest(joined_at,left_at)) FROM queue_entry WHERE copy_id=b.id),
  (SELECT max(greatest(invited_at,closed_at)) FROM circulation_cycle WHERE copy_id=b.id))
WHERE EXISTS(SELECT FROM queue_entry q WHERE q.copy_id=b.id);
