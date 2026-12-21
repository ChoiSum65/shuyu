package cn.shuyu.circulation;

import cn.shuyu.ApiProblem;
import java.security.Principal;
import java.time.*;
import java.util.*;
import static java.sql.Timestamp.from;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
public class Circulation {
    private final JdbcClient db;
    private final Eligibility eligibility;
    private final Deadlines deadlines;
    private final Clock clock;
    public Circulation(JdbcClient db, Eligibility eligibility, Deadlines deadlines, Clock clock){
        this.db=db;this.eligibility=eligibility;this.deadlines=deadlines;this.clock=clock;
    }
    record Copy(long id,String mode,String status,long holder,long publisher,boolean attributed){}
    public record Person(String publicId,String name,int avatar){}
    record Candidate(UUID entryId,int position,int total,Person reader,long revision){}
    record Invite(UUID entryId,int position,long revision,UUID addressId){}
    public record Snapshot(String name,String phone,String province,String city,String district,String detail){}
    public record Transfer(String cycleId,String bookNo,String phase,boolean sending,Person sender,Person recipient,
                    Instant respondBy,Instant dispatchBy,Instant serverTime,String block,Instant graceUntil,
                    Snapshot outbound,Snapshot returnAddress,UUID legId,Shipping.Delivery delivery,boolean waiting,
                    boolean owner,UUID addressVersion,List<TrailController.Message> changes){}
    record Cycle(long id,long copyId,String no,String mode,long sender,long recipient,long entry,Instant invited,
                 Instant accepted,UUID legId,boolean borrowed,UUID returnLeg){
        boolean returning(){return returnLeg!=null;}
        UUID currentLeg(){return borrowed?returnLeg:legId;}
    }
    record Position(int position){}
    static ApiProblem conflict(String code,String message){return new ApiProblem(409,code,"",message);}
    static ApiProblem changed(){return conflict("PHASE_CHANGED","传递状态已更新，请查看最新进度");}
    static ApiProblem reordered(){return conflict("QUEUE_CHANGED","排队顺序已变，请重新选择");}
    static ApiProblem denied(){return new ApiProblem(403,"NOT_PARTICIPANT","","你无权办理本次交接");}
    static ApiProblem expired(){return conflict("INVITATION_EXPIRED","本次邀请已过期");}
    long actor(Principal who){
        return db.sql("SELECT id FROM reader WHERE public_id=? FOR UPDATE").param(who.getName()).query(Long.class).single();
    }
    private Person person(long id){
        return db.sql("SELECT public_id,display_name AS name,avatar FROM reader WHERE id=?")
            .param(id).query(Person.class).single();
    }
    Copy lock(String no){
        return db.sql("""
            SELECT b.id,mode,public_status AS status,holder_id AS holder,publisher_id AS publisher,
                EXISTS(SELECT FROM journey_event j WHERE j.copy_id=b.id AND j.kind='PUBLISH'
                    AND j.visible_reader_id=b.publisher_id) AS attributed
            FROM book_copy b WHERE book_no=? FOR UPDATE
            """).param(no).query(Copy.class).optional()
            .orElseThrow(()->new ApiProblem(404,"BOOK_NOT_FOUND","","找不到这一册书"));
    }
    private void check(Principal actor,boolean accepting){
        String block=eligibility.of(actor.getName()).block(accepting);
        if(!block.isEmpty())throw conflict(block,switch(block){
            case "FIRST_BOOK" -> "先放出一本书，再来申请阅读";
            case "PAUSED" -> "排队资格已暂停，请先放一本书或恢复流转";
            case "NEGATIVE" -> "珍藏资格为负，暂时不能申请或接受新书";
            default -> "想读名额已满";
        });
    }
    Position join(String no,Principal user){
        long reader=actor(user);
        var b=lock(no);
        var existing=db.sql("""
            SELECT pos FROM (SELECT reader_id,row_number() OVER(ORDER BY joined_at,id) pos
            FROM queue_entry WHERE copy_id=? AND left_at IS NULL) q WHERE reader_id=?
            """).params(b.id,reader).query(Integer.class).optional();
        if(existing.isPresent())return new Position(existing.get());
        check(user,false);
        if(b.holder==reader||b.publisher==reader&&(b.attributed||b.mode.equals("LOAN")))
            throw conflict("OWN_COPY","不能排自己放出或正在持有的书");
        if(Set.of("TREASURED","UNLISTED").contains(b.status))throw conflict("COPY_UNAVAILABLE","这本书的旅程已结束");
        db.sql("INSERT INTO queue_entry(copy_id,reader_id,joined_at) VALUES(?,?,?)")
            .params(b.id,reader,from(clock.instant())).update();
        return new Position(db.sql("SELECT count(*) FROM queue_entry WHERE copy_id=? AND left_at IS NULL")
            .param(b.id).query(Integer.class).single());
    }
    void leave(String no,UUID entry,Principal user){
        long reader=actor(user);
        var b=lock(no);
        if(db.sql("""
            UPDATE queue_entry q SET left_at=?,left_reason='LEFT' WHERE copy_id=? AND reader_id=? AND entry_ref=?
              AND left_at IS NULL AND NOT EXISTS(SELECT FROM circulation_cycle c WHERE c.selected_entry=q.id AND c.closed_at IS NULL)
            """).params(from(clock.instant()),b.id,reader,entry).update()!=1)throw changed();
    }
    private Copy ready(String no,long who){
        var b=lock(no);
        if(b.holder!=who||b.mode.equals("LOAN")&&b.publisher!=who)throw denied();
        if(!b.status.equals(b.mode+"_READY")||db.sql("SELECT EXISTS(SELECT FROM circulation_cycle WHERE copy_id=? AND closed_at IS NULL)")
            .param(b.id).query(Boolean.class).single())throw changed();
        return b;
    }
    private static final String QUEUE="""
        WITH queue AS (
          SELECT q.id,q.entry_ref,q.reader_id,row_number() OVER(ORDER BY q.joined_at,q.id) pos,count(*) OVER() total
          FROM queue_entry q WHERE q.copy_id=:copy AND q.left_at IS NULL
        )
        """;
    private long revision(long copy){
        return db.sql("SELECT count(*) FROM circulation_cycle WHERE copy_id=?").param(copy).query(Long.class).single();
    }
    Optional<Candidate> candidate(String no,UUID after,int previous,Principal user){
        var b=ready(no,actor(user));
        long rev=revision(b.id);
        // Only the next cursor is issued. A numeric position alone cannot select a recipient.
        var result=db.sql(QUEUE+"""
            SELECT q.entry_ref,q.pos,q.total,r.public_id,r.display_name,r.avatar
            FROM queue q JOIN reader r ON r.id=q.reader_id
            WHERE q.pos=1+
            """+(after==null?"0":"(SELECT pos FROM queue WHERE entry_ref=:cursor AND pos=:previous)"))
            .param("copy",b.id);
        if(after!=null)result=result.param("cursor",after).param("previous",previous);
        var found=result.query((r,i)->new Candidate(r.getObject(1,UUID.class),r.getInt(2),r.getInt(3),
            new Person(r.getString(4),r.getString(5),r.getInt(6)),rev)).optional();
        if(after!=null&&found.isEmpty())throw reordered();
        return found;
    }
    Transfer invite(String no,Invite input,Principal user){
        long sender=actor(user);
        var b=ready(no,sender);
        if(input.entryId==null||input.position<1||input.revision!=revision(b.id))throw reordered();
        long entry=db.sql(QUEUE+"SELECT id FROM queue WHERE entry_ref=:entry AND pos=:position")
            .param("copy",b.id).param("entry",input.entryId).param("position",input.position)
            .query(Long.class).optional().orElseThrow(Circulation::reordered);
        String ref="cy_"+UUID.randomUUID();
        var now=clock.instant();
        long id=db.sql("""
            INSERT INTO circulation_cycle(cycle_ref,copy_id,selected_entry,invited_at,sender_id,prior_status)
            VALUES(?,?,?,?,?,?) RETURNING id
            """).params(ref,b.id,entry,from(now),sender,b.status).query(Long.class).single();
        boolean loan=b.mode.equals("LOAN");
        if(loan){
            capture(id,"RETURN",input.addressId,sender,now);
            saveVersion(id);
        }
        db.sql("UPDATE book_copy SET public_status=? WHERE id=?").params(loan?"LOAN_OUT":"DRIFT_TRANSIT",b.id).update();
        return view(ref,user);
    }
    private void capture(long id,String purpose,UUID address,long owner,Instant time){
        if(address==null||db.sql("""
            INSERT INTO cycle_address(cycle_id,purpose,captured_at,name,phone,province,city,district,detail)
            SELECT ?,?,?,name,phone,province,city,district,detail FROM address WHERE id=? AND owner_id=?
            ON CONFLICT(cycle_id,purpose) DO UPDATE SET captured_at=excluded.captured_at,name=excluded.name,phone=excluded.phone,
              province=excluded.province,city=excluded.city,district=excluded.district,detail=excluded.detail
            """).params(id,purpose,from(time),address,owner).update()!=1)
            throw ApiProblem.invalid("addressId",purpose.equals("RETURN")?"请先选择归还地址":"请先选择收件地址");
    }
    private void saveVersion(long cycle){
        db.sql("""
            INSERT INTO return_address_version(cycle_id,captured_at,name,phone,province,city,district,detail,recipient_id,reroute)
            SELECT a.cycle_id,a.captured_at,a.name,a.phone,a.province,a.city,a.district,a.detail,
              CASE WHEN h.borrowed_at IS NOT NULL THEN h.borrower_id END,
              EXISTS(SELECT FROM delivery d WHERE d.leg_id=h.return_leg AND d.method='EXPRESS')
            FROM cycle_address a JOIN active_handoff h ON h.id=a.cycle_id WHERE a.cycle_id=? AND a.purpose='RETURN'
            """).param(cycle).update();
    }
    UUID version(long id){
        return db.sql("SELECT id FROM return_address_version WHERE cycle_id=? ORDER BY sequence_no DESC LIMIT 1")
            .param(id).query(UUID.class).optional().orElse(null);
    }
    private Snapshot snapshot(long id,String purpose){
        return db.sql("SELECT name,phone,province,city,district,detail FROM cycle_address WHERE cycle_id=? AND purpose=?")
            .params(id,purpose).query(Snapshot.class).optional().orElse(null);
    }
    Cycle require(String ref,long who){
        var no=db.sql("""
            SELECT b.book_no FROM circulation_cycle c JOIN book_copy b ON c.copy_id=b.id
            JOIN queue_entry q ON q.id=c.selected_entry WHERE c.cycle_ref=? AND ? IN(c.sender_id,q.reader_id)
            """).params(ref,who).query(String.class).optional().orElseThrow(Circulation::denied);
        var b=lock(no);
        var c=db.sql("""
            SELECT c.id,c.sender_id,q.reader_id,q.id,c.invited_at,c.accepted_at,c.close_reason,c.leg_id,
                q.left_at,c.closed_at,c.borrowed_at,back.leg_id FROM circulation_cycle c JOIN queue_entry q ON q.id=c.selected_entry
            LEFT JOIN transfer_leg back ON back.cycle_id=c.id AND back.returning_book
            WHERE c.cycle_ref=? FOR UPDATE OF c
            """).param(ref).query((r,i)->{
                if("EXPIRED".equals(r.getString(7)))throw expired();
                boolean borrowed=r.getTimestamp(11)!=null;
                if((!borrowed&&r.getTimestamp(9)!=null)||r.getTimestamp(10)!=null||b.holder!=r.getLong(borrowed?3:2)
                    ||!Set.of("DRIFT_TRANSIT","LOAN_OUT").contains(b.status))throw changed();
                var accepted=r.getTimestamp(6);
                return new Cycle(r.getLong(1),b.id,no,b.mode,r.getLong(2),r.getLong(3),r.getLong(4),
                    r.getTimestamp(5).toInstant(),accepted==null?null:accepted.toInstant(),r.getObject(8,UUID.class),borrowed,r.getObject(12,UUID.class));
            }).single();
        if(c.accepted==null&&!clock.instant().isBefore(c.invited.plus(Duration.ofHours(48))))throw expired();
        return c;
    }
    Transfer view(String ref,Principal user){
        long who=actor(user);
        var c=require(ref,who);
        boolean owner=c.mode.equals("LOAN")&&who==c.sender;
        boolean back=c.returning(),invited=c.accepted==null;
        boolean sending=who==(back?c.recipient:c.sender);
        boolean showReturn=owner||c.borrowed;
        var quota=eligibility.of(user.getName());
        var delivery=Shipping.load(db,c.currentLeg());
        boolean waiting=!c.borrowed&&db.sql("SELECT EXISTS(SELECT FROM wait_message WHERE cycle_id=?)").param(c.id).query(Boolean.class).single();
        String phase=back?(delivery==null?"AWAITING_RETURN":"RETURN_IN_TRANSIT"):c.borrowed?"ON_LOAN":
            delivery!=null?"IN_TRANSIT":invited?"INVITED":"AWAITING_DISPATCH";
        return new Transfer(ref,c.no,phase,sending,person(back?c.recipient:c.sender),person(back?c.sender:c.recipient),
            invited?c.invited.plus(Duration.ofHours(48)):null,invited||c.borrowed?null:c.accepted.plus(Duration.ofHours(120)),
            clock.instant(),!sending&&invited?quota.block(true):"",quota.graceUntil(),
            invited||c.borrowed?null:snapshot(c.id,"OUTBOUND"),showReturn?snapshot(c.id,"RETURN"):null,
            c.currentLeg(),delivery,waiting,owner,showReturn?version(c.id):null,
            c.borrowed&&!owner?TrailController.inbox(db,user.getName(),c.id):List.of());
    }
    Transfer accept(String ref,UUID address,Principal user){
        long who=actor(user);
        var c=require(ref,who);
        if(who!=c.recipient)throw denied();
        if(c.accepted!=null)throw changed();
        check(user,true);
        var now=clock.instant();
        if(!now.isBefore(c.invited.plus(Duration.ofHours(48))))throw expired();
        capture(c.id,"OUTBOUND",address,who,now);
        db.sql("UPDATE circulation_cycle SET accepted_at=?,leg_id=gen_random_uuid() WHERE id=?").params(from(now),c.id).update();
        db.sql("INSERT INTO transfer_leg SELECT leg_id,id,false,accepted_at FROM circulation_cycle WHERE id=?").param(c.id).update();
        return view(ref,user);
    }
    Transfer changeReturn(String ref,UUID address,Principal user){
        long who=actor(user);
        var c=require(ref,who);
        if(who!=c.sender||!c.mode.equals("LOAN"))throw denied();
        var previous=snapshot(c.id,"RETURN");
        capture(c.id,"RETURN",address,who,clock.instant());
        if(!Objects.equals(previous,snapshot(c.id,"RETURN")))saveVersion(c.id);
        return view(ref,user);
    }
    Transfer startReturn(String ref,Principal user){
        long who=actor(user);
        var c=require(ref,who);
        if(c.recipient!=who||!c.mode.equals("LOAN"))throw denied();
        if(!c.borrowed||c.returning())throw changed();
        if(version(c.id)==null)throw conflict("ADDRESS_MISSING","请等待原主补充归还地址");
        var at=from(clock.instant());
        db.sql("INSERT INTO transfer_leg(cycle_id,returning_book,opened_at) VALUES(?,true,?)").params(c.id,at).update();
        db.sql("UPDATE reading_segment SET finished_at=? WHERE copy_id=? AND ended_at IS NULL").params(at,c.copyId).update();
        return view(ref,user);
    }
    void close(String ref,boolean withdraw,Principal user){
        long who=actor(user);
        var c=require(ref,who);
        if(who!=(withdraw?c.sender:c.recipient))throw denied();
        if(!withdraw&&c.accepted!=null||Shipping.load(db,c.legId)!=null)throw changed();
        end(c,withdraw?"WITHDRAWN":"DECLINED",!withdraw);
    }
    void end(Cycle c,String reason,boolean remove){
        var now=from(clock.instant());
        db.sql("UPDATE circulation_cycle SET closed_at=?,close_reason=? WHERE id=?")
            .params(now,reason,c.id).update();
        if(remove)db.sql("UPDATE queue_entry SET left_at=?,left_reason=? WHERE id=?")
            .params(now,reason,c.entry).update();
        deadlines.restore(c.id);
    }
}
