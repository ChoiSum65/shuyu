package cn.shuyu.catalog;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

public interface BibliographyProvider {
    record Edition(String title,String author,String publisher,String year,String category,String coverKey) {}
    record Match(Edition edition,String source) {}
    Optional<Edition> find(String isbn) throws Exception;
    default Optional<Match> lookup(String isbn) throws Exception {
        return find(isbn).map(e -> new Match(e, source()));
    }
    default String source() { return "EXTERNAL"; }
}

@Primary
@Component
class ChainedBibliography implements BibliographyProvider {
    private static final Logger log = LoggerFactory.getLogger(ChainedBibliography.class);
    private final TanshuBooks tanshu;
    private final BibliographyProvider fallback;

    @Autowired
    ChainedBibliography(TanshuBooks tanshu, OpenLibrary fallback) {
        this.tanshu = tanshu;
        this.fallback = fallback;
    }

    ChainedBibliography(BibliographyProvider primary, BibliographyProvider fallback) {
        this.tanshu = null;
        this.fallback = fallback;
        this.explicitPrimary = primary;
    }

    private BibliographyProvider explicitPrimary;

    @Override
    public Optional<Edition> find(String isbn) throws Exception {
        return lookup(isbn).map(Match::edition);
    }

    @Override
    public Optional<Match> lookup(String isbn) throws Exception {
        Exception primaryError = null;
        BibliographyProvider primary = explicitPrimary != null ? explicitPrimary : (tanshu != null && tanshu.isConfigured() ? tanshu : null);
        if (primary != null) {
            try {
                var hit = primary.lookup(isbn);
                if (hit.isPresent()) return hit;
            } catch (Exception e) {
                primaryError = e;
                log.warn("Primary bibliography provider {} failed for ISBN {}: {}", primary.source(), isbn, e.getMessage());
            }
        }
        try {
            var hit = fallback.lookup(isbn);
            if (hit.isPresent()) return hit;
        } catch (Exception e) {
            if (primaryError != null) e.addSuppressed(primaryError);
            throw e;
        }
        if (primaryError != null) throw primaryError;
        return Optional.empty();
    }
}

@Component
class OpenLibrary implements BibliographyProvider {
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final JsonMapper mapper=new JsonMapper();
    private final String contact;
    private long nextRequest;
    OpenLibrary(@Value("${shuyu.catalog.contact:}") String contact) {this.contact=contact;}

    @Override
    public String source() { return "OPEN_LIBRARY"; }

    public Optional<Edition> find(String isbn) throws Exception {
        synchronized(this) {
            if (System.nanoTime()<nextRequest) throw new IOException("Busy");
            nextRequest=System.nanoTime()+1_000_000_000L;
        }
        var url="https://openlibrary.org/api/books?bibkeys=ISBN:"+isbn+"&jscmd=data&format=json";
        var request=HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(4))
            .header("User-Agent","Shuyu/0.3"+(contact.isBlank()?"":" ("+contact+")")).build();
        var result=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
        if (result.statusCode()!=200) throw new IOException("Lookup unavailable");
        return parse(isbn,mapper.readTree(result.body()));
    }

    static Optional<Edition> parse(String isbn,JsonNode root) {
        var row=root.path("ISBN:"+isbn);
        String title=row.path("title").asString("").strip();
        if(title.isBlank())return Optional.empty();
        var authors=new ArrayList<String>();
        for(var a:row.path("authors"))if(a.hasNonNull("name"))authors.add(a.path("name").asString());
        var date=Pattern.compile("[0-9]{4}").matcher(row.path("publish_date").asString(""));
        String cover=row.path("cover").path("large").asString(row.path("cover").path("medium").asString(""));
        if(!cover.matches("https://covers\\.openlibrary\\.org/b/id/[0-9]+-[SML]\\.jpg"))cover=null;
        String tags=row.path("subjects").toString().toLowerCase(Locale.ROOT);
        String category=tags.matches(".*(psycholog|心理).*")?"心理":tags.matches(".*(sociolog|politic|history|社科).*")?"社科":
            tags.matches(".*(painting|design|艺术).*")?"艺术":tags.matches(".*(cooking|lifestyle|生活).*")?"生活":
            tags.matches(".*(science|physics|科普).*")?"科普":tags.matches(".*(fiction|poetry|literature|文学).*")?"文学":"";
        return Optional.of(new Edition(title,String.join("、",authors),row.path("publishers").path(0).path("name").asString(""),
            date.find()?date.group():"",category,cover));
    }
}
