package cn.shuyu;

import java.nio.file.*;
import java.util.*;
import org.springframework.core.env.Environment;

final class ReleaseConfig {
    static void check(Environment env) {
        var profiles = Arrays.asList(env.getActiveProfiles());
        if (profiles.size()!=1 || !Set.of("local","staging","production").contains(profiles.getFirst()))
            throw new IllegalStateException("Select exactly one environment");
        if (!"127.0.0.1".equals(env.getProperty("server.address")))
            throw new IllegalStateException("Use a loopback API behind the Web gateway");
        if (profiles.contains("local")) {
            if (env.containsProperty("SHUYU_BUILD_ID")) throw new IllegalStateException("Local profile on release");
            return;
        }
        for (var k : List.of("DB_URL","DB_USER","DB_PASSWORD","SHUYU_MEDIA_ROOT","SHUYU_BUILD_ID",
                "SHUYU_BACKUP_MARKER","SHUYU_R10_ENABLED","SHUYU_CATALOG_ENABLED","SHUYU_PASSWORD_STRICT"))
            if (env.getProperty(k,"").isBlank()) throw new IllegalStateException("Missing " + k);
        if (!env.getRequiredProperty("shuyu.password.strict",Boolean.class)
                || env.containsProperty("M0_PASSWORD") || env.containsProperty("SHUYU_TEST_SCHEMA")
                || !env.getRequiredProperty("spring.flyway.clean-disabled",Boolean.class)
                || !"never".equals(env.getProperty("spring.sql.init.mode"))
                || !env.getRequiredProperty("DB_URL").equals(env.getProperty("spring.datasource.url"))
                || !env.getRequiredProperty("DB_URL").startsWith("jdbc:postgresql://")
                || env.getRequiredProperty("DB_URL").contains("127.0.0.1:55437/shuyu")
                || env.getRequiredProperty("DB_URL").contains("127.0.0.1:55438/shuyu")
                || !"health,metrics".equals(env.getProperty("management.endpoints.web.exposure.include"))
                || env.containsProperty("management.server.port"))
            throw new IllegalStateException("Unsafe release configuration");
        if (env.getRequiredProperty("shuyu.catalog.enabled",Boolean.class)
                && env.getProperty("shuyu.catalog.contact","").isBlank())
            throw new IllegalStateException("Missing catalog contact");
        Path root=Path.of(env.getRequiredProperty("shuyu.media.root")).normalize();
        Path marker=Path.of(env.getRequiredProperty("SHUYU_BACKUP_MARKER")).normalize();
        if (!root.isAbsolute() || !Files.isDirectory(root) || !Files.isWritable(root)
                || !marker.isAbsolute() || marker.startsWith(root) || !Files.isDirectory(marker.getParent()))
            throw new IllegalStateException("Use a private media directory and separate backup marker");
    }
}
