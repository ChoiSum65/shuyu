package cn.shuyu.circulation;

import java.time.*;
import java.util.UUID;
import static java.sql.Timestamp.from;
import static cn.shuyu.circulation.Circulation.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Receipts {
    private final JdbcClient db;
    private final Clock clock;
    Receipts(JdbcClient db,Clock clock){this.db=db;this.clock=clock;}
    record Parties(long copy,long sender,long receiver,String publicId,boolean returningBook,boolean loan){}
    record Receipt(String bookNo,int station){}
    static Instant autoAt(Instant first){return first.plus(Duration.ofHours(360));}
    static Instant manualAt(Instant first,Instant tracking){return tracking==null?first:tracking.plus(Duration.ofHours(24));}

    // In-person handoff is confirmable once committed. PostgreSQL rounds instants to
    // microseconds, so a same-tick Java clock may precede the reloaded timestamp.
    static boolean confirmable(Instant now,Instant tracking){
        return tracking==null||!now.isBefore(tracking.plus(Duration.ofHours(24)));
    }
    // Both paths take account locks in stable order before the copy. Re-read after waiting.
    @Transactional
    public Receipt confirm(UUID leg,UUID revision,String who){
        boolean automatic=who==null;
        var p=db.sql("""
            SELECT c.copy_id AS copy,CASE WHEN l.returning_book THEN q.reader_id ELSE c.sender_id END AS sender,
              r.id AS receiver,r.public_id,l.returning_book,b.mode='LOAN' AS loan
            FROM transfer_leg l JOIN circulation_cycle c ON c.id=l.cycle_id JOIN book_copy b ON b.id=c.copy_id
            JOIN queue_entry q ON c.selected_entry=q.id JOIN reader r ON r.id=CASE WHEN l.returning_book THEN c.sender_id ELSE q.reader_id END
            WHERE l.leg_id=?
            """).param(leg).query(Parties.class).optional().orElseThrow(Circulation::denied);
        if(!automatic&&!who.equals(p.publicId))throw denied();
        db.sql("SELECT id FROM reader WHERE id IN (?,?) ORDER BY id FOR UPDATE").params(p.sender,p.receiver).query(Long.class).list();
        db.sql("SELECT id FROM book_copy WHERE id=? FOR UPDATE").param(p.copy).query(Long.class).single();
        var row=db.sql("""
            SELECT b.book_no,b.publisher_id,a.city,c.id,q.id,d.revision,d.delivered_at,d.tracking_entered_at
            FROM book_copy b JOIN circulation_cycle c ON c.copy_id=b.id
            JOIN transfer_leg l ON l.cycle_id=c.id
            JOIN cycle_address a ON a.cycle_id=c.id AND a.purpose=CASE WHEN l.returning_book THEN 'RETURN' ELSE 'OUTBOUND' END
            JOIN queue_entry q ON q.id=c.selected_entry JOIN delivery d ON d.leg_id=l.leg_id
            WHERE l.leg_id=? AND c.closed_at IS NULL AND d.confirmed_at IS NULL
            AND ((l.returning_book AND c.borrowed_at IS NOT NULL AND b.holder_id=q.reader_id)
              OR (NOT l.returning_book AND q.left_at IS NULL AND c.borrowed_at IS NULL AND b.holder_id=c.sender_id))
            AND b.public_status IN ('DRIFT_TRANSIT','LOAN_OUT') FOR UPDATE OF c,d
            """).param(leg).query((r,i)->{
                var tracking=r.getTimestamp(8);
                return new Pending(r.getString(1),r.getLong(2),r.getString(3),r.getLong(4),r.getLong(5),
                    r.getObject(6,UUID.class),r.getTimestamp(7).toInstant(),tracking==null?null:tracking.toInstant());
            }).optional();
        if(row.isEmpty()){if(automatic)return null;throw changed();}
        var r=row.get();
        var now=clock.instant();
        var due=autoAt(r.first);
        if(automatic&&now.isBefore(due))return null;
        if(!automatic){
            if(!now.isBefore(due)||!r.revision.equals(revision))throw changed();
            if(!confirmable(now,r.tracking))throw conflict("TOO_EARLY","快递填单满 24 小时后才可确认收到");
        }
        var at=from(automatic?due:now.isBefore(r.first)?r.first:now);
        db.sql("UPDATE delivery SET confirmed_at=?,automatic=? WHERE leg_id=?").params(at,automatic,leg).update();
        if(p.loan&&!p.returningBook){
            db.sql("UPDATE circulation_cycle SET borrowed_at=? WHERE id=?").params(at,r.cycle).update();
        }else{
            db.sql("UPDATE circulation_cycle SET closed_at=?,close_reason=? WHERE id=?")
                .params(at,p.returningBook?"RETURNED":"RECEIVED",r.cycle).update();
        }
        if(!p.returningBook)db.sql("UPDATE queue_entry SET left_at=?,left_reason='RECEIVED' WHERE id=?").params(at,r.entry).update();
        String status=p.returningBook?"LOAN_READY":p.loan?"LOAN_OUT":"DRIFT_READING";
        db.sql("UPDATE book_copy SET holder_id=?,public_status=?,updated_at=? WHERE id=?").params(p.receiver,status,at,p.copy).update();
        int station=db.sql("""
            INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at,leg_id)
            SELECT ?,max(station)+1,?,?,?,?,? FROM journey_event WHERE copy_id=? RETURNING station
            """).params(p.copy,p.returningBook?"RETURN":"RECEIVE",r.city,p.receiver,at,leg,p.copy).query(Integer.class).single();
        if(!p.loan&&r.publisher==p.sender&&p.sender!=p.receiver){
            db.sql("INSERT INTO credit_change VALUES(?,?,1,'PUBLISHER_SENT',?)").params(leg,p.sender,at).update();
            db.sql("UPDATE reader SET credits=credits+1 WHERE id=?").param(p.sender).update();
        }
        return new Receipt(r.no,station);
    }
    record Pending(String no,long publisher,String city,long cycle,long entry,UUID revision,Instant first,Instant tracking){}
}
