-- For use by tests/e2e/m2.spec.ts only. No circulation mutations in the M2 UI.
BEGIN;
DO $$ BEGIN
  IF current_schema() !~ '^test_ci_[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Requires an isolated CI test schema'; END IF;
END $$;
INSERT INTO copy_number SELECT 'B9900000'||generate_series(1,8);
INSERT INTO book_copy(book_no,title,author,publisher_id,holder_id,published_at,mode,public_status,category)
SELECT 'B9900000'||n,'R10'||chr(64+n),'风与海',p.id,CASE WHEN n IN(2,3) THEN h.id ELSE p.id END,
       now()-n*interval '1 day',mode,state,CASE WHEN n=2 THEN '社科' ELSE '文学' END
FROM (VALUES (1,'DRIFT','DRIFT_READY'),(2,'DRIFT','DRIFT_READING'),(3,'LOAN','LOAN_OUT'),
             (4,'LOAN','LOAN_READY'),(5,'DRIFT','UNLISTED'),(6,'DRIFT','TREASURED')) v(n,mode,state)
JOIN reader p ON p.public_id='island' JOIN reader h ON h.public_id='holder';
INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at)
SELECT id,1,'PUBLISH','苏州',publisher_id,published_at FROM book_copy WHERE book_no LIKE 'B9900000%';
INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at)
SELECT id,2,'RECEIVE','上海',holder_id,now() FROM book_copy WHERE book_no IN ('B99000002','B99000003');
-- queued already holds one slot on B00003821.
INSERT INTO queue_entry(copy_id,reader_id,joined_at)
SELECT b.id,r.id,now() FROM book_copy b CROSS JOIN reader r WHERE b.book_no='B99000004' AND r.public_id='queued';
COMMIT;
