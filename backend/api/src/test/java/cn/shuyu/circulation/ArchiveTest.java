package cn.shuyu.circulation;

import cn.shuyu.ApiProblem;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class ArchiveTest {
    @Test void fixedReasonsIgnorePreviousInput(){
        assertEquals("书丢失了",ArchiveController.reason("书丢失了","旧输入 www.example.org"));
        assertThrows(ApiProblem.class,()->ArchiveController.reason(null,"说明"));
        assertThrows(ApiProblem.class,()->ArchiveController.reason("未提供","说明"));
    }
    @Test void otherRequiresOneToOneHundredCharacters(){
        var full="书".repeat(99)+"📖";
        assertEquals(full,ArchiveController.reason("其他","　"+full+"  "));
        for(var text:List.of(full+"页"," 　","\u200B"))
            assertThrows(ApiProblem.class,()->ArchiveController.reason("其他",text));
    }
    @Test void publicReasonsRejectContactDetails(){
        for(var text:List.of("微信号：testbook","联系我 １３８ ００００ ００００","网址 www.example.com",
                "作者邮箱 user@example.org","q q:123456","https://example.test"))
            assertThrows(ApiProblem.class,()->ArchiveController.reason("其他",text));
    }
}
