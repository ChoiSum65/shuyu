package cn.shuyu.circulation;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;
import cn.shuyu.circulation.Eligibility.Quota;

class EligibilityTest {
    @Test void qualificationIsCheckedBeforeCreditsAndSlots(){
        assertEquals("FIRST_BOOK",new Quota(false,null,-1,2).block(false));
        assertEquals("PAUSED",new Quota(true,Instant.EPOCH,-1,2).block(true));
        assertEquals("NEGATIVE",new Quota(true,null,-1,2).block(false));
    }

    @Test void acceptanceKeepsTheSlotAlreadyUsedByTheInvitation(){
        assertEquals("",new Quota(true,null,0,1).block(false));
        var full=new Quota(true,null,0,2);
        assertEquals("FULL",full.block(false));
        assertEquals("",full.block(true));
        assertEquals("FULL",new Quota(true,null,0,3).block(true));
    }
}
