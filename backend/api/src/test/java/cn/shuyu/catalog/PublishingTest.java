package cn.shuyu.catalog;

import static org.junit.jupiter.api.Assertions.*;
import cn.shuyu.ApiProblem;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class PublishingTest {
    @Test void canonicalIsbn() {
        assertEquals("9780804429573", Editions.normalize("ISBN-10: 0-8044-2957-x"));
        assertEquals("9780804429573", Editions.normalize("978 080 442 9573"));
        for(var bad : new String[]{"1234567890","9780804429574","9770804429574","X080442957"})
            assertThrows(ApiProblem.class,()->Editions.normalize(bad));
    }
    @Test void optionalNoteAndPublicTextLimits(){
        assertEquals("",Publishing.publicText("note",null));
        assertEquals(5,Publishing.publicText("note","书屿的朋友").length());
        assertDoesNotThrow(()->Publishing.publicText("note","书".repeat(500)));
        assertThrows(ApiProblem.class,()->Publishing.publicText("conditionNote","书".repeat(51)));
        for(var bad : new String[]{"书".repeat(501),"你好","微 信：hello","电话 １３８００００００００","https://example.test"})
            assertThrows(ApiProblem.class,()->Publishing.publicText("note",bad));
    }
    @Test void providerMetadataAndMissingCover(){
        var mapper=new JsonMapper();
        var row=mapper.readTree("""
          {"ISBN:9780804429573":{"title":"海边的书","authors":[{"name":"小叶"}],
            "publish_date":"March 1999","publishers":[{"name":"春日"}],"subjects":[{"name":"Literature"}],
            "cover":{"large":"https://covers.openlibrary.org/b/id/1234567-L.jpg"}}}
          """);
        var edition=OpenLibrary.parse("9780804429573",row).orElseThrow();
        assertEquals("小叶",edition.author());
        assertEquals("1999",edition.year());
        assertEquals("文学",edition.category());
        assertEquals("春日",edition.publisher());
        assertNotNull(edition.coverKey());
        assertTrue(OpenLibrary.parse("9787516841129",row).isEmpty());
        var partial=OpenLibrary.parse("a",mapper.readTree("""
          {"ISBN:a":{"title":"散文集","cover":{"large":"https://example.test/other.jpg"}}}
          """)).orElseThrow();
        assertNull(partial.coverKey());
        assertEquals("",partial.author());
    }
}
