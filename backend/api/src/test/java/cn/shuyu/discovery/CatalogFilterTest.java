package cn.shuyu.discovery;

import static org.junit.jupiter.api.Assertions.*;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CatalogFilterTest {
    @Test void rollbackOnlyChangesStatus(){
        var params=Map.of("status","NO_QUEUE","mode","DRIFT","city","杭州","q","《山-茶》","sort","QUEUE");
        var on=PublicCatalog.filter(params,true);
        var off=PublicCatalog.filter(params,false);
        assertTrue(on.clause().contains("left_at IS NULL"));
        assertFalse(off.clause().contains("left_at"));
        assertTrue(off.clause().contains("b.active"));
        assertEquals("山茶",off.args().get("term"));
        assertTrue(off.fallback());
        assertEquals(on.args(),off.args());
        assertEquals(on.sort(),off.sort());
    }
}
