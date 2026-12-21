-- Only for the isolated M0 database. Never invoked by Flyway or production startup.
BEGIN;
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM book_copy) OR EXISTS(SELECT 1 FROM reader) THEN
    RAISE EXCEPTION 'M0 requires empty reader and book_copy tables';
  END IF;
END $$;
INSERT INTO reader(public_id, display_name) VALUES
 ('holder','阿澈'), ('invited','青禾'), ('queued','南乔'), ('meadow','鹿鸣'),
 ('island','南风'), ('river','林一'), ('jade','阿梨'), ('pen','闻舟');
INSERT INTO edition(isbn13, title, author) VALUES
 ('9787540485337','山茶文具店','小川糸'),
 ('9787516841129','悉达多','赫尔曼·黑塞'),
 ('9787020083442','我与地坛','史铁生');
INSERT INTO copy_number VALUES ('B00003821'),('B00003822'),('B00003823'),('B00003824');
INSERT INTO book_copy(book_no, edition_id, title, author, cover_key, publisher_id, holder_id, published_at, note, mode, public_status)
SELECT x.no, e.id, e.title,e.author,x.art,p.id,h.id,x.day::date,x.note,x.mode,x.status FROM (VALUES
 ('B00003821','山茶文具店','camellia','island','holder','2026-08-21','读完这本书，我给住在同一座城的妈妈寄了一封信。留一张明信片，给下一个想写信的人。','DRIFT','DRIFT_TRANSIT'),
 ('B00003822','悉达多','siddhartha','river','meadow','2026-07-02','有几页边上写了问号。隔了几个月重读，发现自己换了个地方困惑。想知道你会在哪一页停下来。','DRIFT','DRIFT_READING'),
 ('B00003823','我与地坛','ditan','pen','pen','2026-05-04','这是陪我搬过三次家的书，封角有点磨白了。读到母亲那一段，给自己多留点时间。','LOAN','LOAN_READY'),
 ('B00003824','山茶文具店','camellia','jade','jade','2026-03-01','窗外的雨停了。希望下一次翻开这本书时，你也有许多想念的人。','DRIFT','DRIFT_READY')
) x(no,title,art,pub,holder,day,note,mode,status)
JOIN edition e ON e.title=x.title JOIN reader p ON p.public_id=x.pub JOIN reader h ON h.public_id=x.holder;
UPDATE book_copy b SET updated_at=published_at,isbn13=e.isbn13 FROM edition e WHERE b.edition_id=e.id;
INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at)
SELECT b.id,x.station,x.kind,x.city,r.id,x.day::date FROM (VALUES
 ('B00003821',1,'PUBLISH','成都','island','2026-08-21'),
 ('B00003821',2,'RECEIVE','武汉','jade','2026-09-12'),
 ('B00003821',3,'RECEIVE','南京','river','2026-10-23'),
 ('B00003821',4,'RECEIVE','杭州','holder','2026-11-16'),
 ('B00003822',1,'PUBLISH','北京','river','2026-07-02'),
 ('B00003822',2,'RECEIVE','西安','pen','2026-09-16'),
 ('B00003822',3,'RECEIVE','广州','meadow','2026-11-09'),
 ('B00003823',1,'PUBLISH','苏州','pen','2026-05-04'),
 ('B00003823',2,'RECEIVE','杭州','island','2026-10-23'),
 ('B00003823',3,'RETURN','苏州','pen','2026-11-23'),
 ('B00003824',1,'PUBLISH','厦门','jade','2026-03-01')
) x(no,station,kind,city,reader,day)
JOIN book_copy b ON b.book_no=x.no JOIN reader r ON r.public_id=x.reader ORDER BY b.id,x.station;
INSERT INTO queue_entry(copy_id,reader_id,joined_at)
SELECT b.id,r.id,now()-CASE r.public_id WHEN 'queued' THEN interval '3 days' ELSE interval '2 days' END
FROM book_copy b CROSS JOIN reader r WHERE book_no='B00003821' AND r.public_id IN ('queued','invited');
INSERT INTO circulation_cycle(cycle_ref,copy_id,selected_entry,invited_at,sender_id,prior_status)
SELECT 'cy_m0',q.copy_id,q.id,now(),b.holder_id,'DRIFT_READY' FROM queue_entry q JOIN book_copy b ON b.id=q.copy_id JOIN reader r ON q.reader_id=r.id WHERE r.public_id='invited';
COMMIT;
