package cn.shuyu.identity;

import static cn.shuyu.ApiProblem.*;
import cn.shuyu.ApiProblem;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class AccountService {
    public static final String AGREEMENT_VERSION = "preview-2026-12";
    private final JdbcClient db;
    private final Argon2PasswordEncoder passwords;
    private final TransactionTemplate tx;
    private final String dummy;
    private final boolean strict;

    public AccountService(JdbcClient db, Argon2PasswordEncoder passwords, TransactionTemplate tx, Environment env) {
        this.db = db;
        this.passwords = passwords;
        this.tx = tx;
        this.dummy = passwords.encode(UUID.randomUUID().toString());
        this.strict = !env.matchesProfiles("local") || env.getProperty("shuyu.password.strict", Boolean.class, false);
    }

    public record UserSummary(String publicId, String name, int avatar, int unread) {}
    public record PreparedRegistration(String publicId, String email, String passwordHash) {}
    private record LoginRow(String id, String hash) {}

    public String agreementVersion() { return AGREEMENT_VERSION; }
    public boolean strictPassword() { return strict; }

    public Optional<UserSummary> findUser(String publicId) {
        if (publicId == null || publicId.isBlank()) return Optional.empty();
        return db.sql("""
            SELECT public_id, display_name AS name, avatar,
              (SELECT count(*)::int FROM reader_inbox w WHERE w.recipient_id = r.id AND w.read_at IS NULL) AS unread
            FROM reader r WHERE public_id = ?
            """).param(publicId).query(UserSummary.class).optional();
    }

    public String verifyLogin(String rawEmail, String password) {
        String email = normalizeEmail(rawEmail);
        if (password == null || password.isEmpty()) throw invalid("password", "请输入密码");
        var login = db.sql("""
            SELECT r.public_id AS id, l.password_hash AS hash FROM reader_login l
            JOIN reader r ON r.id = l.reader_id WHERE l.email = ?
            """).param(email).query((rs, i) -> new LoginRow(rs.getString(1), rs.getString(2))).optional();
        if (!passwords.matches(password, login.map(LoginRow::hash).orElse(dummy)) || login.isEmpty()) {
            throw new ApiProblem(401, "BAD_CREDENTIALS", "password", "邮箱或密码错误，是否忘记密码？");
        }
        return login.get().id();
    }

    public PreparedRegistration validateRegistration(String rawEmail, String password, String confirm, String agreementVersion) {
        String email = normalizeEmail(rawEmail);
        if (password == null || password.isEmpty()) throw invalid("password", "请输入密码");
        if (strict && !password.matches("^(?=.*[A-Za-z])(?=.*[0-9])[!-~]{8,20}$"))
            throw invalid("password", "密码需为 8–20 位，包含字母和数字");
        if (!password.equals(confirm)) throw invalid("confirm", "两次输入的密码不一致，请重新输入");
        if (!AGREEMENT_VERSION.equals(agreementVersion))
            throw invalid("agreement", "请阅读并同意用户协议和隐私政策");
        boolean exists = db.sql("SELECT EXISTS(SELECT FROM reader_login WHERE email = ?)")
            .param(email).query(Boolean.class).single();
        if (exists) throw duplicateEmail();
        String id = "r_" + UUID.randomUUID().toString().replace("-", "");
        return new PreparedRegistration(id, email, passwords.encode(password));
    }

    public String createAccount(PreparedRegistration prepared) {
        tx.executeWithoutResult(status -> {
            var reader = db.sql("INSERT INTO reader(public_id, display_name, avatar) VALUES (?,?,?) RETURNING id")
                .params(prepared.publicId(), "读者_" + ThreadLocalRandom.current().nextInt(1000, 10000),
                    ThreadLocalRandom.current().nextInt(16)).query(Long.class).single();
            if (db.sql("""
                INSERT INTO reader_login(reader_id, email, password_hash, agreement_version)
                VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING
                """).params(reader, prepared.email(), prepared.passwordHash(), AGREEMENT_VERSION).update() != 1) {
                throw duplicateEmail();
            }
        });
        return prepared.publicId();
    }

    public String registerImmediately(String rawEmail, String password, String confirm, String agreementVersion) {
        return createAccount(validateRegistration(rawEmail, password, confirm, agreementVersion));
    }

    private String normalizeEmail(String raw) {
        String email = clean(raw).toLowerCase(Locale.ROOT);
        if (email.length() > 254 || !email.matches("^[^@\\s]+@[^@\\s.]+(?:\\.[^@\\s.]+)+$"))
            throw invalid("email", "请输入有效的邮箱地址");
        return email;
    }

    public static ApiProblem duplicateEmail() {
        return new ApiProblem(409, "EMAIL_EXISTS", "email", "该邮箱已注册，请直接登录");
    }
}
