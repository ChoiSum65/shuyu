package cn.shuyu.discovery;

import java.time.*;
import java.util.List;
import cn.shuyu.circulation.Eligibility;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
class ReaderContext {
    record Context(String bookNo, String role, String action, Integer queuePosition, Instant respondBy,
                  String entryId,String cycleId,Instant dispatchBy,Instant serverTime,String block,Instant graceUntil,boolean ownCopy,Integer credits) {
        Context(String bookNo,String role,String action,Integer queuePosition,Instant respondBy){
            this(bookNo,role,action,queuePosition,respondBy,null,null,null,null,"",null,false,null);
        }
    }
    private final JdbcClient jdbc;
    private final Clock clock;
    private final Eligibility eligibility;
    ReaderContext(JdbcClient jdbc, Clock clock,Eligibility eligibility) {
        this.jdbc=jdbc; this.clock=clock; this.eligibility=eligibility;
    }

    Context load(String number, String reader) {
        var quota=reader==null?null:eligibility.of(reader);
        return jdbc.sql("""
            SELECT b.public_status, b.holder_id = r.id AS holder, q.position, c.invited_at,
                   c.selected_entry = q.id AS selected,q.entry_ref,c.cycle_ref,c.accepted_at,
                   c.borrowed_at,c.sender_id=r.id AS owner,c.return_leg,
                   EXISTS(SELECT FROM delivery d WHERE d.leg_id=c.current_leg) AS shipped,
                   b.publisher_id=r.id AND (b.mode='LOAN' OR EXISTS(SELECT FROM journey_event j
                      WHERE j.copy_id=b.id AND j.kind='PUBLISH' AND j.visible_reader_id=r.id)) AS own_copy
            FROM book_copy b
            LEFT JOIN reader r ON r.public_id = :reader
            LEFT JOIN LATERAL (
              SELECT id, reader_id, entry_ref, CAST(row_number() OVER (ORDER BY joined_at,id) AS integer) AS position
              FROM queue_entry WHERE copy_id = b.id AND left_at IS NULL
            ) q ON q.reader_id = r.id
            LEFT JOIN active_handoff c ON c.copy_id = b.id
            WHERE b.book_no = :number
            """).param("reader", reader == null ? "" : reader).param("number", number)
            .query((rs, i) -> {
                var invited = rs.getTimestamp("invited_at");
                var deadline = invited == null ? null : invited.toInstant().plus(Duration.ofHours(48));
                boolean holder=rs.getBoolean("holder"),selected=rs.getBoolean("selected");
                var pos=rs.getObject("position",Integer.class);
                var accepted=rs.getTimestamp("accepted_at");
                var now=clock.instant();
                var base=decide(number,reader==null,holder,selected,pos,deadline,now,rs.getString("public_status"));
                if(rs.getTimestamp("borrowed_at")!=null&&(holder||rs.getBoolean("owner"))){
                    boolean back=rs.getObject("return_leg")!=null,shipped=rs.getBoolean("shipped");
                    String action=shipped?(holder?"TRACK_RETURN":"RECEIVE_RETURN"):
                        back?(holder?"SEND_BACK":"WAIT_RETURN"):holder?"BORROWING":"LENDING";
                    return new Context(number,holder?"HOLDER":"OWNER",action,null,null,null,
                        rs.getString("cycle_ref"),null,now,"",quota.graceUntil(),rs.getBoolean("own_copy"),quota.credits());
                }
                boolean participant=holder||selected;
                boolean dispatch=participant&&accepted!=null;
                boolean transit=dispatch&&rs.getBoolean("shipped");
                return new Context(number,dispatch&&selected?"INVITEE":base.role,transit?(holder?"TRACK":"RECEIVE"):dispatch?(holder?"DISPATCH":"WAIT_DISPATCH"):base.action,
                    dispatch?pos:base.queuePosition,dispatch?null:base.respondBy,rs.getString("entry_ref"),
                    participant?rs.getString("cycle_ref"):null,
                    dispatch&&!transit?accepted.toInstant().plus(Duration.ofHours(120)):null,now,
                    quota==null?"":quota.block(selected),quota==null?null:quota.graceUntil(),rs.getBoolean("own_copy"),quota==null?null:quota.credits());
            }).optional().orElseThrow(BookController.MissingBook::new);
    }

    static Context decide(String no, boolean guest, boolean holder, boolean selected,
                          Integer position, Instant deadline, Instant now, String status) {
        boolean finished = List.of("UNLISTED","TREASURED").contains(status);
        if (guest) return new Context(no, "GUEST", finished ? "ARCHIVE" : "LOGIN", null, null);
        if (finished) return new Context(no, "READER", "ARCHIVE", null, null);
        if (holder) return new Context(no, "HOLDER", deadline == null ? "MANAGE" : "PROGRESS", null, null);
        if (selected && deadline != null) {
            if (now.isBefore(deadline)) return new Context(no, "INVITEE", "RESPOND", position, deadline);
            return new Context(no, "READER", "EXPIRED", null, null);
        }
        if (position != null) return new Context(no, "QUEUED", "POSITION", position, null);
        return new Context(no, "READER", "VIEW", null, null);
    }
}
