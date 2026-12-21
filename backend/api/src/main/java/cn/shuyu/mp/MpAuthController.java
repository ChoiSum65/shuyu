package cn.shuyu.mp;

import cn.shuyu.ApiProblem;
import cn.shuyu.identity.AccountService;
import jakarta.servlet.http.HttpServletRequest;
import java.security.Principal;
import java.time.Clock;
import java.time.Instant;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/mp/v1")
class MpAuthController {
    private final AccountService accounts;
    private final MpSessionService sessions;
    private final WechatIdentityResolver wechat;
    private final Clock clock;

    MpAuthController(AccountService accounts, MpSessionService sessions, WechatIdentityResolver wechat, Clock clock) {
        this.accounts = accounts;
        this.sessions = sessions;
        this.wechat = wechat;
        this.clock = clock;
    }

    record MpSessionResponse(
            AccountService.UserSummary user,
            boolean wechatBound,
            String agreementVersion,
            boolean strictPassword,
            Instant serverTime) {}

    record WechatExchangeRequest(String code) {}
    record WechatExchangeResponse(
            boolean bound,
            String token,
            Instant expiresAt,
            AccountService.UserSummary user,
            String bindingTicket,
            Instant bindingExpiresAt,
            boolean simulated,
            Instant serverTime) {}

    record LoginRequest(String email, String password) {}
    record RegisterRequest(String email, String password, String confirm, String agreementVersion) {}
    record AuthResponse(
            String token,
            Instant expiresAt,
            AccountService.UserSummary user,
            boolean wechatBound,
            Instant serverTime) {}

    record BindRequest(String bindingTicket, String publicId) {}

    @GetMapping("/session")
    MpSessionResponse session(Principal principal) {
        var user = principal == null ? null : accounts.findUser(principal.getName()).orElse(null);
        boolean bound = user != null && sessions.isReaderBound(wechat.configuredAppId(), user.publicId());
        return new MpSessionResponse(user, bound, accounts.agreementVersion(), accounts.strictPassword(), clock.instant());
    }

    @PostMapping("/auth/wechat/exchange")
    WechatExchangeResponse exchange(@RequestBody WechatExchangeRequest body) {
        var resolved = wechat.resolveCode(body == null ? "" : body.code());
        var boundId = sessions.findBoundPublicId(resolved.appId(), resolved.openId());
        if (boundId.isPresent()) {
            var issued = sessions.issueForPublicId(boundId.get());
            var user = accounts.findUser(boundId.get()).orElseThrow();
            return new WechatExchangeResponse(
                true, issued.token(), issued.expiresAt(), user, null, null, resolved.simulated(), clock.instant());
        }
        var ticket = sessions.issueBindingTicket(resolved.appId(), resolved.openId());
        return new WechatExchangeResponse(
            false, null, null, null, ticket.bindingTicket(), ticket.expiresAt(), resolved.simulated(), clock.instant());
    }

    @PostMapping("/auth/login")
    AuthResponse login(@RequestBody LoginRequest body) {
        if (body == null) throw ApiProblem.invalid("email", "请输入登录信息");
        String publicId = accounts.verifyLogin(body.email(), body.password());
        return completeAuth(publicId);
    }

    @PostMapping("/auth/register")
    AuthResponse register(@RequestBody RegisterRequest body) {
        if (body == null) throw ApiProblem.invalid("email", "请输入注册信息");
        String publicId = accounts.registerImmediately(body.email(), body.password(), body.confirm(), body.agreementVersion());
        return completeAuth(publicId);
    }

    @PostMapping("/auth/wechat/bind")
    AuthResponse bind(@RequestBody BindRequest body, Principal principal, HttpServletRequest request) {
        if (body == null) throw ApiProblem.invalid("bindingTicket", "缺少绑定信息");
        String currentToken = extractBearer(request);
        var rotated = sessions.bindAndRotate(principal.getName(), body.publicId(), body.bindingTicket(), currentToken);
        var user = accounts.findUser(principal.getName()).orElseThrow();
        return new AuthResponse(rotated.token(), rotated.expiresAt(), user, true, clock.instant());
    }

    @PostMapping("/auth/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(HttpServletRequest request) {
        sessions.revokeToken(extractBearer(request));
    }

    private AuthResponse completeAuth(String publicId) {
        var issued = sessions.issueForPublicId(publicId);
        var user = accounts.findUser(publicId).orElseThrow();
        boolean bound = sessions.isReaderBound(wechat.configuredAppId(), publicId);
        return new AuthResponse(issued.token(), issued.expiresAt(), user, bound, clock.instant());
    }

    static String extractBearer(HttpServletRequest req) {
        String auth = req.getHeader("Authorization");
        if (auth == null || !auth.startsWith("Bearer ")) return "";
        return auth.substring(7).strip();
    }
}
