BEGIN;
DO $$ BEGIN
  IF current_schema() !~ '^test_ci_[0-9a-f]{12}$' OR (SELECT count(*) FROM book_copy)<>4
    THEN RAISE EXCEPTION 'Requires a fresh isolated schema with M0 data'; END IF;
END $$;
INSERT INTO copy_number SELECT 'B'||(50000000+n) FROM generate_series(1,9996) n;
INSERT INTO book_copy(book_no,title,author,category,mode,public_status,publisher_id,holder_id,published_at,updated_at)
SELECT 'B'||(50000000+n),'随笔集 '||n,'云帆','文学','DRIFT','DRIFT_READING',p.id,h.id,
       now()-interval '60 days'-n*interval '1 minute',now()-n*interval '1 minute'
FROM generate_series(1,9996) n CROSS JOIN reader p CROSS JOIN reader h
WHERE p.public_id='island' AND h.public_id='holder';
INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at)
SELECT b.id,j,CASE WHEN j=1 THEN 'PUBLISH' ELSE 'RECEIVE' END,
       (ARRAY['北京','武汉','杭州','南京','广州','深圳','成都','西安','苏州','厦门'])[(j-1)%10+1],
       CASE WHEN j=1 THEN publisher_id WHEN j=10 OR j=11 THEN holder_id ELSE r.id END,b.published_at+j*interval '4 days'
FROM book_copy b CROSS JOIN LATERAL generate_series(1,CASE WHEN b.book_no<='B50000029' THEN 11 ELSE 10 END) j
JOIN reader r ON r.public_id=(ARRAY['river','meadow','pen','jade'])[(j-1)%4+1]
WHERE b.book_no LIKE 'B5%';
COMMIT;
ANALYZE book_copy;
ANALYZE journey_event;
