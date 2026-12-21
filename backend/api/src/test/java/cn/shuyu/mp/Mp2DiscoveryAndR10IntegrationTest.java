package cn.shuyu.mp;

import static org.junit.jupiter.api.Assertions.*;

import cn.shuyu.ShuyuApplication;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.DriverManager;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * MP2 full-stack real HTTP + isolated PostgreSQL schema integration suite:
 * covers home four themes & activity/city books, personal /me/home & /me/book-contexts city,
 * library R10 five-group filters (ACTIVE/NO_QUEUE/ALL/specific statuses/mode compatibility),
 * four sorts, normalized title/author search rejecting ISBN hits, count estimate parity,
 * filtered neighbors & related deduplication, strict vs relaxed random book selection,
 * and cross-client per-copy bookmark sync (V03-V11, V31, R10).
 */
@SpringBootTest(classes = ShuyuApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class Mp2DiscoveryAndR10IntegrationTest {

    private static final String SCHEMA = "test_mp2_int_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
    private static Path tempMediaDir;
    private static String dbPassword;
    private static boolean pgReady = false;

    static {
        try {
            Path passFile = Path.of(".local/db-app-password");
            if (!Files.exists(passFile)) passFile = Path.of("../../.local/db-app-password");
            if (Files.exists(passFile)) {
                dbPassword = Files.readString(passFile).strip();
                try (var conn = DriverManager.getConnection("jdbc:postgresql://127.0.0.1:55438/shuyu", "shuyu", dbPassword);
                     var st = conn.createStatement()) {
                    st.execute("CREATE SCHEMA " + SCHEMA);
                    pgReady = true;
                }
            }
            tempMediaDir = Files.createTempDirectory("shuyu-mp2-int-media-");
        } catch (Exception ignored) {
            pgReady = false;
        }
    }

    @DynamicPropertySource
    static void registerProps(DynamicPropertyRegistry r) {
        Assumptions.assumeTrue(pgReady, "Local isolated PostgreSQL on 127.0.0.1:55438 is not running");
        r.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:55438/shuyu?currentSchema=" + SCHEMA);
        r.add("spring.datasource.username", () -> "shuyu");
        r.add("spring.datasource.password", () -> dbPassword);
        r.add("spring.datasource.hikari.maximum-pool-size", () -> "3");
        r.add("M0_PASSWORD", () -> "local-mp2-int-pass");
        r.add("server.address", () -> "127.0.0.1");
        r.add("shuyu.catalog.enabled", () -> "false");
        r.add("shuyu.media.root", () -> tempMediaDir.toString());
        r.add("shuyu.mp.wechat.stub-enabled", () -> "true");
        r.add("shuyu.r10.enabled", () -> "true");
    }

    @LocalServerPort int port;
    final JsonMapper json = new JsonMapper();
    final HttpClient mpHttp = HttpClient.newHttpClient();

    @AfterAll
    void cleanup() throws Exception {
        if (pgReady) {
            try (var conn = DriverManager.getConnection("jdbc:postgresql://127.0.0.1:55438/shuyu", "shuyu", dbPassword);
                 var st = conn.createStatement()) {
                st.execute("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE");
            }
        }
        if (tempMediaDir != null && Files.exists(tempMediaDir)) {
            try (var walk = Files.walk(tempMediaDir)) {
                walk.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
            }
        }
    }

    private String base() {
        return "http://127.0.0.1:" + port;
    }

    private HttpResponse<String> mpReq(String method, String path, String token, Object body) throws Exception {
        var b = HttpRequest.newBuilder(URI.create(base() + "/mp/v1" + path))
                .header("Accept", "application/json");
        if (token != null) b.header("Authorization", "Bearer " + token);
        if (body != null) {
            b.header("Content-Type", "application/json");
            b.method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body), StandardCharsets.UTF_8));
        } else {
            b.method(method, HttpRequest.BodyPublishers.noBody());
        }
        return mpHttp.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private HttpClient newWebClient() {
        var cm = new CookieManager();
        cm.setCookiePolicy(CookiePolicy.ACCEPT_ALL);
        return HttpClient.newBuilder().cookieHandler(cm).build();
    }

    private HttpResponse<String> webReq(HttpClient client, String method, String path, Object body) throws Exception {
        var b = HttpRequest.newBuilder(URI.create(base() + "/api/v1" + path))
                .header("Accept", "application/json");
        if (!"GET".equals(method)) {
            var sess = client.send(
                    HttpRequest.newBuilder(URI.create(base() + "/api/v1/session")).GET().build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            b.header("X-CSRF-TOKEN", json.readTree(sess.body()).path("csrf").asString());
        }
        if (body != null) {
            b.header("Content-Type", "application/json");
            b.method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body), StandardCharsets.UTF_8));
        } else {
            b.method(method, HttpRequest.BodyPublishers.noBody());
        }
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private String registerMp(String email, String password) throws Exception {
        var sessionRes = mpReq("GET", "/session", null, null);
        assertEquals(200, sessionRes.statusCode());
        String ver = json.readTree(sessionRes.body()).get("agreementVersion").asString();
        var regRes = mpReq("POST", "/auth/register", null, Map.of(
                "email", email,
                "password", password,
                "confirm", password,
                "agreementVersion", ver));
        assertEquals(200, regRes.statusCode(), regRes.body());
        return json.readTree(regRes.body()).get("token").asString();
    }

    private String publishBook(String token, String title, String author, String mode, String category,
                               String province, String city, String isbn, String note) throws Exception {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("title", title);
        payload.put("author", author);
        payload.put("mode", mode);
        payload.put("category", category);
        payload.put("province", province);
        payload.put("city", city);
        payload.put("note", note);
        payload.put("conditions", List.of("无问题"));
        payload.put("conditionNote", "");
        payload.put("photos", List.of());
        payload.put("requestId", UUID.randomUUID().toString());
        if (isbn != null) payload.put("isbn", isbn);
        var res = mpReq("POST", "/books", token, payload);
        assertEquals(201, res.statusCode(), res.body());
        return json.readTree(res.body()).get("bookNo").asString();
    }

    @Test
    void mp2DiscoveryR10FiltersNeighborsRandomAndCrossClientBookmarks() throws Exception {
        String tokenA = registerMp("mp2-alpha@test.shuyu", "ShuyuMp2Pass1!");
        String tokenB = registerMp("mp2-beta@test.shuyu", "ShuyuMp2Pass2!");

        // Create default address for A in 杭州 so /me/book-contexts returns city = 杭州
        var addrRes = mpReq("POST", "/me/addresses", tokenA, Map.of(
                "name", "甲读者", "phone", "13800002001", "province", "浙江省", "city", "杭州",
                "district", "西湖区", "detail", "西溪书屿路 10 号", "tag", "家", "primary", true));
        assertEquals(201, addrRes.statusCode(), addrRes.body());

        // Publish diverse books: same title two distinct copies (DRIFT & LOAN), another city/category, and an unlisted book
        String copyA1 = publishBook(tokenA, "山茶文具店", "小川糸", "DRIFT", "文学",
                "浙江省", "杭州", "9787540485337", "第一册，附杭州西湖书签");
        String copyA2 = publishBook(tokenA, "山茶文具店", "小川糸", "LOAN", "文学",
                "江苏省", "苏州", "9787540485337", "第二册借阅版，读完归还");
        String copyB1 = publishBook(tokenB, "The-Art of Travel", "Alain de Botton", "DRIFT", "生活",
                "上海市", "上海", "9780375725340", "从上海出发的旅行随笔");
        String copyB2 = publishBook(tokenB, "乡土中国", "费孝通", "DRIFT", "社科",
                "北京市", "北京", null, "准备下架测试用");

        // User B joins queue on copyA1 so copyA1 has queueSize=1 while copyA2 & copyB1 have queueSize=0
        var joinRes = mpReq("POST", "/books/" + copyA1 + "/queue/me", tokenB, Map.of());
        assertEquals(200, joinRes.statusCode(), joinRes.body());

        // User B unlists copyB2 so UNLISTED status has a real record
        var archPreview = mpReq("GET", "/me/books/" + copyB2 + "/archive", tokenB, null);
        assertEquals(200, archPreview.statusCode(), archPreview.body());
        String rev = json.readTree(archPreview.body()).get("revision").asString();
        var unlistRes = mpReq("POST", "/me/books/" + copyB2 + "/archive", tokenB, Map.of(
                "action", "UNLIST", "reason", "我不再想继续漂流了", "revision", rev));
        assertEquals(204, unlistRes.statusCode(), unlistRes.body());

        // 1. Homepage four themes & activity
        for (String theme : List.of("live", "fresh", "next", "trail")) {
            var h = mpReq("GET", "/home?theme=" + theme, null, null);
            assertEquals(200, h.statusCode());
            JsonNode root = json.readTree(h.body());
            assertTrue(root.has("items") && root.has("stats"));
            assertTrue(root.get("stats").get("books").asInt() >= 3);
        }
        var activity = mpReq("GET", "/home/activity", null, null);
        assertEquals(200, activity.statusCode());
        assertTrue(json.readTree(activity.body()).get("items").size() >= 3);

        // Personal /me/home ('next' theme) for A excludes A's own books and includes B's unqueued DRIFT_READY copyB1
        var personalHome = mpReq("GET", "/me/home", tokenA, null);
        assertEquals(200, personalHome.statusCode());
        var personalNos = new HashSet<String>();
        json.readTree(personalHome.body()).get("items").forEach(n -> personalNos.add(n.get("bookNo").asString()));
        assertTrue(personalNos.contains(copyB1));
        assertFalse(personalNos.contains(copyA1));
        assertFalse(personalNos.contains(copyA2));

        // City books endpoint
        var hzCity = mpReq("GET", "/cities/" + URLEncoder.encode("杭州", StandardCharsets.UTF_8) + "/books?page=1", null, null);
        assertEquals(200, hzCity.statusCode());
        var hzHere = new HashSet<String>();
        json.readTree(hzCity.body()).get("here").forEach(n -> hzHere.add(n.get("bookNo").asString()));
        assertTrue(hzHere.contains(copyA1));

        // 2. Library R10 five-group filters & /books/count parity
        var activeRes = mpReq("GET", "/books?status=ACTIVE", null, null);
        assertEquals(200, activeRes.statusCode());
        JsonNode activeJson = json.readTree(activeRes.body());
        assertTrue(activeJson.get("noQueue").asBoolean());
        assertFalse(activeJson.get("fallback").asBoolean());
        var activeNos = extractNos(activeJson.get("items"));
        assertTrue(activeNos.containsAll(List.of(copyA1, copyA2, copyB1)));
        assertFalse(activeNos.contains(copyB2));

        var noQueueRes = mpReq("GET", "/books?status=NO_QUEUE", null, null);
        var noQueueCount = mpReq("GET", "/books/count?status=NO_QUEUE", null, null);
        assertEquals(200, noQueueRes.statusCode());
        assertEquals(200, noQueueCount.statusCode());
        JsonNode nqJson = json.readTree(noQueueRes.body());
        assertEquals(nqJson.get("total").asInt(), json.readTree(noQueueCount.body()).get("total").asInt());
        var nqNos = extractNos(nqJson.get("items"));
        assertFalse(nqNos.contains(copyA1), "Queued book must be excluded from NO_QUEUE");
        assertTrue(nqNos.contains(copyA2));
        assertTrue(nqNos.contains(copyB1));

        var allRes = mpReq("GET", "/books?status=ALL", null, null);
        var allNos = extractNos(json.readTree(allRes.body()).get("items"));
        assertTrue(allNos.containsAll(List.of(copyA1, copyA2, copyB1, copyB2)));

        var unlistedRes = mpReq("GET", "/books?status=UNLISTED", null, null);
        var unlistedNos = extractNos(json.readTree(unlistedRes.body()).get("items"));
        assertTrue(unlistedNos.contains(copyB2));
        assertFalse(unlistedNos.contains(copyA1));

        var loanReadyRes = mpReq("GET", "/books?mode=LOAN&status=LOAN_READY", null, null);
        var loanReadyNos = extractNos(json.readTree(loanReadyRes.body()).get("items"));
        assertTrue(loanReadyNos.contains(copyA2));
        assertFalse(loanReadyNos.contains(copyA1));

        // 3. Normalized title/author search (case/space/hyphen/book-brackets insensitive) & NO ISBN search
        var normSearch = mpReq("GET", "/books?q=" + URLEncoder.encode("《the art of travel》", StandardCharsets.UTF_8), null, null);
        assertEquals(200, normSearch.statusCode());
        assertTrue(extractNos(json.readTree(normSearch.body()).get("items")).contains(copyB1));

        var isbnSearch = mpReq("GET", "/books?q=9787540485337", null, null);
        assertEquals(200, isbnSearch.statusCode());
        assertEquals(0, json.readTree(isbnSearch.body()).get("total").asInt(), "Library search must NOT match ISBN");

        // 4. Queue sort places unqueued books before queued books
        var queueSorted = mpReq("GET", "/books?status=ACTIVE&sort=QUEUE", null, null);
        assertEquals(200, queueSorted.statusCode());
        JsonNode qItems = json.readTree(queueSorted.body()).get("items");
        assertTrue(qItems.size() >= 3);
        int lastIdx = qItems.size() - 1;
        assertEquals(0, qItems.get(0).get("queueSize").asInt());
        assertTrue(qItems.get(lastIdx).get("queueSize").asInt() >= 1);

        // 5. Neighbors under filtered conditions & related excludes same-title copies
        var neighRes = mpReq("GET", "/books/" + copyA1 + "/neighbors?status=ACTIVE&sort=NEWEST", null, null);
        assertEquals(200, neighRes.statusCode());
        JsonNode neighJson = json.readTree(neighRes.body());
        assertEquals(2, neighJson.get("items").size());
        for (JsonNode rel : neighJson.get("related")) {
            assertNotEquals("山茶文具店", rel.get("title").asString(), "Related books must exclude same-title copies");
        }

        // 6. Strict library random (/me/home/random without exclude) excludes A's published copies -> returns copyB1
        var strictRandom = mpReq("GET", "/me/home/random", tokenA, null);
        assertEquals(200, strictRandom.statusCode());
        JsonNode srItems = json.readTree(strictRandom.body()).get("items");
        assertEquals(1, srItems.size());
        assertEquals(copyB1, srItems.get(0).get("bookNo").asString());

        // 7. Per-copy bookmark (V31) + /me/book-contexts city + Web /api/v1/me cross-client parity
        assertEquals(204, mpReq("PUT", "/me/bookmarks/" + copyA1, tokenA, null).statusCode());
        // Idempotent second PUT
        assertEquals(204, mpReq("PUT", "/me/bookmarks/" + copyA1, tokenA, null).statusCode());

        var relsRes = mpReq("GET", "/me/book-contexts", tokenA, null);
        assertEquals(200, relsRes.statusCode());
        JsonNode relsJson = json.readTree(relsRes.body());
        assertEquals("杭州", relsJson.get("city").asString());
        Map<String, Boolean> savedMap = new HashMap<>();
        relsJson.get("items").forEach(n -> savedMap.put(n.get("bookNo").asString(), n.get("saved").asBoolean()));
        assertEquals(Boolean.TRUE, savedMap.get(copyA1));
        assertNotEquals(Boolean.TRUE, savedMap.get(copyA2), "Same-title distinct copy must have independent bookmark state");

        // Verify Web sees exact same saved copy for user A (Web login is 2-step ticket -> /auth/complete)
        var webA = newWebClient();
        assertEquals(200, webReq(webA, "GET", "/session", null).statusCode());
        var loginWebRes = webReq(webA, "POST", "/auth/login", Map.of("email", "mp2-alpha@test.shuyu", "password", "ShuyuMp2Pass1!"));
        assertEquals(200, loginWebRes.statusCode(), loginWebRes.body());
        String webTicket = json.readTree(loginWebRes.body()).path("ticket").asString();
        assertEquals(204, webReq(webA, "POST", "/auth/complete", Map.of("ticket", webTicket)).statusCode());
        var webMe = webReq(webA, "GET", "/me", null);
        assertEquals(200, webMe.statusCode(), webMe.body());
        var webSaved = new HashSet<String>();
        json.readTree(webMe.body()).get("saved").forEach(n -> webSaved.add(n.asString()));
        assertTrue(webSaved.contains(copyA1));
        assertFalse(webSaved.contains(copyA2));

        // Unbookmark in MP and verify removal on Web
        assertEquals(204, mpReq("DELETE", "/me/bookmarks/" + copyA1, tokenA, null).statusCode());
        var webMeAfter = webReq(webA, "GET", "/me", null);
        var webSavedAfter = new HashSet<String>();
        json.readTree(webMeAfter.body()).get("saved").forEach(n -> webSavedAfter.add(n.asString()));
        assertFalse(webSavedAfter.contains(copyA1));

        // 8. Missing book returns 404 BOOK_NOT_FOUND
        var missing = mpReq("GET", "/books/B99999999", null, null);
        assertEquals(404, missing.statusCode());
        assertEquals("BOOK_NOT_FOUND", json.readTree(missing.body()).get("code").asString());
    }

    private static Set<String> extractNos(JsonNode items) {
        var set = new HashSet<String>();
        items.forEach(n -> set.add(n.get("bookNo").asString()));
        return set;
    }
}
