-- A withdrawal updates the history card but must never create a journey station.
ALTER TABLE journey_seen ADD COLUMN exit_seen_at timestamptz;
CREATE VIEW past_activity AS
SELECT h.reader_id,h.copy_id,h.mine,h.received_at,h.station,
       greatest(h.latest_at,a.exited_at) AS latest_at,
       h.unseen OR (a.exited_at IS NOT NULL AND a.exited_at IS DISTINCT FROM s.exit_seen_at) AS unseen,
       CASE b.public_status WHEN 'UNLISTED' THEN '已下架' WHEN 'TREASURED' THEN '已被珍藏'
            ELSE h.update_label END AS update_label,h.days,a.exited_at
FROM past_journey h JOIN book_copy b ON b.id=h.copy_id
LEFT JOIN journey_seen s ON s.copy_id=h.copy_id AND s.reader_id=h.reader_id
LEFT JOIN LATERAL (
    SELECT coalesce((SELECT l.occurred_at FROM archive_log l WHERE l.book_no=b.book_no AND l.action='UNLIST'
                     ORDER BY id DESC LIMIT 1),b.updated_at) AS exited_at
    WHERE b.public_status IN ('UNLISTED','TREASURED')
) a ON true;
