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
        String category = inferCategory(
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

    static String inferCategory(String clc, String keyword, String title, String summary) {
        String code = clc == null ? "" : clc.strip().toUpperCase(Locale.ROOT);
        if (!code.isEmpty()) {
            if (code.startsWith("B84")) return "心理";
            if (code.startsWith("I")) return "文学";
            if (code.startsWith("J")) return "艺术";
            if (code.startsWith("TS97") || code.startsWith("C913") || code.startsWith("K928")) return "生活";
            char head = code.charAt(0);
            if ("NOPQRSTUVX".indexOf(head) >= 0) return "科普";
            if ("ABCDEFGHK".indexOf(head) >= 0) return "社科";
        }
        String text = (keyword + " " + title + " " + summary).toLowerCase(Locale.ROOT);
        if (text.matches("(?s).*(psycholog|心理|情绪|认知|精神分析|疗愈).*")) return "心理";
        if (text.matches("(?s).*(painting|design|艺术|设计|美学|绘画|摄影|建筑|音乐|电影|书法).*")) return "艺术";
        if (text.matches("(?s).*(cooking|lifestyle|生活|美食|料理|烹饪|家居|旅行|游记|收纳|园艺|养生).*")) return "生活";
        if (text.matches("(?s).*(science|physics|科普|科学|物理|化学|生物|天文|宇宙|数学|计算机|编程|算法|工程|技术).*")) return "科普";
        if (text.matches("(?s).*(sociolog|politic|history|社科|社会|历史|经济|政治|法律|哲学|传记|管理|商业|金融|教育).*")) return "社科";
        if (text.matches("(?s).*(fiction|poetry|literature|文学|小说|散文|诗歌|随笔|童话|戏剧).*")) return "文学";
        return "";
    }
}
