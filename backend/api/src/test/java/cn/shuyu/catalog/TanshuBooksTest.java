package cn.shuyu.catalog;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.json.JsonMapper;

class TanshuBooksTest {
    private final JsonMapper mapper = new JsonMapper();

    @Test
    void parsesBasicPayloadAndUpgradesCoverToHttps() throws Exception {
        var json = mapper.readTree("""
            {
              "code": 1,
              "msg": "操作成功",
              "data": {
                "title": "Python数据可视化",
                "author": "黑马程序员著",
                "publisher": "人民邮电出版社",
                "pubdate": "2021-04-01",
                "img": "http://static.tanshuapi.com/isbn/202210/16466262306af163.jpg",
                "keyword": "高职高专教材计算机教材",
                "class": "",
                "summary": "介绍Python数据可视化相关知识"
              }
            }
            """);
        var edition = TanshuBooks.parse(json).orElseThrow();
        assertEquals("Python数据可视化", edition.title());
        assertEquals("黑马程序员著", edition.author());
        assertEquals("人民邮电出版社", edition.publisher());
        assertEquals("2021", edition.year());
        assertEquals("学习教育", edition.category());
        assertEquals("https://static.tanshuapi.com/isbn/202210/16466262306af163.jpg", edition.coverKey());
    }

    @Test
    void mapCategoriesWithoutGuessingUnclassifiedBooks() {
        assertEquals("小说", BookCategories.infer("I313.45", "", "", ""));
        assertEquals("小说", BookCategories.infer("", "Science fiction", "", ""));
        assertEquals("少儿绘本", BookCategories.infer("I287.45", "", "", ""));
        assertEquals("历史传记", BookCategories.infer("", "传记", "", ""));
        assertEquals("人文社科", BookCategories.infer("C91", "", "", ""));
        assertEquals("经管职场", BookCategories.infer("F83", "", "", ""));
        assertEquals("", BookCategories.infer("", "", "未知书名", ""));
        assertEquals(java.util.List.of("人文社科","社科"), BookCategories.storedNames("社科"));
        assertEquals(BookCategories.storedNames("科普科技"), BookCategories.storedNames("科普"));
        assertTrue(BookCategories.supported("其他"));
        assertFalse(BookCategories.supported("全部"));
    }

    @Test
    void mapsClcCategoriesAndRejectsUntrustedCoverHost() throws Exception {
        assertEquals("心理成长", BookCategories.infer("B842", "", "", ""));
        assertEquals("小说", BookCategories.infer("I247.5", "", "", ""));
        assertEquals("艺术漫画", BookCategories.infer("J218.2", "", "", ""));
        assertEquals("生活休闲", BookCategories.infer("TS972.1", "", "", ""));
        assertEquals("科普科技", BookCategories.infer("V271.4", "", "", ""));
        assertEquals("历史传记", BookCategories.infer("K207", "", "", ""));

        var untrustedCover = mapper.readTree("""
            {
              "code": 1,
              "msg": "操作成功",
              "data": {
                "title": "围城",
                "author": "钱锺书",
                "publisher": "人民文学出版社",
                "pubdate": "1991",
                "img": "https://evil.example/cover.jpg",
                "class": "I246.5"
              }
            }
            """);
        var edition = TanshuBooks.parse(untrustedCover).orElseThrow();
        assertEquals("小说", edition.category());
        assertNull(edition.coverKey());
    }

    @Test
    void distinguishesNotFoundFromApiErrors() throws Exception {
        assertTrue(TanshuBooks.parse(mapper.readTree("""
            {"code":0,"msg":"没有查询到相关信息","data":null}
            """)).isEmpty());
        assertTrue(TanshuBooks.parse(mapper.readTree("""
            {"code":213402,"msg":"无数据","data":{}}
            """)).isEmpty());
        assertThrows(IOException.class, () -> TanshuBooks.parse(mapper.readTree("""
            {"code":10001,"msg":"错误的请求KEY"}
            """)));
        assertThrows(IOException.class, () -> TanshuBooks.parse(mapper.readTree("""
            {"code":10012,"msg":"请求超过次数限制"}
            """)));
    }

    @Test
    void fetchesOverHttpWhenConfiguredAndSkipsWhenUnconfigured() throws Exception {
        var unconfigured = new TanshuBooks("", TanshuBooks.DEFAULT_URL, "");
        assertFalse(unconfigured.isConfigured());
        assertTrue(unconfigured.find("9787115545138").isEmpty());

        var querySeen = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/isbn_base/v1/index", exchange -> {
            querySeen.set(exchange.getRequestURI().getRawQuery());
            byte[] body = """
                {"code":1,"msg":"操作成功","data":{"title":"活着","author":"余华","publisher":"作家出版社","pubdate":"2013-11","img":"http://static1.showapi.com/app2/isbn/506/live.jpg","summary":"中国当代文学中的经典作品"}}
                """.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            try (var out = exchange.getResponseBody()) {
                out.write(body);
            }
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort() + "/api/isbn_base/v1/index";
            var client = new TanshuBooks("demo-key", endpoint, "ops@shuyu.test");
            assertTrue(client.isConfigured());
            var hit = client.lookup("9787506365437").orElseThrow();
            assertEquals("TANSHU", hit.source());
            assertEquals("活着", hit.edition().title());
            assertEquals("余华", hit.edition().author());
            assertEquals("2013", hit.edition().year());
            assertEquals("文学", hit.edition().category());
            assertEquals("https://static1.showapi.com/app2/isbn/506/live.jpg", hit.edition().coverKey());
            assertEquals("key=demo-key&isbn=9787506365437", querySeen.get());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void chainsPrimaryAndFallbackProviders() throws Exception {
        var tanshuEdition = new BibliographyProvider.Edition("活着", "余华", "作家出版社", "2012", "文学", null);
        var olEdition = new BibliographyProvider.Edition("Dune", "Frank Herbert", "Ace", "1965", "文学", null);

        var fallbackCalls = new AtomicInteger();
        BibliographyProvider primaryHit = new BibliographyProvider() {
            public String source() { return "TANSHU"; }
            public Optional<Edition> find(String isbn) { return Optional.of(tanshuEdition); }
        };
        BibliographyProvider primaryMiss = new BibliographyProvider() {
            public String source() { return "TANSHU"; }
            public Optional<Edition> find(String isbn) { return Optional.empty(); }
        };
        BibliographyProvider primaryFail = new BibliographyProvider() {
            public String source() { return "TANSHU"; }
            public Optional<Edition> find(String isbn) throws Exception { throw new IOException("quota exceeded"); }
        };
        BibliographyProvider fallbackHit = new BibliographyProvider() {
            public String source() { return "OPEN_LIBRARY"; }
            public Optional<Edition> find(String isbn) {
                fallbackCalls.incrementAndGet();
                return Optional.of(olEdition);
            }
        };
        BibliographyProvider fallbackMiss = new BibliographyProvider() {
            public String source() { return "OPEN_LIBRARY"; }
            public Optional<Edition> find(String isbn) { return Optional.empty(); }
        };

        var r1 = new ChainedBibliography(primaryHit, fallbackHit).lookup("9787506365437").orElseThrow();
        assertEquals("TANSHU", r1.source());
        assertEquals("活着", r1.edition().title());
        assertEquals(0, fallbackCalls.get());

        var r2 = new ChainedBibliography(primaryMiss, fallbackHit).lookup("9780441172719").orElseThrow();
        assertEquals("OPEN_LIBRARY", r2.source());
        assertEquals("Dune", r2.edition().title());
        assertEquals(1, fallbackCalls.get());

        var r3 = new ChainedBibliography(primaryFail, fallbackHit).lookup("9780441172719").orElseThrow();
        assertEquals("OPEN_LIBRARY", r3.source());
        assertEquals(2, fallbackCalls.get());

        assertThrows(IOException.class, () -> new ChainedBibliography(primaryFail, fallbackMiss).lookup("9787000000000"));
        assertTrue(new ChainedBibliography(primaryMiss, fallbackMiss).lookup("9787000000000").isEmpty());
    }

    @Test
    void wiresPrimaryChainedProviderInSpringContext() {
        try (var ctx = new AnnotationConfigApplicationContext()) {
            ctx.setEnvironment(new MockEnvironment()
                    .withProperty("shuyu.catalog.tanshu.key", "test-key")
                    .withProperty("shuyu.catalog.contact", "ops@shuyu.test"));
            ctx.register(org.springframework.context.support.PropertySourcesPlaceholderConfigurer.class,
                    TanshuBooks.class, OpenLibrary.class, ChainedBibliography.class);
            ctx.refresh();
            var primary = ctx.getBean(BibliographyProvider.class);
            assertInstanceOf(ChainedBibliography.class, primary);
            assertTrue(ctx.getBean(TanshuBooks.class).isConfigured());
        }
    }
}
