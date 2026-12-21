package cn.shuyu.catalog;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

public interface BibliographyProvider {
    record Edition(String title,String author,String publisher,String year,String category,String coverKey) {}
    Optional<Edition> find(String isbn) throws Exception;
}

@Component
class OpenLibrary implements BibliographyProvider {
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final JsonMapper mapper=new JsonMapper();
    private final String contact;
    private long nextRequest;
    OpenLibrary(@Value("${shuyu.catalog.contact:}") String contact) {this.contact=contact;}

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
