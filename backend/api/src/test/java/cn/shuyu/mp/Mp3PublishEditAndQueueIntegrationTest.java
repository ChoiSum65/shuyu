package cn.shuyu.mp;

import static org.junit.jupiter.api.Assertions.*;

import cn.shuyu.ShuyuApplication;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.DriverManager;
import java.util.*;
import javax.imageio.ImageIO;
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
 * MP3 full-stack real HTTP + isolated PostgreSQL schema integration suite:
 * covers V24-V26 publishing validation, title 《》 stripping, idempotent requestId,
 * same-ISBN distinct copies, 3-photo limit & orphan discard, POST /mp/v1/books/{no}/edit
 * publisher-only guard + Web sync, and V12-V13 queue eligibility (FIRST_BOOK / PAUSED / FULL),
 * idempotent queueing, leave & re-queue tail ordering, and V12-07 leave rejection once invited.
 */
@SpringBootTest(classes = ShuyuApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class Mp3PublishEditAndQueueIntegrationTest {

    private static final String SCHEMA = "test_mp3_int_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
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
            tempMediaDir = Files.createTempDirectory("shuyu-mp3-int-media-");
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
        r.add("M0_PASSWORD", () -> "local-mp3-int-pass");
        r.add("server.address", () -> "127.0.0.1");
        r.add("shuyu.catalog.enabled", () -> "false");
        r.add("shuyu.media.root", () -> tempMediaDir.toString());
        r.add("shuyu.mp.wechat.stub-enabled", () -> "true");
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
        if (body instanceof byte[] raw) {
            b.header("Content-Type", "image/jpeg");
            b.method(method, HttpRequest.BodyPublishers.ofByteArray(raw));
        } else if (body != null) {
            b.header("Content-Type", "application/json");
            b.method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body), StandardCharsets.UTF_8));
        } else {
            b.method(method, HttpRequest.BodyPublishers.noBody());
        }
        return mpHttp.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private byte[] tinyJpeg(int rgb) throws Exception {
        var img = new BufferedImage(36, 54, BufferedImage.TYPE_INT_RGB);
        var g = img.createGraphics();
        g.setColor(new Color(rgb));
        g.fillRect(0, 0, 36, 54);
        g.dispose();
        var baos = new ByteArrayOutputStream();
        ImageIO.write(img, "jpg", baos);
        return baos.toByteArray();
    }

    private String uploadPhoto(String token, int rgb) throws Exception {
        var res = mpReq("POST", "/media", token, tinyJpeg(rgb));
        assertEquals(201, res.statusCode(), res.body());
        return json.readTree(res.body()).get("id").asString();
    }

    private String registerMp(String email, String password) throws Exception {
        var s = mpReq("GET", "/session", null, null);
        assertEquals(200, s.statusCode());
        String ver = json.readTree(s.body()).get("agreementVersion").asString();
        var reg = mpReq("POST", "/auth/register", null, Map.of(
                "email", email, "password", password, "confirm", password, "agreementVersion", ver));
        assertEquals(200, reg.statusCode(), reg.body());
        return json.readTree(reg.body()).get("token").asString();
    }

    private Map<String, Object> baseDraft(String requestId, String title, String mode, List<String> photos, String note) {
        var m = new LinkedHashMap<String, Object>();
        m.put("requestId", requestId);
        m.put("isbn", "9780804429573");
        m.put("title", title);
        m.put("author", "钱锺书");
        m.put("publisher", "人民文学出版社");
        m.put("year", "1991");
        m.put("category", "文学");
        m.put("province", "浙江省");
        m.put("city", "杭州");
        m.put("mode", mode);
        m.put("conditions", List.of("无问题"));
        m.put("conditionNote", "");
        m.put("note", note);
        m.put("photos", photos);
        return m;
    }

    @Test
    void mp3PublishValidationIdempotencyEditGuardAndQueueRules() throws Exception {
        String tokenA = registerMp("mp3-alpha@test.shuyu", "Mp3Alpha123!");
        String tokenB = registerMp("mp3-beta@test.shuyu", "Mp3Beta123!");
        String tokenC = registerMp("mp3-gamma@test.shuyu", "Mp3Gamma123!");

        // 1. V24-11 boundary validations: 4-char note 422, contact info 422, 4 photos 422
        assertEquals(422, mpReq("POST", "/books", tokenA,
                baseDraft(UUID.randomUUID().toString(), "《围城》", "DRIFT", List.of(), "四个字呀")).statusCode());
        assertEquals(422, mpReq("POST", "/books", tokenA,
                baseDraft(UUID.randomUUID().toString(), "《围城》", "DRIFT", List.of(), "加微abc12345来领书")).statusCode());

        String p1 = uploadPhoto(tokenA, 0x106451);
        String p2 = uploadPhoto(tokenA, 0x2a7d66);
        String p3 = uploadPhoto(tokenA, 0x7a5934);
        String p4 = uploadPhoto(tokenA, 0x456789);
        assertEquals(422, mpReq("POST", "/books", tokenA,
                baseDraft(UUID.randomUUID().toString(), "《围城》", "DRIFT", List.of(p1, p2, p3, p4), "五个字正好")).statusCode());
        // Discard unused orphan photo p4 cleanly
        assertEquals(204, mpReq("DELETE", "/media/" + p4, tokenA, null).statusCode());

        // 2. Publish with 《围城》 strips brackets, idempotent same requestId returns exact same bookNo
        String reqId1 = UUID.randomUUID().toString();
        var pub1 = mpReq("POST", "/books", tokenA,
                baseDraft(reqId1, "《围城》", "DRIFT", List.of(p1, p2), "五个字正好"));
        assertEquals(201, pub1.statusCode(), pub1.body());
        String bookA1 = json.readTree(pub1.body()).get("bookNo").asString();
        assertTrue(bookA1.matches("B\\d{8}"));

        var pub1Retry = mpReq("POST", "/books", tokenA,
                baseDraft(reqId1, "《围城》", "DRIFT", List.of(p1, p2), "五个字正好"));
        assertEquals(201, pub1Retry.statusCode());
        assertEquals(bookA1, json.readTree(pub1Retry.body()).get("bookNo").asString(), "Idempotent retry must return same bookNo");

        // Second distinct copy with same ISBN gets a distinct permanent bookNo
        var pub2 = mpReq("POST", "/books", tokenA,
                baseDraft(UUID.randomUUID().toString(), "围城", "DRIFT", List.of(), "第二册独立管理，编号不同。"));
        assertEquals(201, pub2.statusCode(), pub2.body());
        String bookA2 = json.readTree(pub2.body()).get("bookNo").asString();
        assertNotEquals(bookA1, bookA2);

        var pub3 = mpReq("POST", "/books", tokenA,
                baseDraft(UUID.randomUUID().toString(), "边城", "LOAN", List.of(), "湘西小城的渡船故事。"));
        assertEquals(201, pub3.statusCode());
        String bookA3 = json.readTree(pub3.body()).get("bookNo").asString();

        // Verify title stripped on public detail & Web /api/v1/books/{no}
        var webDetail1 = mpHttp.send(HttpRequest.newBuilder(URI.create(base() + "/api/v1/books/" + bookA1)).GET().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertEquals(200, webDetail1.statusCode());
        assertEquals("围城", json.readTree(webDetail1.body()).get("title").asString());

        // 3. V26 Publisher-only edit via POST /mp/v1/books/{no}/edit + Web sync
        var forbidEdit = mpReq("POST", "/books/" + bookA1 + "/edit", tokenB, Map.of("note", "他人越权修改", "photos", List.of()));
        assertEquals(403, forbidEdit.statusCode(), "Non-publisher must receive 403 EDIT_FORBIDDEN");
        assertEquals("EDIT_FORBIDDEN", json.readTree(forbidEdit.body()).get("code").asString());

        var editOk = mpReq("POST", "/books/" + bookA1 + "/edit", tokenA,
                Map.of("note", "修订后的放书寄语，欢迎下一位读者接力。", "photos", List.of(p3, p1)));
        assertEquals(200, editOk.statusCode(), editOk.body());

        var webDetailAfterEdit = mpHttp.send(HttpRequest.newBuilder(URI.create(base() + "/api/v1/books/" + bookA1)).GET().build(),
                HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        JsonNode editedBook = json.readTree(webDetailAfterEdit.body());
        assertEquals("修订后的放书寄语，欢迎下一位读者接力。", editedBook.get("note").asString());
        assertEquals(2, editedBook.get("photos").size());
        assertEquals(p3, editedBook.get("photos").get(0).asString(), "First photo must be updated cover p3");

        // 4. V12 / V13 FIRST_BOOK block -> publish 1 LOAN book -> unlocked without increasing credits
        var ctxFirst = mpReq("GET", "/me/books/" + bookA1 + "/context", tokenB, null);
        assertEquals(200, ctxFirst.statusCode());
        assertEquals("FIRST_BOOK", json.readTree(ctxFirst.body()).get("block").asString());
        var joinFirstBlock = mpReq("POST", "/books/" + bookA1 + "/queue/me", tokenB, Map.of());
        assertEquals(409, joinFirstBlock.statusCode());
        assertEquals("FIRST_BOOK", json.readTree(joinFirstBlock.body()).get("code").asString());

        // B publishes 1 LOAN book -> unlocks queueing, credits remain 0 (V24-06)
        var pubB = mpReq("POST", "/books", tokenB,
                baseDraft(UUID.randomUUID().toString(), "呼兰河传", "LOAN", List.of(), "借阅书同样能取得排队资格。"));
        assertEquals(201, pubB.statusCode());
        String bookB1 = json.readTree(pubB.body()).get("bookNo").asString();
        assertEquals(0, json.readTree(mpReq("GET", "/me", tokenB, null).body()).get("credits").asInt());

        // C also publishes 1 book so C can queue
        assertEquals(201, mpReq("POST", "/books", tokenC,
                baseDraft(UUID.randomUUID().toString(), "朝花夕拾", "DRIFT", List.of(), "鲁迅散文集。")).statusCode());

        // 5. V12-05 idempotent queueing + V12-04 FULL quota block at 3rd book
        var joinB1 = mpReq("POST", "/books/" + bookA1 + "/queue/me", tokenB, Map.of());
        assertEquals(200, joinB1.statusCode());
        assertEquals(1, json.readTree(joinB1.body()).get("position").asInt());
        // Repeat join returns exact same position 1 without duplicate entry
        var joinB1Dup = mpReq("POST", "/books/" + bookA1 + "/queue/me", tokenB, Map.of());
        assertEquals(200, joinB1Dup.statusCode());
        assertEquals(1, json.readTree(joinB1Dup.body()).get("position").asInt());

        assertEquals(200, mpReq("POST", "/books/" + bookA2 + "/queue/me", tokenB, Map.of()).statusCode());
        var joinFull = mpReq("POST", "/books/" + bookA3 + "/queue/me", tokenB, Map.of());
        assertEquals(409, joinFull.statusCode());
        assertEquals("FULL", json.readTree(joinFull.body()).get("code").asString());

        // 6. V12-06 B=1st, C=2nd -> B leaves -> C becomes 1st -> B rejoins at 2nd (tail)
        var joinC1 = mpReq("POST", "/books/" + bookA1 + "/queue/me", tokenC, Map.of());
        assertEquals(200, joinC1.statusCode());
        assertEquals(2, json.readTree(joinC1.body()).get("position").asInt());

        String entryB = json.readTree(mpReq("GET", "/me/books/" + bookA1 + "/context", tokenB, null).body())
                .get("entryId").asString();
        assertEquals(204, mpReq("DELETE", "/books/" + bookA1 + "/queue/me?entryId=" + entryB, tokenB, null).statusCode());

        assertEquals(1, json.readTree(mpReq("GET", "/me/books/" + bookA1 + "/context", tokenC, null).body())
                .get("queuePosition").asInt(), "C must advance to 1st after B leaves");
        var rejoinB = mpReq("POST", "/books/" + bookA1 + "/queue/me", tokenB, Map.of());
        assertEquals(200, rejoinB.statusCode());
        assertEquals(2, json.readTree(rejoinB.body()).get("position").asInt(), "Rejoining must place B at tail (2nd)");

        // 7. V12-07 Once invited by holder A, C cannot bypass invitation via ordinary DELETE queue/me
        String entryC = json.readTree(mpReq("GET", "/me/books/" + bookA1 + "/context", tokenC, null).body())
                .get("entryId").asString();
        var candRes = mpReq("GET", "/books/" + bookA1 + "/candidates", tokenA, null);
        assertEquals(200, candRes.statusCode());
        JsonNode cand0 = json.readTree(candRes.body()).path("candidate");
        var inviteRes = mpReq("POST", "/books/" + bookA1 + "/cycles", tokenA, Map.of(
                "entryId", cand0.path("entryId").asString(),
                "position", cand0.path("position").asInt(),
                "revision", cand0.path("revision").asLong()));
        assertEquals(200, inviteRes.statusCode(), inviteRes.body());

        var bypassLeave = mpReq("DELETE", "/books/" + bookA1 + "/queue/me?entryId=" + entryC, tokenC, null);
        assertEquals(409, bypassLeave.statusCode(), "Invited reader must NOT bypass invitation via leave queue");
        assertEquals("PHASE_CHANGED", json.readTree(bypassLeave.body()).get("code").asString());

        // 8. V13 PAUSED after unlisting own last live book -> supplement publish restores eligibility
        // First free one quota slot for B so we observe PAUSED rather than FULL
        String entryB2 = json.readTree(mpReq("GET", "/me/books/" + bookA2 + "/context", tokenB, null).body())
                .get("entryId").asString();
        assertEquals(204, mpReq("DELETE", "/books/" + bookA2 + "/queue/me?entryId=" + entryB2, tokenB, null).statusCode());

        var archPreview = mpReq("GET", "/me/books/" + bookB1 + "/archive", tokenB, null);
        String rev = json.readTree(archPreview.body()).get("revision").asString();
        assertEquals(204, mpReq("POST", "/me/books/" + bookB1 + "/archive", tokenB, Map.of(
                "action", "UNLIST", "reason", "我不再想继续漂流了", "revision", rev)).statusCode());

        var pausedCtx = json.readTree(mpReq("GET", "/me/books/" + bookA3 + "/context", tokenB, null).body());
        assertEquals("PAUSED", pausedCtx.get("block").asString());
        assertFalse(pausedCtx.get("graceUntil").isNull(), "PAUSED with existing queue must expose graceUntil");

        // Supplement publish a new book -> PAUSED cleared immediately
        assertEquals(201, mpReq("POST", "/books", tokenB,
                baseDraft(UUID.randomUUID().toString(), "白洋淀纪事", "DRIFT", List.of(), "补放一本书恢复排队资格。")).statusCode());
        var resumedJoin = mpReq("POST", "/books/" + bookA3 + "/queue/me", tokenB, Map.of());
        assertEquals(200, resumedJoin.statusCode(), resumedJoin.body());
    }
}
