package cn.shuyu.circulation;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.time.*;
import static java.sql.Timestamp.from;
import java.util.UUID;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.filter.OncePerRequestFilter;

@Service
public class Deadlines {
    private final JdbcClient db;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final Receipts receipts;
    private final cn.shuyu.Operations operations;
    public Deadlines(cn.shuyu.Operations operations,JdbcClient db,Clock clock,TransactionTemplate tx,Receipts receipts){this.operations=operations;this.receipts=receipts;this.db=db;this.clock=clock;this.tx=tx;}
    record Due(long id,boolean grace,Instant at,UUID leg){}
    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(cron="0 0 * * * *")
    public void scan(){
        boolean ok=false;
        try { ok=reconcile(false); }
        catch(RuntimeException e) {
            LoggerFactory.getLogger(Deadlines.class).error("Scan retry {} {}",UUID.randomUUID(),e.getClass().getSimpleName());
        } finally { operations.scanned(ok); }
    }
    public boolean reconcile(boolean interactive){
        boolean success=true;
        var now=clock.instant();
        var due=db.sql("""
            SELECT id,false AS grace,invited_at+interval '48 hours' AS at_time,null::uuid AS leg FROM circulation_cycle
            WHERE closed_at IS NULL AND accepted_at IS NULL AND invited_at<=?
            UNION ALL
            SELECT id,true,queue_paused_at+interval '168 hours',null::uuid FROM reader
            WHERE grace_processed_at IS NULL AND queue_paused_at<=?
            UNION ALL
            SELECT c.id,false,d.delivered_at+interval '360 hours',d.leg_id
              FROM delivery d JOIN transfer_leg l USING(leg_id) JOIN circulation_cycle c ON c.id=l.cycle_id
              WHERE d.confirmed_at IS NULL AND c.closed_at IS NULL AND d.delivered_at<=?
            ORDER BY at_time,grace DESC,id
            """).params(from(now.minus(Duration.ofHours(48))),from(now.minus(Duration.ofDays(7))),from(now.minus(Duration.ofHours(360))))
            .query((r,i)->new Due(r.getLong(1),r.getBoolean(2),r.getTimestamp(3).toInstant(),r.getObject(4,UUID.class))).list();
        for(var event:due){
            try{tx.executeWithoutResult(status->{if(event.leg!=null)receipts.confirm(event.leg,null,null);else if(event.grace)grace(event);else expire(event);});}
            catch(RuntimeException e){
                LoggerFactory.getLogger(Deadlines.class).error("Deadline retry {} {}",UUID.randomUUID(),e.getClass().getSimpleName());
                success=false;
                if(interactive)throw e;
            }
        }
        return success;
    }
    private void expire(Due due){
        var copies=db.sql("""
            SELECT b.id FROM book_copy b JOIN circulation_cycle c ON c.copy_id=b.id
            WHERE c.id=? FOR UPDATE OF b
            """).param(due.id).query(Long.class).optional();
        if(copies.isEmpty())return;
        var selected=db.sql("""
            UPDATE circulation_cycle SET closed_at=?,close_reason='EXPIRED'
            WHERE id=? AND closed_at IS NULL AND accepted_at IS NULL AND invited_at+interval '48 hours'=?
            RETURNING selected_entry
            """).params(from(due.at),due.id,from(due.at)).query(Long.class).optional();
        if(selected.isEmpty())return;
        db.sql("UPDATE queue_entry SET left_at=?,left_reason='EXPIRED' WHERE id=? AND left_at IS NULL")
            .params(from(due.at),selected.get()).update();
        restore(due.id);
    }
    void restore(long cycle){
        db.sql("""
            UPDATE book_copy b SET public_status=c.prior_status FROM circulation_cycle c
            WHERE b.id=c.copy_id AND c.id=? AND b.public_status IN ('DRIFT_TRANSIT','LOAN_OUT')
            """).param(cycle).update();
    }
    private void grace(Due due){
        var changed=db.sql("""
            UPDATE reader SET grace_processed_at=? WHERE id=? AND grace_processed_at IS NULL
              AND queue_paused_at+interval '168 hours'=?
            """).params(from(due.at),due.id,from(due.at)).update();
        if(changed==0)return;
        db.sql("""
            UPDATE queue_entry q SET left_at=?,left_reason='GRACE'
            WHERE q.reader_id=? AND q.left_at IS NULL AND q.joined_at<=?
              AND EXISTS (SELECT FROM queue_entry head WHERE head.copy_id=q.copy_id AND head.left_at IS NULL
                          AND (head.joined_at,head.id)<(q.joined_at,q.id))
              AND NOT EXISTS (SELECT FROM circulation_cycle c WHERE c.selected_entry=q.id AND c.closed_at IS NULL)
            """).params(from(due.at),due.id,from(due.at)).update();
    }
}

@Component
class DeadlineCheck extends OncePerRequestFilter {
    private final Deadlines deadlines;
    DeadlineCheck(Deadlines deadlines){this.deadlines=deadlines;}
    @Override protected boolean shouldNotFilter(HttpServletRequest request){
        return !request.getRequestURI().matches("/(api|mp)/v1/(books|legs|cycles|me|home|cities|readers)(/.*)?");
    }
    @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain)
        throws IOException,ServletException {
        // Committed separately so rejecting an expired submission never rolls back the timeout.
        deadlines.reconcile(true);
        chain.doFilter(req,res);
    }
}
