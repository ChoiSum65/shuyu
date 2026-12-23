package cn.shuyu.discovery;

import cn.shuyu.catalog.BookCategories;

import java.time.*;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class PublicCatalog {
    record Station(String city,String reader,String readerId,int avatar,LocalDate date,String kind,String message){}
    record Book(String bookNo,String title,String author,String mode,String publicStatus,String coverKey,String note,
                int queueSize,List<Station> stations,String category,String isbn,String publisher,String year,
                List<String> conditions,String conditionNote,List<String> photos,Instant publishedAt,Instant updatedAt,Instant lastEventAt,
                int stayDays,String exitReason,Instant exitedAt,String authorCountry,String synopsis){}
    record Filter(String clause,Map<String,Object> args,String sort,boolean fallback){}
    record Page(List<Book> items,int total,int page,int pageSize,boolean noQueue,boolean fallback,List<String> cities){}
    private final JdbcClient db;
    private final boolean noQueue;
    PublicCatalog(JdbcClient db,@Value("${shuyu.r10.enabled:true}") boolean noQueue){this.db=db;this.noQueue=noQueue;}

    static final String WAITING="(SELECT count(*) FROM queue_entry q WHERE q.copy_id=b.id AND q.left_at IS NULL)";
    static final String READS="(SELECT count(*) FROM journey_event e WHERE e.copy_id=b.id AND kind='RECEIVE')";
    static final String EMPTY="NOT EXISTS (SELECT FROM queue_entry q WHERE q.copy_id=b.id AND q.left_at IS NULL)";
    private static final String DIFFERENT_CITIES="(SELECT count(DISTINCT city) FROM journey_event e WHERE e.copy_id=b.id)";
    private static final String FRESH="b.published_at DESC,b.book_no";
    static final String RECENT="b.changed DESC,b.book_no";
    static Filter filter(Map<String,String> q,boolean noQueue) {
        String mode=q.getOrDefault("mode","");
        String status=q.getOrDefault("status","ACTIVE");
        boolean fallback=status.equals("NO_QUEUE")&&!noQueue;
        var pieces=new ArrayList<String>();
        Map<String,Object> params=new HashMap<>();
        String category=q.getOrDefault("category","").strip();
        if(!category.isEmpty()&&!category.equals("ALL")){
            params.put("category",BookCategories.storedNames(category));
            pieces.add("b.category IN (:category)");
        }
        for(String key:List.of("city","mode")){
            String v=q.getOrDefault(key,"").strip();
            if(!v.isEmpty()&&!v.equals("ALL")){
                params.put(key,v);
                pieces.add("b."+key+"=:"+key);
            }
        }
        if("NO_QUEUE".equals(status)&&noQueue){
            pieces.add("b.active AND "+EMPTY);
        }else if(!"ALL".equals(status)){
            if(Set.of("DRIFT_READY","DRIFT_TRANSIT","DRIFT_READING","LOAN_READY","LOAN_OUT","UNLISTED","TREASURED").contains(status)
                && !(mode.equals("LOAN")&&(status.startsWith("DRIFT")||status.equals("TREASURED")))
                && !(mode.equals("DRIFT")&&status.startsWith("LOAN"))){
                params.put("state",status);
                pieces.add("b.public_status=:state");
            }else pieces.add("b.active");
        }
        var term=q.getOrDefault("q","").replaceAll("(?U)[\\s《》-]","").toLowerCase(Locale.ROOT);
        if(!term.isBlank()){
            params.put("term",term);
            pieces.add("""
                (strpos(regexp_replace(lower(b.title),'[[:space:]《》　-]','','g'),:term)>0 OR
                 strpos(regexp_replace(lower(b.author),'[[:space:]《》　-]','','g'),:term)>0)
                """);
        }
        var order=switch(q.getOrDefault("sort","")){
            case "UPDATED" -> RECENT;
            case "QUEUE" -> WAITING+","+FRESH;
            case "TRIPS" -> READS+" DESC,"+FRESH;
            default -> FRESH;
        };
        return new Filter(pieces.isEmpty()?"true":String.join(" AND ",pieces),params,order,fallback);
    }
    Map<String,?> estimate(Map<String,String> q){
        return Map.of("total",count(filter(q,noQueue)),"noQueue",noQueue);
    }
    private int count(Filter f){
        return db.sql("SELECT count(*) FROM catalog_copy b WHERE "+f.clause).params(f.args).query(Integer.class).single();
    }
    Page page(Map<String,String> q,int page,int size){
        var f=filter(q,noQueue);
        int n=Math.clamp(size,1,60),p=Math.clamp(page,1,1000000);
        var items=select(f.clause,f.args,f.sort,n,(p-1)*n);
        var cities=db.sql("SELECT DISTINCT city FROM catalog_copy").query(String.class).list();
        return new Page(items,count(f),p,n,noQueue,f.fallback,cities);
    }
    List<Book> neighbors(String no,Map<String,String> q){
        var f=filter(q,noQueue);
        var keys=db.sql("SELECT b.book_no FROM catalog_copy b WHERE "+f.clause+" ORDER BY "+f.sort)
            .params(f.args).query(String.class).list();
        int i=keys.indexOf(no),n=keys.size();
        if(n<2||i<0)return List.of();
        return List.of(detail(keys.get((i+n-1)%n)),detail(keys.get((i+1)%n)));
    }

    Book detail(String no){
        return select("b.book_no=:no",Map.of("no",no),FRESH,1,0).stream().findFirst().orElseThrow(BookController.MissingBook::new);
    }

    List<Book> theme(String theme,String user){
        return switch(theme){
            case "live" -> {
                var rows=select("b.active AND "+READS+">0",Map.of(),FRESH,36,0);
                if(rows.isEmpty())yield theme("fresh","");
                var pool=new ArrayList<>(rows);
                var result=new ArrayList<Book>();
                while(!pool.isEmpty() && result.size()<12){
                    var last=result.isEmpty()?"":result.getLast().stations.getLast().city;
                    var next=pool.stream().filter(b->!last.equals(b.stations.getLast().city)).findFirst().orElse(pool.getFirst());
                    pool.remove(next); result.add(next);
                }
                yield result;
            }
            case "trail" -> select("b.active",Map.of(),DIFFERENT_CITIES+" DESC,"+READS+" DESC,"+FRESH,10,0);
            case "next" -> select("b.public_status IN ('DRIFT_READY','LOAN_READY') AND "+EMPTY+
                " AND NOT EXISTS(SELECT FROM reader WHERE public_id=:who AND id IN(b.holder_id,b.publisher_id))",
                Map.of("who",user),FRESH,12,0);
            case "activity" -> select("b.active",Map.of(),"b.arrived_at DESC,b.book_no",16,0);
            default -> select("b.active",Map.of(),FRESH,12,0);
        };
    }

    List<Book> select(String where,Map<String,?> args,String order,int limit,int offset){
        // Only fixed SQL fragments enter where/order. All user-supplied values are bound.
        var sql="""
            WITH page AS MATERIALIZED (
              SELECT b.* FROM catalog_copy b WHERE %s
              ORDER BY %s LIMIT :take OFFSET :skip
            ), numbered AS (
              SELECT b.*,e.author_country,e.synopsis,row_number() over(ORDER BY %s) AS ix,
                %s AS waiting,
                (SELECT string_agg(p.asset_id::text,',' ORDER BY p.position) FROM copy_photo p WHERE p.copy_id=b.id) photos
              FROM page b LEFT JOIN edition e ON e.id=b.edition_id AND e.title=b.title AND e.author=b.author
            )
            SELECT p.*,(SELECT occurred_at FROM archive_log WHERE book_no=p.book_no AND action='UNLIST' ORDER BY id DESC LIMIT 1) exit_time,
              j.city AS stop,j.kind,j.message,coalesce(r.display_name,'某位读者') reader_name,
              r.public_id,r.avatar,(j.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
              greatest(0,floor(extract(epoch FROM (now()-p.arrived_at))/86400)) stay_days
            FROM numbered p JOIN journey_event j ON j.copy_id=p.id
            LEFT JOIN reader r ON j.visible_reader_id=r.id ORDER BY p.ix,j.station
            """.formatted(where,order,order,WAITING);
        var books=new LinkedHashMap<String,Book>();
        db.sql(sql).params(args).param("take",limit).param("skip",offset)
            .query((org.springframework.jdbc.core.RowCallbackHandler) r->{
                var no=r.getString("book_no");
                if(!books.containsKey(no))books.put(no,new Book(no,r.getString("title"),r.getString("author"),
                    r.getString("mode"),r.getString("public_status"),r.getString("cover_key"),r.getString("note"),
                    r.getInt("waiting"),new ArrayList<>(),BookCategories.canonical(r.getString("category")),r.getString("isbn"),r.getString("publisher"),
                    r.getString("published_year"),split(r.getString("conditions")),r.getString("condition_note"),split(r.getString("photos")),
                    r.getTimestamp("published_at").toInstant(),r.getTimestamp("changed").toInstant(),r.getTimestamp("arrived_at").toInstant(),r.getInt("stay_days"),r.getString("exit_reason"),
                    r.getBoolean("active")?null:r.getTimestamp("exit_time")==null?r.getTimestamp("changed").toInstant():r.getTimestamp("exit_time").toInstant(),
                    r.getString("author_country"),r.getString("synopsis")));
                books.get(no).stations.add(new Station(r.getString("stop"),r.getString("reader_name"),r.getString("public_id"),
                    r.getInt("avatar"),r.getObject("day",LocalDate.class),r.getString("kind"),r.getString("message")));
            });
        return List.copyOf(books.values());
    }
    private static List<String> split(String s){return s==null||s.isEmpty()?List.of():List.of(s.split(","));}

    Map<String,Object> overview(){
        return db.sql("""
            SELECT count(distinct b.id) AS books,count(distinct j.visible_reader_id) AS readers,
               count(*) FILTER(WHERE kind='RECEIVE') AS trips, array_agg(distinct j.city) AS cities
            FROM book_copy b JOIN journey_event j ON b.id=j.copy_id WHERE b.public_status NOT IN ('UNLISTED','TREASURED')
            """).query((r,i)->Map.<String,Object>of("books",r.getInt(1),"readers",r.getInt(2),"trips",r.getInt(3),
                "cities",r.getArray(4)==null?new String[0]:r.getArray(4).getArray())).single();
    }
}
