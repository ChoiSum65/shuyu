package cn.shuyu.identity;

import static cn.shuyu.ApiProblem.*;
import cn.shuyu.ApiProblem;
import cn.shuyu.circulation.Eligibility;
import cn.shuyu.circulation.TrailController;
import java.security.Principal;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1", "/mp/v1"})
public class ProfileController {
    private final JdbcClient db;
    private final Eligibility eligibility;
    private final TrailController trail;
    ProfileController(JdbcClient db, Eligibility eligibility,TrailController trail) { this.trail=trail; this.db=db; this.eligibility=eligibility; }
    public record Identity(String publicId,String name,int avatar,String bio) {}
    public record Edit(String name,Integer avatar,String bio) {}
    record Entry(String bookNo,String title,String author,String mode,String coverKey,String publicStatus,
                 String photo,String kind,String city,String currentCity,String note,int trips,LocalDate day) {}
    record Peer(String publicId,String name,int avatar,String title) {}
    record Profile(Identity reader,int sent,int received,int places,List<Entry> entries,List<Peer> peers) {}
    record Task(String bookNo,String title,String label,String cycleId){}
    record Mine(Profile profile,List<String> shelf,List<String> waiting,List<String> pending,List<String> saved,int used,int credits,int unread,Eligibility.Quota quota,List<Task> tasks,List<TrailController.Past> past,List<String> erasable) {}

    @GetMapping("/readers/{publicId}")
    Profile profile(@PathVariable String publicId) {
        var reader=db.sql("SELECT public_id,display_name AS name,avatar,bio FROM reader WHERE public_id=?")
            .param(publicId).query(Identity.class).optional().orElseThrow(()->
                new ApiProblem(404,"READER_NOT_FOUND","","找不到这位读者"));
        var entries=db.sql("""
            SELECT b.book_no,b.title,b.author,b.mode,b.cover_key,b.public_status,(SELECT asset_id::text FROM copy_photo WHERE copy_id=b.id AND position=0) AS photo,j.kind,j.city,
              (SELECT city FROM journey_event WHERE copy_id=b.id ORDER BY station DESC LIMIT 1) AS current_city,
              CASE WHEN j.kind='PUBLISH' THEN b.note ELSE '' END AS note,
              (SELECT count(*) FROM journey_event WHERE copy_id=b.id AND kind='RECEIVE') AS trips,
              (j.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS day
            FROM journey_event j JOIN reader r ON r.id=j.visible_reader_id JOIN book_copy b ON b.id=j.copy_id
            WHERE r.public_id=? AND j.kind IN ('PUBLISH','RECEIVE')
            ORDER BY j.occurred_at DESC,b.book_no,j.station DESC
            """).param(publicId).query(Entry.class).list();
        var places=db.sql("""
            SELECT count(DISTINCT e.city) FROM journey_event e WHERE e.copy_id IN
            (SELECT j.copy_id FROM journey_event j JOIN reader r ON j.visible_reader_id=r.id
             WHERE r.public_id=? AND j.kind IN ('PUBLISH','RECEIVE'))
            """).param(publicId).query(Integer.class).single();
        var peers=db.sql("""
            SELECT public_id,name,avatar,title FROM (
              SELECT DISTINCT ON (p.id) p.public_id,p.display_name AS name,p.avatar,b.title,j.occurred_at
              FROM journey_event j JOIN reader r ON r.id=j.visible_reader_id
              JOIN book_copy b ON b.id=j.copy_id JOIN journey_event e ON e.copy_id=b.id
              JOIN reader p ON p.id=e.visible_reader_id AND p.id<>r.id
              WHERE r.public_id=? AND j.kind<>'RETURN' AND e.kind<>'RETURN'
              ORDER BY p.id,j.occurred_at DESC,b.book_no
            ) x ORDER BY occurred_at DESC,public_id LIMIT 6
            """).param(publicId).query(Peer.class).list();
        return new Profile(reader,count(entries,"PUBLISH"),count(entries,"RECEIVE"),places,entries,peers);
    }
    private int count(List<Entry> entries,String kind) {
        return (int)entries.stream().filter(e->kind.equals(e.kind)).map(Entry::bookNo).distinct().count();
    }
    @GetMapping("/me/footprints")
    Map<String,List<Entry>> footprints(Principal user) { return Map.of("items",profile(user.getName()).entries); }

    @GetMapping("/me")
    Mine me(Principal user) {
        var id=user.getName();
        var shelf=db.sql("""
            SELECT b.book_no FROM book_copy b JOIN reader r ON r.id IN (b.holder_id,b.publisher_id) WHERE r.public_id=?
            AND ((b.holder_id=r.id AND (b.public_status NOT IN ('TREASURED','UNLISTED')
                OR EXISTS(SELECT FROM signed_copy sc WHERE sc.reader_id=r.id AND sc.copy_id=b.id)))
                OR EXISTS(SELECT FROM journey_event j WHERE j.copy_id=b.id
              AND j.kind='PUBLISH' AND j.visible_reader_id=r.id)) ORDER BY b.published_at DESC,b.book_no
            """).param(id).query(String.class).list();
        var waiting=db.sql("""
            SELECT b.book_no FROM queue_entry q JOIN reader r ON q.reader_id=r.id JOIN book_copy b ON b.id=q.copy_id
            WHERE r.public_id=? AND q.left_at IS NULL ORDER BY b.published_at DESC,b.book_no
            """).param(id).query(String.class).list();
        var pending=db.sql("""
            SELECT b.book_no FROM circulation_cycle c JOIN queue_entry q ON q.id=c.selected_entry
            JOIN reader r ON q.reader_id=r.id JOIN book_copy b ON b.id=q.copy_id
            WHERE r.public_id=? AND q.left_at IS NULL AND c.closed_at IS NULL AND c.accepted_at IS NULL
              AND now()<c.invited_at+interval '48 hours' ORDER BY c.invited_at
            """).param(id).query(String.class).list();
        var quota=eligibility.of(id);
        var tasks=db.sql("""
            SELECT b.book_no,b.title,CASE
              WHEN c.return_leg IS NOT NULL THEN CASE
                WHEN EXISTS(SELECT FROM delivery d WHERE d.leg_id=c.return_leg) THEN CASE WHEN c.sender_id=r.id THEN '查看签收' ELSE '等待原主签收' END
                WHEN c.sender_id=r.id THEN '等待寄回' ELSE '寄回图书' END
              WHEN c.borrowed_at IS NOT NULL THEN CASE WHEN c.sender_id=r.id THEN '查看借阅详情' ELSE '归还图书' END
              WHEN EXISTS(SELECT FROM delivery d WHERE d.leg_id=c.leg_id) THEN CASE WHEN c.sender_id=r.id THEN '等待签收' ELSE '查看签收' END
              WHEN c.sender_id<>r.id AND now()>=c.accepted_at+interval '120 hours' THEN '查看逾期传递'
              WHEN c.accepted_at IS NOT NULL THEN CASE WHEN c.sender_id=r.id THEN '准备寄出' ELSE '查看寄送进度' END
              WHEN c.sender_id=r.id THEN '等待回应'
              WHEN b.mode='LOAN' THEN '接受借阅' ELSE '接受传递' END AS label,c.cycle_ref AS cycle_id
            FROM active_handoff c JOIN queue_entry q ON c.selected_entry=q.id
            JOIN reader r ON r.id IN (q.reader_id,c.sender_id) JOIN book_copy b ON b.id=c.copy_id
            WHERE r.public_id=?
            ORDER BY (r.id=q.reader_id AND c.accepted_at IS NULL) DESC,c.invited_at
            """).param(id).query(Task.class).list();
        var saved=db.sql("""
            SELECT b.book_no FROM bookmark m JOIN reader r ON r.id=m.reader_id JOIN book_copy b ON b.id=m.copy_id
            WHERE r.public_id=? ORDER BY b.published_at DESC,b.book_no
            """).param(id).query(String.class).list();
        var erasable=db.sql("""
            SELECT b.book_no FROM signed_copy s JOIN book_copy b ON b.id=s.copy_id
            JOIN reader r ON r.id=s.reader_id WHERE r.public_id=? AND s.erasable
            """).param(id).query(String.class).list();
        return new Mine(profile(id),shelf,waiting,pending,saved,quota.used(),quota.credits(),trail.unread(id),quota,tasks,trail.history(id),erasable);
    }

    @PatchMapping("/me/profile") @Transactional
    public Identity update(Principal user,@RequestBody Edit edit) {
        String name=clean(edit.name),bio=clean(edit.bio);
        if (edit.avatar==null || edit.avatar<0 || edit.avatar>15) throw invalid("avatar","请选择头像");
        validate(name,true);
        validate(bio,false);
        db.sql("UPDATE reader SET display_name=?,avatar=?,bio=? WHERE public_id=?")
            .params(name,edit.avatar,bio,user.getName()).update();
        return new Identity(user.getName(),name,edit.avatar,bio);
    }

    static void validate(String raw,boolean name) {
        int n=raw.codePointCount(0,raw.length());
        String text=Normalizer.normalize(raw,Normalizer.Form.NFKC);
        if (name && (n<2 || n>12)) throw invalid("name","昵称需要 2–12 个字");
        if (!name && n>60) throw invalid("bio","个人简介最多 60 个字");
        if (name && text.codePoints().anyMatch(c->Character.isExtendedPictographic(c) ||
            Character.isEmojiModifier(c) || c>=0x1f1e6 && c<=0x1f1ff || c==0x20e3 || c==0xfe0f))
            throw invalid("name","昵称不能含有表情符号");
        if (name && text.matches("(?s).*[\\p{Cf}\\p{Cc}].*")) throw invalid("name","昵称中不能包含不可见字符");
        String compact=text.replaceAll("(?U)[\\s\\p{Cf}]","");
        String field=name?"name":"bio";
        if (compact.matches("(?i).*(@|https?:|www\\.|[a-z0-9-]+\\.[a-z]{2,}|(?:[0-9][-._]?){7}|(?:微信号?|扣扣|[+加]微|[+加]v|vx|wx|qq|wechat)[:0-9_a-z-]).*"))
            throw invalid(field,"请勿填写联系方式或网址");
        if (compact.matches(".*(招嫖|代开发票|刷单返利|出售假证|博彩平台|办假证).*")) throw invalid(field,"请换个说法");
    }
}
