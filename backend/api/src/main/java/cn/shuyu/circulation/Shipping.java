package cn.shuyu.circulation;

import java.time.*;
import java.security.Principal;
import java.util.*;
import static java.sql.Timestamp.from;
import static cn.shuyu.circulation.Circulation.*;
import cn.shuyu.ApiProblem;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class Shipping {
    private final JdbcClient db;
    private final Circulation service;
    private final Clock clock;
    Shipping(JdbcClient db,Circulation service,Clock clock){this.db=db;this.service=service;this.clock=clock;}
    public record Input(String method,String tracking,UUID revision,UUID addressVersion){}
    public record Delivery(String method,String tracking,UUID revision,Instant deliveredAt,Instant manualAt,Instant autoAt){}
    static Delivery load(JdbcClient db,UUID leg){
        if(leg==null)return null;
        return db.sql("SELECT * FROM delivery WHERE leg_id=?").param(leg).query((r,i)->{
            var first=r.getTimestamp("delivered_at").toInstant();
            var tracking=r.getTimestamp("tracking_entered_at");
            return new Delivery(r.getString("method"),r.getString("tracking"),r.getObject("revision",UUID.class),first,
                Receipts.manualAt(first,tracking==null?null:tracking.toInstant()),Receipts.autoAt(first));
        }).optional().orElse(null);
    }
    static String normalize(String raw){
        String value=raw==null?"":raw.strip();
        if(!value.matches("[a-zA-Z0-9]{8,22}"))throw ApiProblem.invalid("tracking","请填写 8–22 位字母或数字组成的快递单号");
        return value.toUpperCase(Locale.ROOT);
    }
    Transfer submit(UUID leg,Input input,boolean editing,Principal user){
        long actor=service.actor(user);
        var ref=db.sql("SELECT cycle_ref FROM circulation_cycle c JOIN transfer_leg l ON l.cycle_id=c.id WHERE l.leg_id=?").param(leg).query(String.class).optional().orElseThrow(Circulation::denied);
        var c=service.require(ref,actor);
        if(!leg.equals(c.currentLeg()))throw changed();
        if(actor!=(c.returning()?c.recipient():c.sender()))throw denied();
        if(c.returning()&&!editing&&!Objects.equals(service.version(c.id()),input.addressVersion))
            throw conflict("ADDRESS_CHANGED","归还地址已更新，请核对后再寄回");
        var old=load(db,leg);
        var now=clock.instant();
        if(editing!=(old!=null)||editing&&(!old.revision.equals(input.revision)||!now.isBefore(old.autoAt)))throw changed();
        boolean express="EXPRESS".equals(input.method);
        if(!express&&!"IN_PERSON".equals(input.method))throw ApiProblem.invalid("method","请选择交付方式");
        var number=express?normalize(input.tracking):null;
        if(old!=null&&Objects.equals(number,old.tracking))return service.view(ref,user);
        if(express&&db.sql("INSERT INTO tracking_history VALUES(?,?,?) ON CONFLICT DO NOTHING")
            .params(number,leg,from(now)).update()!=1)throw conflict("TRACKING_USED","该单号已被使用，请检查");
        db.sql("""
            INSERT INTO delivery(leg_id,method,tracking,delivered_at,tracking_entered_at) VALUES(?,?,?,?,?)
            ON CONFLICT(leg_id) DO UPDATE SET method=excluded.method,tracking=excluded.tracking,
                 tracking_entered_at=excluded.tracking_entered_at,revision=gen_random_uuid()
            """).params(leg,input.method,number,from(now),express?from(now):null).update();
        return service.view(ref,user);
    }
    void overdue(String ref,boolean exit,Principal user){
        long actor=service.actor(user);
        var c=service.require(ref,actor);
        if(actor!=c.recipient())throw denied();
        var now=clock.instant();
        if(c.accepted()==null||now.isBefore(c.accepted().plus(Duration.ofHours(120)))||load(db,c.legId())!=null)throw changed();
        if(exit)service.end(c,"EXITED",true);
        else db.sql("INSERT INTO wait_message(cycle_id,recipient_id,created_at) VALUES(?,?,?) ON CONFLICT(cycle_id) DO NOTHING")
            .params(c.id(),c.sender(),from(now)).update();
    }
    void finish(String no,int station,Principal user){
        long actor=service.actor(user);
        var b=service.lock(no);
        if(actor!=b.holder())throw denied();
        if(!b.status().equals("DRIFT_READING")||db.sql("""
            UPDATE reading_segment SET finished_at=? WHERE copy_id=? AND station=? AND ended_at IS NULL AND finished_at IS NULL
            """).params(from(clock.instant()),b.id(),station).update()!=1)throw changed();
        db.sql("UPDATE book_copy SET public_status='DRIFT_READY',updated_at=? WHERE id=?").params(from(clock.instant()),b.id()).update();
    }
}
