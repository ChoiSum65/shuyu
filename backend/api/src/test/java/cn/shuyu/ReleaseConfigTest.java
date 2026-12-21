package cn.shuyu;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;
import java.nio.file.*;

class ReleaseConfigTest {
    @Test void blocksMixedProfilesAndReleaseFixtures() {
        var env = new MockEnvironment().withProperty("server.address","127.0.0.1");
        env.setActiveProfiles("local","production");
        assertThrows(IllegalStateException.class,()->ReleaseConfig.check(env));
        env.setActiveProfiles("local");
        assertDoesNotThrow(()->ReleaseConfig.check(env));
        env.setProperty("SHUYU_BUILD_ID","sample");
        assertThrows(IllegalStateException.class,()->ReleaseConfig.check(env));
    }

    @Test void rejectsMissingOrUnsafeConfig(@TempDir Path tmp) throws Exception {
        var env=new MockEnvironment();
        env.setActiveProfiles("production");
        env.setProperty("server.address","127.0.0.1");
        assertThrows(IllegalStateException.class,()->ReleaseConfig.check(env));
        for(var key : new String[]{"DB_USER","DB_PASSWORD","SHUYU_BUILD_ID","SHUYU_R10_ENABLED",
                "SHUYU_PASSWORD_STRICT","shuyu.password.strict","spring.flyway.clean-disabled"})
            env.setProperty(key,"true");
        env.setProperty("spring.sql.init.mode","never");
        env.setProperty("management.endpoints.web.exposure.include","health,metrics");
        env.setProperty("SHUYU_BACKUP_MARKER",tmp.resolve("marker").toString());
        env.setProperty("SHUYU_MEDIA_ROOT",Files.createDirectory(tmp.resolve("media")).toString());
        env.setProperty("shuyu.media.root",env.getProperty("SHUYU_MEDIA_ROOT"));
        env.setProperty("SHUYU_CATALOG_ENABLED","false");
        env.setProperty("shuyu.catalog.enabled","false");
        env.setProperty("DB_URL","jdbc:postgresql://internal/app");
        env.setProperty("spring.datasource.url",env.getProperty("DB_URL"));
        assertDoesNotThrow(()->ReleaseConfig.check(env));
        env.setProperty("shuyu.password.strict","false");
        assertThrows(IllegalStateException.class,()->ReleaseConfig.check(env));
        env.setProperty("shuyu.password.strict","true");
        env.setProperty("M0_PASSWORD","test");
        assertThrows(IllegalStateException.class,()->ReleaseConfig.check(env));
    }
}
