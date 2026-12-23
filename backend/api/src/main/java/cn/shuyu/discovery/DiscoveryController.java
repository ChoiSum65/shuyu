package cn.shuyu.discovery;

import cn.shuyu.catalog.BookCategories;

import java.security.Principal;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1", "/mp/v1"})
class DiscoveryController {
    private final PublicCatalog catalog;
    private final JdbcClient db;
    DiscoveryController(PublicCatalog catalog,JdbcClient db) {this.catalog=catalog;this.db=db;}

    @GetMapping("/home")
    Map<String,Object> home(@RequestParam(defaultValue="fresh")String theme){
        return Map.of("items",catalog.theme(theme,""),"stats",catalog.overview());
    }
    @GetMapping("/home/activity")
    Map<String,?> activity(){return Map.of("items",catalog.theme("activity",""));}
    @GetMapping("/me/home")
    Map<String,?> personal(Principal user){return Map.of("items",catalog.theme("next",user.getName()));}

    @GetMapping("/cities/{code}/books")
    Map<String,?> city(@PathVariable String code,@RequestParam(defaultValue="1")int page){
        String here="b.active AND b.city=:city";
        String passed="b.active AND b.city<>:city AND EXISTS(SELECT FROM journey_event j WHERE j.copy_id=b.id AND j.city=:city)";
        var args=Map.of("city",code);
        int skip=Math.clamp(page-1,0,100000)*60;
        return Map.of("here",catalog.select(here,args,PublicCatalog.RECENT,60,skip),
            "past",catalog.select(passed,args,PublicCatalog.RECENT,60,skip));
    }

    @GetMapping("/books")
    PublicCatalog.Page library(@RequestParam Map<String,String> q,@RequestParam(defaultValue="1")int page,
             @RequestParam(defaultValue="24")int pageSize){return catalog.page(q,page,pageSize);}
    @GetMapping("/books/count")
    Map<String,?> count(@RequestParam Map<String,String> q){
        return catalog.estimate(q);
    }
    @GetMapping("/books/{no}/neighbors")
    Map<String,?> neighbors(@PathVariable String no,@RequestParam Map<String,String> q){
        var book=catalog.detail(no);
        var related=catalog.select("b.active AND b.title<>:title",Map.of("title",book.title(),"category",BookCategories.storedNames(book.category())),
                "(b.category IN (:category)) DESC,b.published_at DESC,b.book_no",3,0);
        return Map.of("items",catalog.neighbors(no,q),"related",related);
    }

    @GetMapping("/books/random")
    Map<String,?> random(@RequestParam(defaultValue="") String exclude,@RequestParam(defaultValue="6") int size){
        return Map.of("items",catalog.select("b.active AND b.book_no<>:no",Map.of("no",exclude),"random()",Math.clamp(size,1,24),0));
    }
    @GetMapping("/me/home/random")
    Map<String,?> wind(@RequestParam(defaultValue="") String exclude,Principal user){
        if(exclude.isEmpty()){
            // Library random is strict. Only the homepage wind can relax participation.
            var eligible="""
                b.active AND NOT EXISTS(SELECT FROM reader r WHERE r.public_id=:who AND
                  (r.id IN (b.publisher_id,b.holder_id) OR EXISTS(SELECT FROM queue_entry q
                    WHERE q.reader_id=r.id AND q.copy_id=b.id AND q.left_at IS NULL)))
                """;
            return Map.of("items",catalog.select(eligible,Map.of("who",user.getName()),"random()",1,0));
        }
        var current=catalog.detail(exclude);
        var args=Map.of("no",exclude,"who",user.getName(),"city",current.stations().getLast().city());
        var order="""
            EXISTS(SELECT FROM reader r WHERE r.public_id=:who AND
              (r.id IN (b.publisher_id,b.holder_id) OR EXISTS(SELECT FROM queue_entry q
                  WHERE q.reader_id=r.id AND q.copy_id=b.id AND q.left_at IS NULL))),
            b.city=:city,random()
            """;
        return Map.of("items",catalog.select("b.active AND b.book_no<>:no",args,order,1,0));
    }

    @GetMapping("/books/{no}/journey")
    Map<String,?> journey(@PathVariable String no){return Map.of("items",catalog.detail(no).stations());}
    record Person(String publicId,String name,int avatar){}
    @GetMapping("/books/{no}/queue")
    Map<String,?> queue(@PathVariable String no){
        return Map.of("items",db.sql("""
            SELECT r.public_id,r.display_name AS name,r.avatar FROM queue_entry q
            JOIN reader r ON r.id=q.reader_id JOIN book_copy b ON b.id=q.copy_id
            WHERE b.book_no=? AND q.left_at IS NULL AND b.public_status NOT IN ('UNLISTED','TREASURED')
            ORDER BY q.joined_at,q.id
            """).param(no).query(Person.class).list());
    }

    @GetMapping("/me/book-contexts")
    Map<String,?> associations(Principal user){
        var entries=db.sql("""
            SELECT b.book_no,EXISTS(SELECT FROM journey_event j WHERE j.copy_id=b.id AND j.kind='PUBLISH'
                  AND j.visible_reader_id=r.id) AS published,b.holder_id=r.id AS held,
                m.copy_id IS NOT NULL AS saved,q.id IS NOT NULL AS queued
            FROM reader r CROSS JOIN book_copy b
            LEFT JOIN bookmark m ON m.reader_id=r.id AND m.copy_id=b.id
            LEFT JOIN queue_entry q ON q.copy_id=b.id AND q.reader_id=r.id AND q.left_at IS NULL
            WHERE r.public_id=? AND ((b.holder_id=r.id AND b.public_status NOT IN ('UNLISTED','TREASURED'))
              OR EXISTS(SELECT FROM signed_copy s WHERE s.copy_id=b.id AND s.reader_id=r.id AND r.id IN (b.holder_id,b.publisher_id))
              OR q.id IS NOT NULL OR m.copy_id IS NOT NULL)
            ORDER BY m.saved_at DESC NULLS LAST,b.book_no
            """).param(user.getName()).query((rs,i)->Map.of("bookNo",rs.getString(1),"published",rs.getBoolean(2),
                "held",rs.getBoolean(3),"saved",rs.getBoolean(4),"queued",rs.getBoolean(5))).list();
        return Map.of("items",entries,"city",db.sql("""
            SELECT a.city FROM address a JOIN reader r ON r.id=a.owner_id WHERE public_id=? AND a.is_default
            """).param(user.getName()).query(String.class).optional().orElse(""));
    }
}
