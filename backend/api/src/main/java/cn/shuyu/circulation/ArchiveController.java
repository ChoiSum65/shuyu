package cn.shuyu.circulation;

import cn.shuyu.ApiProblem;
import java.security.Principal;
import java.sql.Timestamp;
import java.text.Normalizer;
import java.time.Clock;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/me/books/{no}/archive", "/mp/v1/me/books/{no}/archive"})
public class ArchiveController {
    private final JdbcClient db;
    private final Clock clock;
    private final Circulation circulation;
    private final Eligibility eligibility;
    public ArchiveController(JdbcClient db,Clock clock,Circulation circulation,Eligibility eligibility){
        this.db=db;this.clock=clock;this.circulation=circulation;this.eligibility=eligibility;
    }
    enum Action { UNLIST, RESTORE, ANONYMIZE, DELETE }
    record Command(Action action,String revision,String reason,String detail){}
    record Impact(String revision,List<Action> actions,int queueSize,int records,boolean owner,
        boolean loanOut,boolean pause,boolean waiting,int credits,int after,boolean full){}
    record State(long copy,long actor,long publisher,int active,Impact impact){}
    static final Set<String> REASONS=Set.of("书丢失了","书严重损坏，无法继续阅读","我不再想继续漂流了","其他");
    static String reason(String choice,String detail){
        if(choice==null||!REASONS.contains(choice))throw ApiProblem.invalid("reason","请选择下架原因");
        if(!choice.equals("其他"))return choice;
        String value=detail==null?"":detail.strip();
        var compact=Normalizer.normalize(value,Normalizer.Form.NFKC).replaceAll("(?U)[\\s\\p{Cf}]","");
        if(compact.isEmpty()||value.codePointCount(0,value.length())>100)
            throw ApiProblem.invalid("detail","请填写原因，最多 100 字");
        if(compact.matches("(?i).*(@|https?:|www\\.|[a-z0-9-]+\\.[a-z]{2,}|(?:[0-9][-._()]?){7}|(?:微信号?|扣扣|[+加]微|[+加]v|vx|wx|qq|wechat)[:0-9_a-z-]).*"))
            throw ApiProblem.invalid("detail","请去掉联系方式和网址后再提交");
        return value;
    }

    @GetMapping
    Impact preview(@PathVariable String no,Principal user){return state(no,user).impact;}

    private State state(String no,Principal user){
        var quota=eligibility.of(user.getName());
        return db.sql("""
            SELECT b.*,r.id actor,
              (SELECT count(*) FROM queue_entry WHERE copy_id=b.id AND left_at IS NULL) waiting,
              EXISTS(SELECT FROM queue_entry WHERE reader_id=r.id AND left_at IS NULL) queued,
              (SELECT count(*) FROM book_copy x WHERE x.publisher_id=b.publisher_id
                AND x.public_status NOT IN ('UNLISTED','TREASURED')) active_count,
              (SELECT count(*) FROM journey_event j WHERE j.copy_id=b.id AND j.visible_reader_id=r.id AND j.kind<>'RETURN') records,
              EXISTS(SELECT FROM journey_event j WHERE j.copy_id=b.id AND j.kind='RECEIVE') received,
              EXISTS(SELECT FROM circulation_cycle c WHERE c.copy_id=b.id AND c.closed_at IS NULL) busy,
              EXISTS(SELECT FROM signed_copy WHERE copy_id=b.id AND reader_id=r.id AND erasable) erasable,
              (SELECT actor_id FROM archive_log l WHERE l.book_no=b.book_no AND l.action='UNLIST' ORDER BY l.id DESC LIMIT 1) unlisted_by
            FROM book_copy b CROSS JOIN reader r WHERE b.book_no=? AND r.public_id=?
            """).params(no,user.getName()).query((r,i)->{
                long actor=r.getLong("actor"),owner=r.getLong("publisher_id");
                boolean mine=actor==owner,held=r.getLong("holder_id")==actor;
                String status=r.getString("public_status");
                int active=r.getInt("active_count"),credits=quota.credits();
                var actions=new ArrayList<Action>();
                if(held&&!r.getBoolean("busy")){
                    if(status.equals("DRIFT_READY")||status.equals("DRIFT_READING")||mine&&status.equals("LOAN_READY"))
                        actions.add(Action.UNLIST);
                    if(status.equals("UNLISTED")&&actor==r.getLong("unlisted_by"))actions.add(Action.RESTORE);
                }
                if(r.getBoolean("erasable")){
                    if(r.getBoolean("received"))actions.add(Action.ANONYMIZE);
                    else if(mine&&!r.getBoolean("busy")&&Set.of("UNLISTED","TREASURED").contains(status))
                        actions.add(Action.DELETE);
                }
                boolean pause=mine&&active==1&&actions.contains(Action.UNLIST);
                int after=actions.contains(Action.UNLIST)&&!mine?Math.max(-1,credits-1):credits;
                boolean full=actions.contains(Action.RESTORE)&&!mine&&quota.used()>=2;
                boolean waiting=r.getBoolean("queued");
                String revision=r.getString("archive_revision")+":"+r.getInt("records")+":"+credits+":"+pause+":"+waiting+":"+full;
                return new State(r.getLong("id"),actor,owner,active,new Impact(revision,actions,r.getInt("waiting"),r.getInt("records"),
                    mine,mine&&status.equals("LOAN_OUT"),pause,waiting,credits,after,full));
            }).optional().orElseThrow(()->new ApiProblem(404,"BOOK_NOT_FOUND","","找不到这一册书"));
    }

    @PostMapping @Transactional @ResponseStatus(HttpStatus.NO_CONTENT)
    void apply(@PathVariable String no,Principal user,@RequestBody Command cmd){
        // Lock both accounts in receipt order, then the copy. Last-copy decisions
        // must serialize with publishing and other holders' exits.
        db.sql("""
            SELECT id FROM reader WHERE public_id=? OR id=(SELECT publisher_id FROM book_copy WHERE book_no=?)
            ORDER BY id FOR UPDATE
            """).params(user.getName(),no).query(Long.class).list();
        circulation.lock(no);
        var s=state(no,user);
        var p=s.impact;
        if(cmd.action==null||!p.actions.contains(cmd.action)||!p.revision.equals(cmd.revision))
            throw Circulation.conflict("ARCHIVE_CHANGED","状态已更新，请重新确认");
        var at=Timestamp.from(clock.instant());
        int delta=0,active=s.active;
        switch(cmd.action){
            case UNLIST -> {
                String why=reason(cmd.reason,cmd.detail);
                db.sql("UPDATE queue_entry SET left_at=?,left_reason='UNLISTED' WHERE copy_id=? AND left_at IS NULL")
                    .params(at,s.copy).update();
                db.sql("UPDATE book_copy SET public_status='UNLISTED',updated_at=?,exit_reason=? WHERE id=?")
                    .params(at,why,s.copy).update();
                db.sql("UPDATE reading_segment SET ended_at=? WHERE copy_id=? AND ended_at IS NULL").params(at,s.copy).update();
                delta=p.after-p.credits;
                if(delta!=0)db.sql("UPDATE reader SET credits=credits+? WHERE id=?").params(delta,s.actor).update();
                if(p.pause)db.sql("UPDATE reader SET queue_paused_at=?,grace_processed_at=NULL WHERE id=?").params(at,s.actor).update();
                active--;
            }
            case RESTORE -> {
                if(p.full)throw Circulation.conflict("FULL","想读名额已满，请先释放一个名额再重新上架");
                db.sql("UPDATE book_copy SET public_status=mode||'_READY',updated_at=?,exit_reason='' WHERE id=?")
                    .params(at,s.copy).update();
                db.sql("UPDATE reader SET queue_paused_at=NULL,grace_processed_at=NULL WHERE id=?").param(s.publisher).update();
                db.sql("""
                    UPDATE reading_segment SET ended_at=NULL WHERE copy_id=?
                    AND station=(SELECT max(station) FROM journey_event WHERE copy_id=?)
                    """).params(s.copy,s.copy).update();
                active++;
            }
            case ANONYMIZE -> anonymize(s);
            case DELETE -> { /* Record the retired request before removing the copy. */ }
        }
        db.sql("""
            INSERT INTO archive_log(book_no,actor_id,publisher_id,action,occurred_at,active_before,active_after,credit_delta,paused,request_id)
            SELECT book_no,?,publisher_id,?,?,?,?,?,?,CASE WHEN ? THEN request_id END FROM book_copy WHERE id=?
            """).params(s.actor,cmd.action.name(),at,s.active,active,delta,p.pause,cmd.action==Action.DELETE,s.copy).update();
        if(cmd.action==Action.DELETE)deleteCopy(s.copy);
    }

    private void anonymize(State s){
        db.sql("UPDATE journey_event SET visible_reader_id=NULL WHERE copy_id=? AND visible_reader_id=?")
            .params(s.copy,s.actor).update();
        db.sql("""
            UPDATE circulation_cycle c SET sender_hidden=sender_hidden OR sender_id=?,
              recipient_hidden=recipient_hidden OR q.reader_id=?
            FROM queue_entry q WHERE c.selected_entry=q.id AND c.copy_id=? AND ? IN (sender_id,q.reader_id)
            """).params(s.actor,s.actor,s.copy,s.actor).update();
        db.sql("DELETE FROM bookmark WHERE copy_id=? AND reader_id=?").params(s.copy,s.actor).update();
        db.sql("DELETE FROM journey_seen WHERE copy_id=? AND reader_id=?").params(s.copy,s.actor).update();
        db.sql("UPDATE book_copy SET archive_revision=gen_random_uuid() WHERE id=?").param(s.copy).update();
    }

    private void deleteCopy(long copy){
        // Only never-received, closed cycles are eligible. A delivery would
        // violate the FK on transfer_leg and abort this entire transaction.
        db.sql("UPDATE media_asset SET retired=true WHERE id IN (SELECT asset_id FROM copy_photo WHERE copy_id=?)").param(copy).update();
        for(String table:List.of("wait_message","return_address_version","transfer_leg"))
            db.sql("DELETE FROM "+table+" WHERE cycle_id IN (SELECT id FROM circulation_cycle WHERE copy_id=?)").param(copy).update();
        for(String table:List.of("circulation_cycle","queue_entry","bookmark","journey_event"))
            db.sql("DELETE FROM "+table+" WHERE copy_id=?").param(copy).update();
        db.sql("DELETE FROM book_copy WHERE id=?").param(copy).update();
    }
}
