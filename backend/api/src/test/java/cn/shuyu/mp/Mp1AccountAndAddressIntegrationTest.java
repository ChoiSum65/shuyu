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
 * MP1 full-stack real HTTP + isolated PostgreSQL schema integration suite:
 * covers agreement version validation, email normalization/duplicate conflict,
 * V19 profile edit boundary checks & cross-client sync, V20 public profile privacy
 * isolation & 404, V21/V22 address defaults/re-promotion/cross-account isolation,
 * and E10 account switching / logout token revocation.
 */
@SpringBootTest(classes = ShuyuApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class Mp1AccountAndAddressIntegrationTest {

    private static final String SCHEMA = "test_mp1_int_" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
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
            tempMediaDir = Files.createTempDirectory("shuyu-mp1-int-media-");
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
        r.add("M0_PASSWORD", () -> "local-mp1-int-pass");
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

    @Test
    void mp1AuthAgreementProfilePublicIsolationAndAddressBookRules() throws Exception {
        // 1. Agreement version validation & email normalization/duplicate checks (V14 / V15 / V16)
        var sess = json.readTree(mp("GET", "/session", null, null).body());
        String ver = sess.path("agreementVersion").asString();
        assertFalse(ver.isBlank());

        var badVer = mp("POST", "/auth/register", null, Map.of(
            "email", "v15@test.shuyu", "password", "Pass1234", "confirm", "Pass1234", "agreementVersion", "outdated"));
        assertEquals(422, badVer.statusCode(), badVer.body());

        var regA = mp("POST", "/auth/register", null, Map.of(
            "email", "  MP1-Alpha@Test.Shuyu ", "password", "Alpha1234", "confirm", "Alpha1234", "agreementVersion", ver));
        assertEquals(200, regA.statusCode(), regA.body());
        var authA = json.readTree(regA.body());
        String tokenA = authA.path("token").asString();
        String publicIdA = authA.path("user").path("publicId").asString();
        assertTrue(authA.path("user").path("name").asString().startsWith("读者_"));

        // Duplicate email with different case/whitespace -> 409 EMAIL_TAKEN
        var dupReg = mp("POST", "/auth/register", null, Map.of(
            "email", "mp1-alpha@test.shuyu", "password", "Other123", "confirm", "Other123", "agreementVersion", ver));
        assertEquals(409, dupReg.statusCode(), dupReg.body());

        // Unknown email and wrong password return identical generic message (V14-05)
        var badPass = mp("POST", "/auth/login", null, Map.of("email", "mp1-alpha@test.shuyu", "password", "wrong"));
        var unknownMail = mp("POST", "/auth/login", null, Map.of("email", "nobody@test.shuyu", "password", "wrong"));
        assertEquals(401, badPass.statusCode());
        assertEquals(401, unknownMail.statusCode());
        assertEquals(
            json.readTree(badPass.body()).path("message").asString(),
            json.readTree(unknownMail.body()).path("message").asString());

        // 2. V19 Profile boundary validation & cross-client sync via POST /mp/v1/me/profile/edit
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "甲", "avatar", 2, "bio", "")).statusCode());
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "一二三四五六七八九十甲乙丙", "avatar", 2, "bio", "")).statusCode());
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "晓舟😊", "avatar", 2, "bio", "")).statusCode());
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "晓舟", "avatar", 16, "bio", "")).statusCode());
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "晓舟", "avatar", 2, "bio", "加微:abc123")).statusCode());
        assertEquals(422, mp("POST", "/me/profile/edit", tokenA, Map.of("name", "晓舟", "avatar", 2, "bio", "a".repeat(61))).statusCode());

        var editOk = mp("POST", "/me/profile/edit", tokenA, Map.of(
            "name", "林间慢读", "avatar", 7, "bio", "喜欢在雨天读实体书与地方志"));
        assertEquals(200, editOk.statusCode(), editOk.body());

        // Web public reader endpoint immediately reflects new nickname, avatar & bio without leaking private fields (V20)
        var webGuest = newWebClient();
        var webPubRes = req(webGuest, "GET", "/api/v1/readers/" + publicIdA, null, Map.of());
        assertEquals(200, webPubRes.statusCode(), webPubRes.body());
        var pubBody = json.readTree(webPubRes.body());
        assertEquals("林间慢读", pubBody.path("reader").path("name").asString());
        assertEquals(7, pubBody.path("reader").path("avatar").asInt());
        assertEquals("喜欢在雨天读实体书与地方志", pubBody.path("reader").path("bio").asString());
        // Strict privacy isolation: public profile JSON must never contain private keys or email
        assertFalse(webPubRes.body().contains("mp1-alpha@test.shuyu"));
        assertTrue(pubBody.path("addresses").isMissingNode());
        assertTrue(pubBody.path("tasks").isMissingNode());
        assertTrue(pubBody.path("credits").isMissingNode());
        assertTrue(pubBody.path("used").isMissingNode());
        assertTrue(pubBody.path("unread").isMissingNode());

        // Unknown public reader returns 404 READER_NOT_FOUND
        var missingReader = mp("GET", "/readers/r_nonexistent_000", null, null);
        assertEquals(404, missingReader.statusCode());
        assertEquals("READER_NOT_FOUND", json.readTree(missingReader.body()).path("code").asString());

        // 3. V21/V22 Address book rules: first auto-default, 3 addresses, set default, delete default re-promotes earliest
        var regRes = mp("GET", "/regions", null, null);
        assertEquals(200, regRes.statusCode());
        assertTrue(json.readTree(regRes.body()).path("items").size() >= 30);

        var add1Res = mp("POST", "/me/addresses", tokenA, Map.of(
            "name", "甲一号", "phone", "13800001111", "province", "浙江省", "city", "杭州",
            "district", "西湖区", "detail", "西溪书屿一号楼 101 室", "tag", "", "primary", false));
        assertEquals(201, add1Res.statusCode(), add1Res.body());
        var addr1 = json.readTree(add1Res.body());
        String id1 = addr1.path("id").asString();
        assertTrue(addr1.path("primary").asBoolean(), "First address must automatically become default");

        var add2Res = mp("POST", "/me/addresses", tokenA, Map.of(
            "name", "乙二号", "phone", "13800002222", "province", "江苏省", "city", "苏州",
            "district", "姑苏区", "detail", "平江路书屿二号 202 室", "tag", "公司", "primary", false));
        assertEquals(201, add2Res.statusCode(), add2Res.body());
        String id2 = json.readTree(add2Res.body()).path("id").asString();

        var add3Res = mp("POST", "/me/addresses", tokenA, Map.of(
            "name", "丙三号", "phone", "13800003333", "province", "江苏省", "city", "南京",
            "district", "鼓楼区", "detail", "中山路书屿三号 303 室", "tag", "家", "primary", false));
        assertEquals(201, add3Res.statusCode(), add3Res.body());
        String id3 = json.readTree(add3Res.body()).path("id").asString();

        // Set addr3 as default -> addr3 moves to index 0 and is sole default
        assertEquals(200, mp("PUT", "/me/addresses/" + id3 + "/default", tokenA, null).statusCode());
        var listAfterSet = json.readTree(mp("GET", "/me/addresses", tokenA, null).body()).path("items");
        assertEquals(id3, listAfterSet.get(0).path("id").asString());
        assertTrue(listAfterSet.get(0).path("primary").asBoolean());
        assertFalse(listAfterSet.get(1).path("primary").asBoolean());

        // Edit addr2 (must not alter default order)
        var edit2 = mp("POST", "/me/addresses/" + id2 + "/edit", tokenA, Map.of(
            "name", "乙二号改", "phone", "13800002222", "province", "江苏省", "city", "苏州",
            "district", "姑苏区", "detail", "平江路书屿二号更新 208 室", "tag", "学校", "primary", false));
        assertEquals(200, edit2.statusCode(), edit2.body());
        assertFalse(json.readTree(edit2.body()).path("primary").asBoolean());

        // Delete default addr3 -> earliest remaining addr1 becomes default (V21-02)
        assertEquals(204, mp("DELETE", "/me/addresses/" + id3, tokenA, null).statusCode());
        var listAfterDel = json.readTree(mp("GET", "/me/addresses", tokenA, null).body()).path("items");
        assertEquals(2, listAfterDel.size());
        assertEquals(id1, listAfterDel.get(0).path("id").asString());
        assertTrue(listAfterDel.get(0).path("primary").asBoolean());

        // 4. E10 Cross-account isolation: Beta cannot read, edit, set-default, or delete Alpha's address
        var authB = json.readTree(mp("POST", "/auth/register", null, Map.of(
            "email", "mp1-beta@test.shuyu", "password", "Beta1234", "confirm", "Beta1234", "agreementVersion", ver)).body());
        String tokenB = authB.path("token").asString();
        assertEquals(404, mp("GET", "/me/addresses/" + id1, tokenB, null).statusCode());
        assertEquals(404, mp("POST", "/me/addresses/" + id1 + "/edit", tokenB, Map.of(
            "name", "越权改", "phone", "13800009999", "province", "浙江省", "city", "杭州",
            "district", "西湖区", "detail", "越权测试地址路 1 号", "tag", "", "primary", false)).statusCode());
        assertEquals(404, mp("PUT", "/me/addresses/" + id1 + "/default", tokenB, null).statusCode());
        assertEquals(404, mp("DELETE", "/me/addresses/" + id1, tokenB, null).statusCode());
        assertEquals(0, json.readTree(mp("GET", "/me/addresses", tokenB, null).body()).path("items").size());

        // 5. Logout revokes Alpha token cleanly
        assertEquals(204, mp("POST", "/auth/logout", tokenA, null).statusCode());
        assertEquals(401, mp("GET", "/me", tokenA, null).statusCode());
        assertEquals(200, mp("GET", "/me", tokenB, null).statusCode());
    }
}
