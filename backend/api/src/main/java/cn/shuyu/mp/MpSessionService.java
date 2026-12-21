package cn.shuyu.mp;

import static java.sql.Timestamp.from;
import cn.shuyu.ApiProblem;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MpSessionService {
    public static final Duration SESSION_TTL = Duration.ofHours(24);
    public static final Duration BINDING_TICKET_TTL = Duration.ofMinutes(5);

    private final JdbcClient db;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    public MpSessionService(JdbcClient db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    public record IssuedSession(String token, Instant expiresAt) {}
    public record IssuedTicket(String bindingTicket, Instant expiresAt) {}
    public record BoundReader(String publicId) {}
    private record TicketIdentity(String appId, String openId) {}

    public IssuedSession issueForPublicId(String publicId) {
        long readerId = db.sql("SELECT id FROM reader WHERE public_id = ?")
            .param(publicId).query(Long.class).single();
        return issueForReaderId(readerId);
    }

    public IssuedSession issueForReaderId(long readerId) {
        String token = randomToken();
        Instant now = clock.instant();
        Instant expires = now.plus(SESSION_TTL);
        db.sql("""
            INSERT INTO mp_session(token_hash, reader_id, issued_at, expires_at)
            VALUES (?, ?, ?, ?)
            """).params(sha256(token), readerId, from(now), from(expires)).update();
        return new IssuedSession(token, expires);
    }

    public Optional<String> resolveActivePublicId(String token) {
        if (token == null || token.isBlank() || token.length() > 256) return Optional.empty();
        Instant now = clock.instant();
        return db.sql("""
            SELECT r.public_id FROM mp_session s
            JOIN reader r ON r.id = s.reader_id
            WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
            """).params(sha256(token), from(now)).query(String.class).optional();
    }

    public void revokeToken(String token) {
        if (token == null || token.isBlank()) return;
        db.sql("UPDATE mp_session SET revoked_at = coalesce(revoked_at, ?) WHERE token_hash = ?")
            .params(from(clock.instant()), sha256(token)).update();
    }

    public Optional<String> findBoundPublicId(String appId, String openId) {
        return db.sql("""
            SELECT r.public_id FROM wechat_identity w
            JOIN reader r ON r.id = w.reader_id
            WHERE w.app_id = ? AND w.open_id = ?
            """).params(appId, openId).query(String.class).optional();
    }

    public boolean isReaderBound(String appId, String publicId) {
        if (appId == null || appId.isEmpty() || publicId == null || publicId.isEmpty()) return false;
        return db.sql("""
            SELECT EXISTS(
              SELECT FROM wechat_identity w
              JOIN reader r ON r.id = w.reader_id
              WHERE w.app_id = ? AND r.public_id = ?
            )
            """).params(appId, publicId).query(Boolean.class).single();
    }

    public IssuedTicket issueBindingTicket(String appId, String openId) {
        String ticket = randomToken();
        Instant now = clock.instant();
        Instant expires = now.plus(BINDING_TICKET_TTL);
        db.sql("""
            INSERT INTO mp_binding_ticket(ticket_hash, app_id, open_id, issued_at, expires_at)
            VALUES (?, ?, ?, ?, ?)
            """).params(sha256(ticket), appId, openId, from(now), from(expires)).update();
        return new IssuedTicket(ticket, expires);
    }

    @Transactional
    public IssuedSession bindAndRotate(String publicId, String confirmedPublicId, String rawTicket, String currentToken) {
        if (!publicId.equals(ApiProblem.clean(confirmedPublicId))) {
            throw new ApiProblem(409, "ACCOUNT_MISMATCH", "publicId", "确认绑定的账号与当前登录账号不一致，请重新核对");
        }
        String ticket = ApiProblem.clean(rawTicket);
        if (ticket.isEmpty()) {
            throw ApiProblem.invalid("bindingTicket", "缺少微信绑定票据，请重新发起微信登录");
        }
        Instant now = clock.instant();
        long readerId = db.sql("SELECT id FROM reader WHERE public_id = ? FOR UPDATE")
            .param(publicId).query(Long.class).single();
        var identity = db.sql("""
            SELECT app_id, open_id FROM mp_binding_ticket
            WHERE ticket_hash = ? AND consumed_at IS NULL AND expires_at > ?
            FOR UPDATE
            """).params(sha256(ticket), from(now)).query(TicketIdentity.class).optional()
            .orElseThrow(() -> new ApiProblem(409, "BINDING_TICKET_EXPIRED", "bindingTicket", "微信绑定票据已过期或已使用，请重新授权"));

        var existingByOpenId = db.sql("SELECT reader_id FROM wechat_identity WHERE app_id = ? AND open_id = ?")
            .params(identity.appId(), identity.openId()).query(Long.class).optional();
        if (existingByOpenId.isPresent() && existingByOpenId.get() != readerId) {
            throw new ApiProblem(409, "WECHAT_ALREADY_BOUND", "", "当前微信已绑定其他书屿账号，为保护书架与排队资格，不会覆盖原绑定");
        }
        var existingByReader = db.sql("SELECT open_id FROM wechat_identity WHERE app_id = ? AND reader_id = ?")
            .params(identity.appId(), readerId).query(String.class).optional();
        if (existingByReader.isPresent() && !existingByReader.get().equals(identity.openId())) {
            throw new ApiProblem(409, "READER_ALREADY_BOUND", "", "当前书屿账号已绑定其他微信身份，暂不支持自动换绑");
        }

        if (db.sql("""
            UPDATE mp_binding_ticket SET consumed_at = ?
            WHERE ticket_hash = ? AND consumed_at IS NULL AND expires_at > ?
            """).params(from(now), sha256(ticket), from(now)).update() != 1) {
            throw new ApiProblem(409, "BINDING_TICKET_EXPIRED", "bindingTicket", "微信绑定票据已失效，请重新授权");
        }

        if (existingByOpenId.isEmpty()) {
            int inserted = db.sql("""
                INSERT INTO wechat_identity(app_id, open_id, reader_id, bound_at)
                VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING
                """).params(identity.appId(), identity.openId(), readerId, from(now)).update();
            if (inserted != 1) {
                throw new ApiProblem(409, "WECHAT_BIND_CONFLICT", "", "微信绑定状态已变化，请重试");
            }
        }

        revokeToken(currentToken);
        return issueForReaderId(readerId);
    }

    @Scheduled(initialDelay = 120000, fixedDelay = 3600000)
    @Transactional
    public void cleanupExpired() {
        Instant cutoff = clock.instant();
        db.sql("DELETE FROM mp_session WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)")
            .params(from(cutoff), from(cutoff.minus(Duration.ofHours(24)))).update();
        db.sql("DELETE FROM mp_binding_ticket WHERE expires_at <= ? OR consumed_at IS NOT NULL")
            .param(from(cutoff)).update();
    }

    private String randomToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
