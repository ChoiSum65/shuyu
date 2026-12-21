package cn.shuyu.circulation;

import java.time.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class Eligibility {
    private final JdbcClient db;
    public Eligibility(JdbcClient db){this.db=db;}
    public record Quota(boolean contributed,Instant graceUntil,int credits,int used) {
        public String block(boolean accepting) {
            if(!contributed)return "FIRST_BOOK";
            if(graceUntil!=null)return "PAUSED";
            if(credits<0)return "NEGATIVE";
            if(used>(accepting?2:1))return "FULL";
            return "";
        }
    }
    public Quota of(String who){
        return db.sql("SELECT * FROM queue_quota WHERE public_id=?").param(who).query((rs,i)->{
            var paused=rs.getTimestamp("queue_paused_at");
            return new Quota(rs.getTimestamp("first_published_at")!=null,
                paused==null?null:paused.toInstant().plus(Duration.ofDays(7)),rs.getInt("credits"),rs.getInt("used"));
        }).single();
    }
}
