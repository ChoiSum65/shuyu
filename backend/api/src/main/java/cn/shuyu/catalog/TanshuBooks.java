package cn.shuyu.catalog;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
class TanshuBooks implements BibliographyProvider {
    static final String DEFAULT_URL = "https://api.tanshuapi.com/api/isbn_base/v1/index";
    private static final Pattern YEAR = Pattern.compile("[0-9]{4}");
    private static final Pattern COVER = Pattern.compile("(?i)^https?://static[0-9]*\\.(tanshuapi|showapi)\\.com/[^\\s\"'<>]+$");

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final JsonMapper mapper = new JsonMapper();
    private final String apiKey;
    private final String endpoint;
    private final String contact;

    TanshuBooks(
            @Value("${shuyu.catalog.tanshu.key:}") String apiKey,
            @Value("${shuyu.catalog.tanshu.url:" + DEFAULT_URL + "}") String endpoint,
            @Value("${shuyu.catalog.contact:}") String contact) {
        this.apiKey = apiKey == null ? "" : apiKey.strip();
        this.endpoint = (endpoint == null || endpoint.isBlank()) ? DEFAULT_URL : endpoint.strip();
        this.contact = contact == null ? "" : contact.strip();
    }

    boolean isConfigured() {
        return !apiKey.isEmpty();
    }

    @Override
    public String source() {
        return "TANSHU";
    }

    @Override
    public Optional<Edition> find(String isbn) throws Exception {
        if (!isConfigured()) return Optional.empty();
        String sep = endpoint.contains("?") ? "&" : "?";
        String url = endpoint + sep
                + "key=" + URLEncoder.encode(apiKey, StandardCharsets.UTF_8)
                + "&isbn=" + URLEncoder.encode(isbn, StandardCharsets.UTF_8);
        var request = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(5))
                .header("Accept", "application/json")
                .header("User-Agent", "Shuyu/0.3" + (contact.isBlank() ? "" : " (" + contact + ")"))
                .GET()
                .build();
        var result = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        if (result.statusCode() != 200) throw new IOException("Tanshu HTTP " + result.statusCode());
        return parse(mapper.readTree(result.body()));
    }

    static Optional<Edition> parse(JsonNode root) throws IOException {
        if (root == null || !root.isObject()) throw new IOException("Invalid Tanshu response");
        int code = readCode(root.path("code"));
        String msg = root.path("msg").asString("").strip();
        if (code != 1) {
            if (isNotFound(code, msg)) return Optional.empty();
            throw new IOException("Tanshu lookup failed: code=" + code);
        }
        var data = root.path("data");
        if (!data.isObject()) return Optional.empty();
        String title = data.path("title").asString("").strip();
        if (title.isBlank()) return Optional.empty();
        String author = data.path("author").asString("").strip();
        String publisher = data.path("publisher").asString("").strip();
        var yearMatcher = YEAR.matcher(data.path("pubdate").asString(""));
        String year = yearMatcher.find() ? yearMatcher.group() : "";
        String cover = normalizeCover(data.path("img").asString(""));
        String category = BookCategories.infer(
                data.path("class").asString(""),
                data.path("keyword").asString(""),
                title,
                data.path("summary").asString(""));
        return Optional.of(new Edition(title, author, publisher, year, category, cover));
    }

    private static int readCode(JsonNode node) {
        if (node.isIntegralNumber()) return node.asInt();
        try {
            return Integer.parseInt(node.asString("").strip());
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    private static boolean isNotFound(int code, String msg) {
        if (code == 0 || (code >= 20000 && code < 30000)) return true;
        return msg.contains("无数据") || msg.contains("未查询到") || msg.contains("没有查询到")
                || msg.contains("查无") || msg.contains("未找到") || msg.contains("不存在");
    }

    static String normalizeCover(String raw) {
        String url = raw == null ? "" : raw.strip();
        if (!COVER.matcher(url).matches()) return null;
        if (url.regionMatches(true, 0, "http://", 0, 7)) {
            return "https://" + url.substring(7);
        }
        return url;
    }
}
