package cn.shuyu;

import io.micrometer.core.instrument.MeterRegistry;
import java.nio.file.*;
import java.time.*;
import java.util.concurrent.atomic.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

@Component
public class Operations {
    private final AtomicLong lastSuccess = new AtomicLong();
    private final AtomicInteger failures = new AtomicInteger();
    private final Clock clock;
    private final JdbcClient db;
    private final Path marker;
    public Operations(MeterRegistry meters, Clock clock, JdbcClient db,
                      @Value("${SHUYU_BACKUP_MARKER:}") String file) {
        this.clock=clock;
        this.db=db;
        marker=file.isBlank()?null:Path.of(file);
        meters.gauge("shuyu.scan.success.epoch",lastSuccess);
        meters.gauge("shuyu.scan.failures.consecutive",failures);
        meters.gauge("shuyu.scan.pending",this,o->o.backlog("count(*)"));
        meters.gauge("shuyu.scan.overdue.seconds",this,o->o.backlog("coalesce(extract(epoch from now()-min(due)),0)"));
        meters.gauge("shuyu.backup.age.seconds",this,Operations::age);
    }
    public void scanned(boolean ok) {
        if (ok) {
            lastSuccess.set(clock.instant().getEpochSecond());
            failures.set(0);
        } else failures.incrementAndGet();
    }
    private double age() {
        try {
            if (marker!=null && Files.isRegularFile(marker))
                return Duration.between(Files.getLastModifiedTime(marker).toInstant(),clock.instant()).toSeconds();
        } catch (java.io.IOException ignored) { }
        return -1;
    }
    private double backlog(String aggregate) {
        return db.sql("select "+aggregate+"""
             from (
              select invited_at+interval '48 hours' as due from circulation_cycle where closed_at is null and accepted_at is null
              union all select queue_paused_at+interval '168 hours' from reader where grace_processed_at is null
              union all select delivered_at+interval '360 hours' from delivery join transfer_leg using(leg_id)
                  join circulation_cycle c on c.id=cycle_id where confirmed_at is null and c.closed_at is null
             ) deadlines where due<=now()
             """).query(Double.class).single();
    }
}
