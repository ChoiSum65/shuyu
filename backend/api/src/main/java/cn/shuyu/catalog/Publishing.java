package cn.shuyu.catalog;

import static cn.shuyu.ApiProblem.*;
import cn.shuyu.ApiProblem;
import java.security.Principal;
import java.text.Normalizer;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/books", "/mp/v1/books"})
public class Publishing {
    private final JdbcClient db;
    Publishing(JdbcClient db){this.db=db;}
    record Draft(UUID requestId,String isbn,String title,String author,String publisher,String year,String category,
                 String province,String city,String mode,List<String> conditions,String conditionNote,String note,List<UUID> photos){}
    public record Edit(String note,List<UUID> photos){}
    public record Created(String bookNo){}
    static final Set<String> CONDITIONS=Set.of("无问题","泛黄","磨损","书写痕迹","其他");

    @PostMapping @Transactional @ResponseStatus(HttpStatus.CREATED)
    Created publish(@RequestBody Draft d,Principal user){
        long owner=db.sql("SELECT id FROM reader WHERE public_id=? FOR UPDATE").param(user.getName()).query(Long.class).single();
        if(d.requestId==null)throw invalid("requestId","请刷新后重试");
        var existing=db.sql("SELECT book_no FROM book_copy WHERE publisher_id=? AND request_id=?")
            .params(owner,d.requestId).query(String.class).optional();
        if(existing.isPresent())return new Created(existing.get());
        if(db.sql("SELECT EXISTS(SELECT FROM archive_log WHERE publisher_id=? AND request_id=?)")
            .params(owner,d.requestId).query(Boolean.class).single())
            throw new ApiProblem(409,"COPY_DELETED","","这册书已永久删除，请重新放书");
        String isbn=clean(d.isbn).isEmpty()?null:Editions.normalize(d.isbn);
        String title=clean(d.title);
        if(title.startsWith("《")&&title.endsWith("》"))title=title.substring(1,title.length()-1).strip();
        if(title.isBlank())throw invalid("title","请填写书名");
        if(clean(d.author).isEmpty())throw invalid("author","请填写作者");
        if(!clean(d.year).matches("([0-9]{4})?"))throw invalid("year","请输入四位出版年份");
        String category=BookCategories.canonical(clean(d.category));
        if(!BookCategories.supported(category))throw invalid("category","请选择分类");
        if(clean(d.province).isBlank())throw invalid("province","请选择所在省份");
        if(!db.sql("SELECT EXISTS(SELECT FROM region WHERE province=? AND city=?)")
             .params(d.province,clean(d.city)).query(Boolean.class).single())throw invalid("city","请选择所在城市");
        if(!Set.of("DRIFT","LOAN").contains(clean(d.mode)))throw invalid("mode","请选择流转方式");
        var conditions=d.conditions==null?List.<String>of():d.conditions;
        if(conditions.stream().anyMatch(c->c==null||!CONDITIONS.contains(c)) ||
            conditions.contains("无问题")&&conditions.size()>1 || new HashSet<>(conditions).size()!=conditions.size())
            throw invalid("conditions","请核对书况");
        var other=conditions.contains("其他")?publicText("conditionNote",d.conditionNote):"";
        var note=publicText("note",d.note);
        String no=db.sql("""
            INSERT INTO copy_number VALUES ('B'||lpad(nextval('copy_number_seq')::text,8,'0')) RETURNING book_no
            """).query(String.class).single();
        long copy=db.sql("""
            INSERT INTO book_copy(book_no,request_id,publisher_id,holder_id,title,author,isbn13,edition_id,cover_key,
                publisher,published_year,category,conditions,condition_note,note,mode,public_status,published_at)
            VALUES (?,?,?,?,?,?,?,(SELECT id FROM edition WHERE isbn13=?),(SELECT cover_key FROM edition WHERE isbn13=?),
                ?,?,?,?,?,?,?,?,now()) RETURNING id
            """).params(no,d.requestId,owner,owner,title,clean(d.author),isbn,isbn,isbn,clean(d.publisher),clean(d.year),
                category,String.join(",",conditions),other,note,d.mode,d.mode+"_READY").query(Long.class).single();
        db.sql("""
            INSERT INTO journey_event(copy_id,station,kind,city,visible_reader_id,occurred_at)
            VALUES(?,1,'PUBLISH',?,?,now())
            """).params(copy,d.city,owner).update();
        bind(copy,user.getName(),d.photos);
        return new Created(no);
    }

    @PatchMapping("/{number}") @Transactional
    public Created edit(@PathVariable String number,Principal user,@RequestBody Edit edit){
        long copy=db.sql("""
            SELECT b.id FROM book_copy b JOIN reader r ON r.id=b.publisher_id
            WHERE b.book_no=? AND r.public_id=? AND EXISTS(SELECT FROM journey_event j
              WHERE j.copy_id=b.id AND j.kind='PUBLISH' AND j.visible_reader_id=r.id)
            FOR UPDATE OF b
            """).params(number,user.getName()).query(Long.class).optional()
            .orElseThrow(()->new ApiProblem(403,"EDIT_FORBIDDEN","","只有原放书人可以编辑这本书"));
        if(edit.photos==null||edit.note==null)throw invalid("note","请提交完整的寄语和图片清单");
        db.sql("UPDATE book_copy SET note=?,updated_at=now() WHERE id=?")
            .params(publicText("note",edit.note),copy).update();
        bind(copy,user.getName(),edit.photos);
        return new Created(number);
    }

    private void bind(long copy,String owner,List<UUID> ids){
        var photos=ids==null?List.<UUID>of():ids;
        if(photos.size()>3 || new HashSet<>(photos).size()!=photos.size())throw invalid("photos","请选择最多 3 张不同的实物照");
        for(var asset:photos){
            if(asset==null || db.sql("""
                SELECT m.id FROM media_asset m JOIN reader r ON m.owner_id=r.id
                WHERE m.id=? AND r.public_id=? AND NOT retired
                AND NOT EXISTS(SELECT FROM copy_photo WHERE asset_id=m.id AND copy_id<>?)
                FOR UPDATE OF m
                """).params(asset,owner,copy).query(UUID.class).optional().isEmpty())
                throw invalid("photos","图片不可用，请重新上传");
        }
        for(var old:db.sql("DELETE FROM copy_photo WHERE copy_id=? RETURNING asset_id").param(copy).query(UUID.class).list()){
            if(!photos.contains(old))db.sql("UPDATE media_asset SET retired=true WHERE id=?").param(old).update();
        }
        for(int i=0;i<photos.size();i++)
            db.sql("INSERT INTO copy_photo(copy_id,asset_id,position) VALUES(?,?,?)").params(copy,photos.get(i),i).update();
    }

    static String publicText(String key,String raw){
        String s=clean(raw);
        int n=s.codePointCount(0,s.length());
        if(key.equals("note") && n!=0 && (n<5||n>500))throw invalid(key,"放书寄语请填写 5–500 字，或留空");
        if(!key.equals("note")&&n>50)throw invalid(key,"其他书况说明最多 50 字");
        var compact=Normalizer.normalize(s,Normalizer.Form.NFKC).replaceAll("(?U)[\\s\\p{Cf}]","");
        if(compact.matches("(?i).*(@|https?:|www\\.|[a-z0-9-]+\\.[a-z]{2,}|(?:[0-9][-._]?){7}|(?:微信号?|扣扣|[+加]微|[+加]v|vx|wx|qq|wechat)[:0-9_a-z-]).*"))
            throw invalid(key,"请勿填写联系方式或网址");
        if(compact.matches(".*(招嫖|代开发票|刷单返利|出售假证|博彩平台|办假证).*"))throw invalid(key,"请换个说法");
        return s;
    }
}
