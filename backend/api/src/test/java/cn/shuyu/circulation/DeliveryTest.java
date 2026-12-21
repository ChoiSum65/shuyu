package cn.shuyu.circulation;

import cn.shuyu.ApiProblem;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DeliveryTest {
    private final Instant first=Instant.parse("2026-03-01T06:00:00Z");
    @Test void handoverCanBeConfirmedImmediately(){
        assertEquals(first,Receipts.manualAt(first,null));
        assertTrue(Receipts.confirmable(first.minusNanos(400),null));
        assertFalse(Receipts.confirmable(first.plusSeconds(86400).minusNanos(1),first));
        assertTrue(Receipts.confirmable(first.plusSeconds(86400),first));
    }
    @Test void expressClockStartsWhenEnteredAndDoesNotMoveTheAutomaticDeadline(){
        assertEquals(Instant.parse("2026-03-02T06:00:00Z"),Receipts.manualAt(first,first));
        assertEquals(Instant.parse("2026-03-03T07:00:00Z"),Receipts.manualAt(first,first.plusSeconds(25*3600)));
        assertEquals(Instant.parse("2026-03-16T06:00:00Z"),Receipts.autoAt(first));
    }
    @Test void normalizesOnlyAsciiTrackingNumbers(){
        assertEquals("SF123456",Shipping.normalize("  sf123456 "));
        assertEquals("1".repeat(22),Shipping.normalize("1".repeat(22)));
        for(String raw:List.of("","1".repeat(7),"2".repeat(23),"SF 123456","测试123456","ß1234567","SF-123456"))
            assertThrows(ApiProblem.class,()->Shipping.normalize(raw));
    }
}
