package cn.shuyu.identity;

import cn.shuyu.ApiProblem;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ProfileControllerTest {
    @Test void nameValidationUsesCodePointsAndRejectsInvisibleAndEmoji() {
        ProfileController.validate("清风",true);
        ProfileController.validate("𠮷野",true);
        for (String bad:new String[]{"", "一", "清\u200b风", "书📚", "读者一二三四五六七八九十百"})
            assertThrows(ApiProblem.class,()->ProfileController.validate(bad,true));
    }
    @Test void bothFieldsCheckNormalizedContactAndContent() {
        for(String bad:new String[]{"ＱＱ：１２３", "a@b.cn", "wx abc", "刷单 返利", "123-4567", "www.test.cn"})
            for(boolean name:new boolean[]{true,false})
                assertThrows(ApiProblem.class,()->ProfileController.validate(bad,name));
        ProfileController.validate("书".repeat(60),false);
        assertThrows(ApiProblem.class,()->ProfileController.validate("书".repeat(61),false));
    }
}
