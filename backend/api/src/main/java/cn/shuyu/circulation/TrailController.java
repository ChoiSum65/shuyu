package cn.shuyu.circulation;

import cn.shuyu.ApiProblem;
import java.security.Principal;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/me", "/mp/v1/me"})
public class TrailController {
    private final JdbcClient db;
    TrailController(JdbcClient db){this.db=db;}
    public record Past(String bookNo,int mine,int station,Instant receivedAt,Instant latestAt,boolean unseen,String updateLabel,int days,Instant exitedAt){}
    public List<Past> history(String id){
        return db.sql("""
            SELECT b.book_no,h.mine,h.station,h.received_at,h.latest_at,h.unseen,h.update_label,h.days,h.exited_at
            FROM past_activity h JOIN reader r ON r.id=h.reader_id JOIN book_copy b ON b.id=h.copy_id
            WHERE r.public_id=? ORDER BY h.latest_at DESC,h.received_at DESC,b.book_no
            """).param(id).query(Past.class).list();
    }
    @GetMapping("/books/{no}/history")
    Past one(@PathVariable String no,Principal user){
        return history(user.getName()).stream().filter(h->h.bookNo.equals(no)).findFirst()
            .orElseThrow(()->new ApiProblem(404,"NO_HISTORY","","没有这本书的接力记录"));
    }
    record Seen(int station,Instant exitedAt){}
    @PutMapping("/history/{no}/seen") @ResponseStatus(HttpStatus.NO_CONTENT)
    void seen(@PathVariable String no,@RequestBody Seen progress,Principal user){
        int count=db.sql("""
            INSERT INTO journey_seen(reader_id,copy_id,station,exit_seen_at)
            SELECT r.id,b.id,?,CASE WHEN h.exited_at=? AND h.station=? THEN h.exited_at END FROM past_activity h JOIN reader r ON r.id=h.reader_id
            JOIN book_copy b ON b.id=h.copy_id
            WHERE r.public_id=? AND b.book_no=? AND ? BETWEEN h.mine+1 AND h.station
            ON CONFLICT(reader_id,copy_id) DO UPDATE SET station=greatest(journey_seen.station,excluded.station),
               exit_seen_at=greatest(journey_seen.exit_seen_at,excluded.exit_seen_at)
            """).params(progress.station,progress.exitedAt==null?null:java.sql.Timestamp.from(progress.exitedAt),
                progress.station,user.getName(),no,progress.station).update();
        if(count==0)throw Circulation.changed();
    }
    public int unread(String id){
        return db.sql("SELECT count(*) FROM reader_inbox w JOIN reader r ON r.id=w.recipient_id WHERE r.public_id=? AND read_at IS NULL")
            .param(id).query(Integer.class).single();
    }
    public record Message(UUID id,String bookNo,String title,String sender,String cycleId,Instant createdAt,
                   boolean unread,boolean important,boolean reroute,Circulation.Snapshot address){}
    static List<Message> inbox(JdbcClient db,String id,Long cycle){
        var query=db.sql("""
            SELECT w.id,b.book_no,b.title,
              CASE WHEN (w.important AND c.sender_hidden) OR (NOT w.important AND c.recipient_hidden)
                   THEN '某位读者' ELSE person.display_name END,
              CASE WHEN c.closed_at IS NULL THEN c.cycle_ref END,w.created_at,w.read_at IS NULL,w.important,w.reroute,
              v.name,v.phone,v.province,v.city,v.district,v.detail
            FROM reader_inbox w JOIN circulation_cycle c ON w.cycle_id=c.id JOIN book_copy b ON c.copy_id=b.id
            JOIN reader person ON person.id=w.author_id JOIN reader r ON r.id=w.recipient_id
            LEFT JOIN return_address_version v ON v.id=w.id AND w.important AND c.closed_at IS NULL AND c.borrowed_at IS NOT NULL
            WHERE r.public_id=:reader
            """+(cycle==null?"":" AND w.cycle_id=:cycle AND w.important ")+
            " ORDER BY w.created_at DESC,w.sequence_no DESC,w.id").param("reader",id);
        if(cycle!=null)query=query.param("cycle",cycle);
        return query.query((r,i)->new Message(r.getObject(1,UUID.class),r.getString(2),r.getString(3),r.getString(4),r.getString(5),
            r.getTimestamp(6).toInstant(),r.getBoolean(7),r.getBoolean(8),r.getBoolean(9),
            r.getString(10)==null?null:new Circulation.Snapshot(r.getString(10),r.getString(11),r.getString(12),
                r.getString(13),r.getString(14),r.getString(15)))).list();
    }
    @GetMapping("/messages")
    List<Message> messages(Principal user){return inbox(db,user.getName(),null);}
    @PostMapping("/messages/{id}/acknowledge") @ResponseStatus(HttpStatus.NO_CONTENT)
    void acknowledge(@PathVariable UUID id,Principal user){
        if(db.sql("""
            UPDATE return_address_version v SET acknowledged_at=coalesce(acknowledged_at,now()) FROM reader r
            WHERE r.id=v.recipient_id AND r.public_id=? AND v.id=?
            """).params(user.getName(),id).update()==0)throw new ApiProblem(404,"MESSAGE_MISSING","","消息已移除");
    }
    @PostMapping("/messages/{id}/read") @ResponseStatus(HttpStatus.NO_CONTENT)
    void open(@PathVariable UUID id,Principal user){
        if(db.sql("""
            UPDATE wait_message m SET read_at=coalesce(read_at,now()) FROM reader r
            WHERE r.id=m.recipient_id AND r.public_id=? AND m.id=?
            """).params(user.getName(),id).update()==0)throw new ApiProblem(404,"MESSAGE_MISSING","","消息已移除");
    }
    @PostMapping("/messages/read-ordinary") @ResponseStatus(HttpStatus.NO_CONTENT)
    void all(Principal user){
        db.sql("""
            UPDATE wait_message m SET read_at=now() FROM reader r WHERE r.id=m.recipient_id AND r.public_id=? AND read_at IS NULL
            """).param(user.getName()).update();
    }
}
