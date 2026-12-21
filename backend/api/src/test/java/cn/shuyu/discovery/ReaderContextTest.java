package cn.shuyu.discovery;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ReaderContextTest {
    private final Instant end = Instant.parse("2026-12-20T10:00:00Z");
    private ReaderContext.Context read(boolean guest, boolean holder, Integer position, Instant now) {
        return ReaderContext.decide("B00003821", guest, holder, Integer.valueOf(2).equals(position),
            position, end, now, "DRIFT_TRANSIT");
    }

    @Test void eachReaderSeesOnlyTheirOwnTask() {
        var now = end.minusSeconds(1);
        assertEquals("LOGIN", read(true,false,null,now).action());
        assertEquals("PROGRESS", read(false,true,null,now).action());
        assertEquals("POSITION", read(false,false,1,now).action());
        assertNull(read(false,false,1,now).respondBy());
        assertEquals("RESPOND", read(false,false,2,now).action());
        assertEquals(end, read(false,false,2,now).respondBy());
    }
    @Test void expiredInvitationNeverEnablesResponse() {
        for (var now : new Instant[]{end, end.plusSeconds(1)}) {
            assertEquals("EXPIRED", read(false,false,2,now).action());
            assertNull(read(false,false,2,now).respondBy());
        }
    }
}
