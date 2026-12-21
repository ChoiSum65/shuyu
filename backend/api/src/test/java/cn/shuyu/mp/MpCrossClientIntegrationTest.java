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
 * Full-stack real HTTP + real PostgreSQL (isolated temporary schema) integration test.
 * Exercises Tomcat, Spring Session SHUYU Cookie, Spring Security dual filter chains,
 * RequestId, DeadlineCheck, WeChat identity binding/rotation/conflict, all 4 POST edit
 * aliases, raw binary + multipart media upload, idempotent publishing, and bi-directional
 * Web <-> Mini Program handoffs with third-party 403 isolation and credit settlement.
 */
@SpringBootTest(classes = ShuyuApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class MpCrossClientIntegrationTest {

    private static final String SCHEMA = "test_mp_int_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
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
            tempMediaDir = Files.createTempDirectory("shuyu-mp-int-media-");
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
        r.add("M0_PASSWORD", () -> "local-int-test-pass");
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

    private URI uri(String path) {
        return URI.create("http://127.0.0.1:" + port + path);
    }

    private HttpClient newWebClient() {
        return HttpClient.newBuilder().cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL)).build();
    }

    private HttpResponse<String> req(HttpClient client, String method, String path, Object body, Map<String, String> headers) throws Exception {
        var b = HttpRequest.newBuilder(uri(path));
        if (headers != null) headers.forEach(b::header);
        if (body == null) {
            b.method(method, HttpRequest.BodyPublishers.noBody());
        } else if (body instanceof byte[] raw) {
            b.method(method, HttpRequest.BodyPublishers.ofByteArray(raw));
        } else {
            b.header("Content-Type", "application/json");
            b.method(method, HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
        }
        return client.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private HttpResponse<String> mp(String method, String path, String token, Object body) throws Exception {
        Map<String, String> h = token == null ? Map.of() : Map.of("Authorization", "Bearer " + token);
        return req(mpHttp, method, "/mp/v1" + path, body, h);
    }

    private HttpResponse<String> web(HttpClient client, String method, String path, Object body) throws Exception {
        Map<String, String> h = Map.of();
        if (!"GET".equals(method)) {
            var s = json.readTree(req(client, "GET", "/api/v1/session", null, Map.of()).body());
            h = Map.of("X-CSRF-TOKEN", s.path("csrf").asString());
        }
        return req(client, method, "/api/v1" + path, body, h);
    }

    private byte[] tinyJpeg() throws Exception {
        var img = new BufferedImage(32, 48, BufferedImage.TYPE_INT_RGB);
        var g = img.createGraphics();
        g.setColor(new Color(0x10, 0x64, 0x51));
        g.fillRect(0, 0, 32, 48);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpg", out);
        return out.toByteArray();
    }

    private byte[] multipartBody(String boundary, String fieldName, String filename, String contentType, byte[] data) throws Exception {
        var out = new ByteArrayOutputStream();
        out.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(("Content-Disposition: form-data; name=\"" + fieldName + "\"; filename=\"" + filename + "\"\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(("Content-Type: " + contentType + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(data);
        out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return out.toByteArray();
    }

    private String webRegister(HttpClient client, String email, String password) throws Exception {
        var s = json.readTree(req(client, "GET", "/api/v1/session", null, Map.of()).body());
        String ver = s.path("agreementVersion").asString();
        var t = web(client, "POST", "/auth/register", Map.of(
            "email", email, "password", password, "confirm", password, "agreementVersion", ver));
        assertEquals(200, t.statusCode(), t.body());
        String ticket = json.readTree(t.body()).path("ticket").asString();
        var c = web(client, "POST", "/auth/complete", Map.of("ticket", ticket));
        assertEquals(204, c.statusCode(), c.body());
        var after = json.readTree(req(client, "GET", "/api/v1/session", null, Map.of()).body());
        return after.path("user").path("publicId").asString();
    }

    private JsonNode mpRegister(String email, String password) throws Exception {
        var s = json.readTree(mp("GET", "/session", null, null).body());
        String ver = s.path("agreementVersion").asString();
        var res = mp("POST", "/auth/register", null, Map.of(
            "email", email, "password", password, "confirm", password, "agreementVersion", ver));
        assertEquals(200, res.statusCode(), res.body());
        return json.readTree(res.body());
    }

    private String addAddressMp(String token, String name, String province, String city, String district) throws Exception {
        var res = mp("POST", "/me/addresses", token, Map.of(
            "name", name, "phone", "13800001234", "province", province, "city", city,
            "district", district, "detail", "书屿测试路 88 号 101 室", "tag", "家", "primary", true));
        assertEquals(201, res.statusCode(), res.body());
        return json.readTree(res.body()).path("id").asString();
    }

    private String addAddressWeb(HttpClient client, String name, String province, String city, String district) throws Exception {
        var res = web(client, "POST", "/me/addresses", Map.of(
            "name", name, "phone", "13800005678", "province", province, "city", city,
            "district", district, "detail", "书屿西湖路 66 号 202 室", "tag", "家", "primary", true));
        assertEquals(201, res.statusCode(), res.body());
        return json.readTree(res.body()).path("id").asString();
    }

    @Test
    void fullMp0SuiteAuthIsolationBindingPublishEditsAndBiDirectionalHandoff() throws Exception {
        // 1. Auth chain isolation
        var anonRes = mp("GET", "/session", null, null);
        assertEquals(200, anonRes.statusCode());
        var anonSession = json.readTree(anonRes.body());
        assertTrue(anonSession.path("user").isNull());
        assertFalse(anonSession.path("serverTime").asString().isBlank());

        var badTok = mp("GET", "/session", "invalid_tok", null);
        assertEquals(401, badTok.statusCode());
        assertEquals("SESSION_INVALID", json.readTree(badTok.body()).path("code").asString());

        // Register user A (Alpha) on Web
        var webA = newWebClient();
        String publicIdA = webRegister(webA, "alpha@test.shuyu", "Alpha1234");
        assertFalse(publicIdA.isBlank());

        // Web SHUYU Cookie sent to /mp/v1/me MUST be rejected (stateless Bearer-only chain)
        var cookieToMp = req(webA, "GET", "/mp/v1/me", null, Map.of());
        assertEquals(401, cookieToMp.statusCode());
        assertEquals("SESSION_REQUIRED", json.readTree(cookieToMp.body()).path("code").asString());

        // Alpha logs into MP with existing Web email/password
        var mpLoginRes = mp("POST", "/auth/login", null, Map.of("email", "alpha@test.shuyu", "password", "Alpha1234"));
        assertEquals(200, mpLoginRes.statusCode(), mpLoginRes.body());
        var mpLoginA = json.readTree(mpLoginRes.body());
        String tokenA = mpLoginA.path("token").asString();
        assertEquals(publicIdA, mpLoginA.path("user").path("publicId").asString());

        // PATCH on /mp/v1 MUST be denied
        var patchDenied = mp("PATCH", "/me/profile", tokenA, Map.of("name", "甲测试", "avatar", 1, "bio", "简介"));
        assertEquals(403, patchDenied.statusCode());

        // 2. WeChat identity binding to existing Web account + token rotation + 409 conflict
        var ex1Res = mp("POST", "/auth/wechat/exchange", null, Map.of("code", "wx_stub:alpha_open"));
        assertEquals(200, ex1Res.statusCode(), ex1Res.body());
        var ex1 = json.readTree(ex1Res.body());
        assertFalse(ex1.path("bound").asBoolean());
        assertTrue(ex1.path("simulated").asBoolean());
        String ticketA = ex1.path("bindingTicket").asString();

        var bindRes = mp("POST", "/auth/wechat/bind", tokenA, Map.of("bindingTicket", ticketA, "publicId", publicIdA));
        assertEquals(200, bindRes.statusCode(), bindRes.body());
        var bindBody = json.readTree(bindRes.body());
        String rotatedTokenA = bindBody.path("token").asString();
        assertNotEquals(tokenA, rotatedTokenA);
        assertTrue(bindBody.path("wechatBound").asBoolean());

        // Pre-rotation token MUST be revoked
        assertEquals(401, mp("GET", "/me", tokenA, null).statusCode());

        // Subsequent WeChat login resolves directly to same reader A
        var ex2 = json.readTree(mp("POST", "/auth/wechat/exchange", null, Map.of("code", "wx_stub:alpha_open")).body());
        assertTrue(ex2.path("bound").asBoolean());
        assertEquals(publicIdA, ex2.path("user").path("publicId").asString());

        // Re-consuming old ticket MUST fail with 409 BINDING_TICKET_EXPIRED
        var replayRes = mp("POST", "/auth/wechat/bind", rotatedTokenA,
            Map.of("bindingTicket", ticketA, "publicId", publicIdA));
        assertEquals(409, replayRes.statusCode());
        assertEquals("BINDING_TICKET_EXPIRED", json.readTree(replayRes.body()).path("code").asString());

        // Attempting to bind a different WeChat identity to already-bound Alpha MUST fail with 409 READER_ALREADY_BOUND
        String otherTicket = json.readTree(mp("POST", "/auth/wechat/exchange", null, Map.of("code", "wx_stub:alpha_other")).body())
            .path("bindingTicket").asString();
        var readerBoundConflict = mp("POST", "/auth/wechat/bind", rotatedTokenA,
            Map.of("bindingTicket", otherTicket, "publicId", publicIdA));
        assertEquals(409, readerBoundConflict.statusCode(), readerBoundConflict.body());
        assertEquals("READER_ALREADY_BOUND", json.readTree(readerBoundConflict.body()).path("code").asString());

        // 3. POST edit #1 (profile) & POST edit #2 (address) + cross-read on Web
        var profEdit = mp("POST", "/me/profile/edit", rotatedTokenA, Map.of("name", "甲读者", "avatar", 3, "bio", "喜欢实体书漂流"));
        assertEquals(200, profEdit.statusCode(), profEdit.body());
        assertEquals("甲读者", json.readTree(web(webA, "GET", "/readers/" + publicIdA, null).body()).path("reader").path("name").asString());

        String addrA = addAddressMp(rotatedTokenA, "甲收件", "浙江省", "杭州", "西湖区");
        var addrEdit = mp("POST", "/me/addresses/" + addrA + "/edit", rotatedTokenA, Map.of(
            "name", "甲新收件", "phone", "13800001234", "province", "浙江省", "city", "杭州",
            "district", "西湖区", "detail", "西溪书屿路 99 号", "tag", "家", "primary", true));
        assertEquals(200, addrEdit.statusCode(), addrEdit.body());
        assertEquals("甲新收件", json.readTree(addrEdit.body()).path("name").asString());

        // 4. MP0-3: Raw binary + multipart media upload, idempotent publish, same ISBN 2 copies, POST edit #3 (book)
        byte[] jpg = tinyJpeg();
        var rawUp = req(mpHttp, "POST", "/mp/v1/media", jpg,
            Map.of("Authorization", "Bearer " + rotatedTokenA, "Content-Type", "image/jpeg"));
        assertEquals(201, rawUp.statusCode(), rawUp.body());
        String img1 = json.readTree(rawUp.body()).path("id").asString();

        String boundary = "----ShuyuMpBoundary12345";
        byte[] mpBytes = multipartBody(boundary, "file", "cover.jpg", "image/jpeg", jpg);
        var multiUp = req(mpHttp, "POST", "/mp/v1/media/upload", mpBytes,
            Map.of("Authorization", "Bearer " + rotatedTokenA, "Content-Type", "multipart/form-data; boundary=" + boundary));
        assertEquals(201, multiUp.statusCode(), multiUp.body());
        String img2 = json.readTree(multiUp.body()).path("id").asString();

        String reqId1 = UUID.randomUUID().toString();
        var draft1 = Map.ofEntries(
            Map.entry("requestId", reqId1), Map.entry("isbn", "9780804429573"),
            Map.entry("title", "《山茶文具店》"), Map.entry("author", "小川糸"),
            Map.entry("publisher", "湖南文艺出版社"), Map.entry("year", "2018"),
            Map.entry("category", "文学"), Map.entry("province", "浙江省"), Map.entry("city", "杭州"),
            Map.entry("mode", "DRIFT"), Map.entry("conditions", List.of("无问题")),
            Map.entry("conditionNote", ""), Map.entry("note", "从杭州出发的第一册实体书"),
            Map.entry("photos", List.of(img1, img2)));

        var pub1 = mp("POST", "/books", rotatedTokenA, draft1);
        assertEquals(201, pub1.statusCode(), pub1.body());
        String bookA1 = json.readTree(pub1.body()).path("bookNo").asString();
        // Repeat same requestId -> exact same bookNo (idempotent)
        var pub1Retry = mp("POST", "/books", rotatedTokenA, draft1);
        assertEquals(201, pub1Retry.statusCode());
        assertEquals(bookA1, json.readTree(pub1Retry.body()).path("bookNo").asString());

        // Same ISBN, fresh requestId -> distinct second copy
        var draft2 = new HashMap<String, Object>(draft1);
        draft2.put("requestId", UUID.randomUUID().toString());
        draft2.put("photos", List.of());
        String bookA2 = json.readTree(mp("POST", "/books", rotatedTokenA, draft2).body()).path("bookNo").asString();
        assertNotEquals(bookA1, bookA2);

        // POST edit #3 (book) - reorder photos and update note, read on Web
        var bookEdit = mp("POST", "/books/" + bookA1 + "/edit", rotatedTokenA,
            Map.of("note", "编辑后的杭州出发寄语，期待下一站", "photos", List.of(img2, img1)));
        assertEquals(200, bookEdit.statusCode(), bookEdit.body());
        var webReadBook = json.readTree(web(webA, "GET", "/books/" + bookA1, null).body());
        assertEquals("山茶文具店", webReadBook.path("title").asString());
        assertEquals("编辑后的杭州出发寄语，期待下一站", webReadBook.path("note").asString());
        assertEquals(img2, webReadBook.path("photos").get(0).asString());

        // 5. Register Beta on MP and Gamma on Web
        var mpAuthB = mpRegister("beta@test.shuyu", "Beta1234");
        String tokenB = mpAuthB.path("token").asString();
        String publicIdB = mpAuthB.path("user").path("publicId").asString();
        // Verify WECHAT_ALREADY_BOUND when two tickets race for same WeChat openId across Beta & Gamma
        String raceTicket1 = json.readTree(mp("POST", "/auth/wechat/exchange", null, Map.of("code", "wx_stub:shared_open")).body())
            .path("bindingTicket").asString();
        String raceTicket2 = json.readTree(mp("POST", "/auth/wechat/exchange", null, Map.of("code", "wx_stub:shared_open")).body())
            .path("bindingTicket").asString();
        var bindBeta = mp("POST", "/auth/wechat/bind", tokenB, Map.of("bindingTicket", raceTicket1, "publicId", publicIdB));
        assertEquals(200, bindBeta.statusCode(), bindBeta.body());
        tokenB = json.readTree(bindBeta.body()).path("token").asString();

        String addrB = addAddressMp(tokenB, "乙收件", "江苏省", "苏州", "姑苏区");

        // Beta cannot join before publishing first book (FIRST_BOOK)
        var blockedJoin = mp("POST", "/books/" + bookA1 + "/queue/me", tokenB, null);
        assertEquals(409, blockedJoin.statusCode());
        assertEquals("FIRST_BOOK", json.readTree(blockedJoin.body()).path("code").asString());

        // Beta supplements book B
        var betaDraft = Map.ofEntries(
            Map.entry("requestId", UUID.randomUUID().toString()), Map.entry("isbn", ""),
            Map.entry("title", "悉达多"), Map.entry("author", "黑塞"),
            Map.entry("publisher", ""), Map.entry("year", ""),
            Map.entry("category", "文学"), Map.entry("province", "江苏省"), Map.entry("city", "苏州"),
            Map.entry("mode", "DRIFT"), Map.entry("conditions", List.of("无问题")),
            Map.entry("conditionNote", ""), Map.entry("note", "苏州放出的补书"),
            Map.entry("photos", List.of()));
        assertEquals(201, mp("POST", "/books", tokenB, betaDraft).statusCode());

        // Beta cannot edit Alpha's copy -> 403
        assertEquals(403, mp("POST", "/books/" + bookA1 + "/edit", tokenB,
            Map.of("note", "越权修改测试", "photos", List.of())).statusCode());

        // Gamma registers on Web and publishes a book
        var webC = newWebClient();
        String publicIdC = webRegister(webC, "gamma@test.shuyu", "Gamma1234");
        String tokenC = json.readTree(mp("POST", "/auth/login", null, Map.of("email", "gamma@test.shuyu", "password", "Gamma1234")).body())
            .path("token").asString();
        var wechatConflict = mp("POST", "/auth/wechat/bind", tokenC, Map.of("bindingTicket", raceTicket2, "publicId", publicIdC));
        assertEquals(409, wechatConflict.statusCode(), wechatConflict.body());
        assertEquals("WECHAT_ALREADY_BOUND", json.readTree(wechatConflict.body()).path("code").asString());
        String addrC = addAddressWeb(webC, "丙收件", "江苏省", "南京", "鼓楼区");
        var gammaDraft = new HashMap<String, Object>(betaDraft);
        gammaDraft.put("requestId", UUID.randomUUID().toString());
        gammaDraft.put("title", "看不见的城市");
        assertEquals(201, web(webC, "POST", "/books", gammaDraft).statusCode());

        // Beta joins via MP (idempotent position 1); Gamma joins via Web (position 2)
        assertEquals(1, json.readTree(mp("POST", "/books/" + bookA1 + "/queue/me", tokenB, null).body()).path("position").asInt());
        assertEquals(1, json.readTree(mp("POST", "/books/" + bookA1 + "/queue/me", tokenB, null).body()).path("position").asInt());
        assertEquals(2, json.readTree(web(webC, "POST", "/books/" + bookA1 + "/queue/me", null).body()).path("position").asInt());

        // 6. MP0-4 Forward handoff: Alpha (Web) invites -> Beta (MP) accepts -> Alpha (Web) dispatches -> Beta (MP) confirms
        var cand1 = json.readTree(web(webA, "GET", "/books/" + bookA1 + "/candidates", null).body()).path("candidate");
        var inv1Res = web(webA, "POST", "/books/" + bookA1 + "/cycles", Map.of(
            "entryId", cand1.path("entryId").asString(),
            "position", cand1.path("position").asInt(),
            "revision", cand1.path("revision").asLong()));
        assertEquals(200, inv1Res.statusCode(), inv1Res.body());
        var invited1 = json.readTree(inv1Res.body());
        String cycle1 = invited1.path("cycleId").asString();
        assertEquals("INVITED", invited1.path("phase").asString());
        assertTrue(invited1.path("outbound").isNull());

        // Third-party Gamma gets 403
        var gammaDenied = web(webC, "GET", "/cycles/" + cycle1, null);
        assertEquals(403, gammaDenied.statusCode());
        assertEquals("NOT_PARTICIPANT", json.readTree(gammaDenied.body()).path("code").asString());

        // Beta accepts on MP
        var acc1Res = mp("POST", "/cycles/" + cycle1 + "/accept", tokenB, Map.of("addressId", addrB));
        assertEquals(200, acc1Res.statusCode(), acc1Res.body());
        var accepted1 = json.readTree(acc1Res.body());
        String leg1 = accepted1.path("legId").asString();
        assertEquals("AWAITING_DISPATCH", accepted1.path("phase").asString());
        assertEquals("乙收件", accepted1.path("outbound").path("name").asString());

        // Alpha dispatches IN_PERSON on Web
        var disp1 = json.readTree(web(webA, "POST", "/legs/" + leg1 + "/dispatch", Map.of("method", "IN_PERSON")).body());
        String delivRev1 = disp1.path("delivery").path("revision").asString();
        assertEquals("IN_TRANSIT", disp1.path("phase").asString());

        // Beta confirms receipt on MP
        var conf1Res = mp("POST", "/legs/" + leg1 + "/confirm", tokenB, Map.of("revision", delivRev1));
        assertEquals(200, conf1Res.statusCode(), conf1Res.body());
        assertEquals(2, json.readTree(conf1Res.body()).path("station").asInt());

        // Cycle closed (address closed), Alpha earns +1 credit
        assertEquals(409, mp("GET", "/cycles/" + cycle1, tokenB, null).statusCode());
        assertEquals(1, json.readTree(mp("GET", "/me", rotatedTokenA, null).body()).path("credits").asInt());

        // 7. MP0-4 Reverse handoff: Beta (MP) finishes & invites -> Gamma (Web) accepts -> Beta (MP) dispatches + POST edit #4 -> Gamma (Web) confirms
        assertEquals(204, mp("POST", "/books/" + bookA1 + "/finish", tokenB, Map.of("station", 2)).statusCode());

        var cand2 = json.readTree(mp("GET", "/books/" + bookA1 + "/candidates", tokenB, null).body()).path("candidate");
        var inv2 = json.readTree(mp("POST", "/books/" + bookA1 + "/cycles", tokenB, Map.of(
            "entryId", cand2.path("entryId").asString(),
            "position", cand2.path("position").asInt(),
            "revision", cand2.path("revision").asLong())).body());
        String cycle2 = inv2.path("cycleId").asString();

        // Alpha (no longer participant of round 2) gets 403 on MP
        assertEquals(403, mp("GET", "/cycles/" + cycle2, rotatedTokenA, null).statusCode());

        // Gamma accepts on Web
        var acc2 = json.readTree(web(webC, "POST", "/cycles/" + cycle2 + "/accept", Map.of("addressId", addrC)).body());
        String leg2 = acc2.path("legId").asString();

        // Beta dispatches EXPRESS on MP, then edits to IN_PERSON via POST edit #4
        var disp2 = json.readTree(mp("POST", "/legs/" + leg2 + "/dispatch", tokenB,
            Map.of("method", "EXPRESS", "tracking", "SF1234567890")).body());
        String rev2a = disp2.path("delivery").path("revision").asString();

        var edit2Res = mp("POST", "/legs/" + leg2 + "/delivery/edit", tokenB,
            Map.of("method", "IN_PERSON", "revision", rev2a));
        assertEquals(200, edit2Res.statusCode(), edit2Res.body());
        String rev2b = json.readTree(edit2Res.body()).path("delivery").path("revision").asString();
        assertNotEquals(rev2a, rev2b);

        // Stale revision rejected with 409
        assertEquals(409, web(webC, "POST", "/legs/" + leg2 + "/confirm", Map.of("revision", rev2a)).statusCode());

        // Latest revision confirms on Web
        var conf2Res = web(webC, "POST", "/legs/" + leg2 + "/confirm", Map.of("revision", rev2b));
        assertEquals(200, conf2Res.statusCode(), conf2Res.body());
        assertEquals(3, json.readTree(conf2Res.body()).path("station").asInt());

        // Credit & quota verification: relay Beta earns 0 credit, frees slot (used=0); Alpha stays 1
        var meBetaAfter = json.readTree(mp("GET", "/me", tokenB, null).body());
        assertEquals(0, meBetaAfter.path("credits").asInt());
        assertEquals(0, meBetaAfter.path("used").asInt());
        assertEquals(1, json.readTree(mp("GET", "/me", rotatedTokenA, null).body()).path("credits").asInt());

        // 8. Logout revokes MP token without touching Web session
        assertEquals(204, mp("POST", "/auth/logout", rotatedTokenA, null).statusCode());
        assertEquals(401, mp("GET", "/me", rotatedTokenA, null).statusCode());
        assertEquals(200, web(webA, "GET", "/me", null).statusCode());
    }
}
