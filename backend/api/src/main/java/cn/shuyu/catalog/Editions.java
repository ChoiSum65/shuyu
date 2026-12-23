package cn.shuyu.catalog;

import cn.shuyu.ApiProblem;
import cn.shuyu.catalog.BibliographyProvider.Edition;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
class Editions {
    private final JdbcClient db;
    private final BibliographyProvider provider;
    private final boolean enabled;
    private final Map<String,CompletableFuture<Optional<Edition>>> pending=new ConcurrentHashMap<>();
    private final io.micrometer.core.instrument.MeterRegistry meters;
    Editions(io.micrometer.core.instrument.MeterRegistry meters,JdbcClient db,BibliographyProvider provider,@Value("${shuyu.catalog.enabled:true}") boolean enabled){
        this.meters=meters;this.db=db;this.provider=provider;this.enabled=enabled;
    }

    static String normalize(String raw) {
        String s=ApiProblem.clean(raw).replaceFirst("(?i)^ISBN(?:-1[03])?\\s*[:：]?","")
            .replaceAll("[\\s-]","").toUpperCase(Locale.ROOT);
        boolean converted=false;
        if (s.matches("[0-9]{9}[0-9X]")) {
            int sum=0;
            for(int i=0;i<10;i++)sum+=(10-i)*(s.charAt(i)=='X'?10:s.charAt(i)-'0');
            if(sum%11==0){s="978"+s.substring(0,9)+"0"; converted=true;}
        }
        if(s.matches("97[89][0-9]{10}")){
            int sum=0;
            for(int i=0;i<12;i++)sum+=(s.charAt(i)-'0')*(i%2==0?1:3);
            int digit=(10-sum%10)%10;
            if(converted||s.charAt(12)-'0'==digit)return s.substring(0,12)+digit;
        }
        throw ApiProblem.invalid("isbn","ISBN 有误，请检查位数和校验码，或清空后手动填写。");
    }

    @GetMapping({"/api/v1/editions/lookup", "/mp/v1/editions/lookup"})
    Map<String,Object> lookup(@RequestParam String isbn){
        String code=normalize(isbn);
        var mine=new CompletableFuture<Optional<Edition>>();
        var other=pending.putIfAbsent(code,mine);
        if(other==null){
            try{
                var cached=db.sql("""
                  SELECT title,author,publisher,published_year AS year,category,cover_key FROM edition WHERE isbn13=?
                  """).param(code).query(Edition.class).optional();
                if(cached.isEmpty()){
                    if(!enabled)throw new IllegalStateException();
                    var sample=io.micrometer.core.instrument.Timer.start(meters);
                    boolean ok=false;
                    Optional<BibliographyProvider.Match> matched;
                    try { matched=provider.lookup(code); ok=true; }
                    finally { sample.stop(meters.timer("shuyu.catalog.lookup","result",ok?"success":"failure")); }
                    cached=matched.map(BibliographyProvider.Match::edition);
                    matched.ifPresent(m->{
                        var e=m.edition();
                        db.sql("""
                            INSERT INTO edition(isbn13,title,author,publisher,published_year,category,cover_key,source)
                            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(isbn13) DO NOTHING
                            """).params(code,e.title(),e.author(),e.publisher(),e.year(),e.category(),e.coverKey(),m.source()).update();
                    });
                }
                mine.complete(cached.map(e -> new Edition(e.title(),e.author(),e.publisher(),e.year(),
                    BookCategories.canonical(e.category()),e.coverKey())));
            } catch(Exception failure){mine.completeExceptionally(failure);}
            finally{pending.remove(code,mine);}
        }
        try{
            var result=(other==null?mine:other).join();
            return result.isEmpty()?Map.of("isbn",code):Map.of("isbn",code,"edition",result.get());
        }catch(CompletionException e){
            throw new ApiProblem(503,"LOOKUP_UNAVAILABLE","isbn","暂时无法查询，可以重试或手动填写。");
        }
    }
}
