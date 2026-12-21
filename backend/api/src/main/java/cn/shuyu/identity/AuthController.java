package cn.shuyu.identity;

import cn.shuyu.ApiProblem;
import jakarta.servlet.http.*;
import java.io.Serializable;
import java.security.Principal;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
class AuthController {
    private final AccountService accounts;
    private final HttpSessionSecurityContextRepository repository;
    private final Clock clock;

    AuthController(AccountService accounts, HttpSessionSecurityContextRepository repository, Clock clock) {
        this.accounts = accounts;
        this.repository = repository;
        this.clock = clock;
    }

    record User(String publicId, String name, int avatar, int unread) {}
    record Session(User user, String csrf, String agreementVersion, boolean strictPassword) {}
    record Credentials(String email, String password, String confirm, String agreementVersion) {}
    record Ticket(String ticket) {}
    record Pending(String ticket, String id, String email, String hash, Instant until) implements Serializable {}

    @GetMapping({"/session", "/auth/csrf"})
    Session current(Principal principal, CsrfToken csrf) {
        var user = principal == null ? null : accounts.findUser(principal.getName())
            .map(u -> new User(u.publicId(), u.name(), u.avatar(), u.unread())).orElse(null);
        return new Session(user, csrf.getToken(), accounts.agreementVersion(), accounts.strictPassword());
    }

    // Verification alone cannot mutate the active account. Only a still-current form redeems its ticket.
    @PostMapping("/auth/{action:register|login|switch}")
    Ticket prepare(@PathVariable String action, @RequestBody Credentials form, HttpSession session, Principal principal) {
        if (principal != null && !"switch".equals(action)) throw stale();
        String id, email = null, hash = null;
        if ("register".equals(action)) {
            var prepared = accounts.validateRegistration(form.email, form.password, form.confirm, form.agreementVersion);
            id = prepared.publicId();
            email = prepared.email();
            hash = prepared.passwordHash();
        } else {
            id = accounts.verifyLogin(form.email, form.password);
        }
        var ticket = UUID.randomUUID().toString();
        session.setAttribute("pending", new Pending(ticket, id, email, hash, clock.instant().plusSeconds(90)));
        return new Ticket(ticket);
    }

    @PostMapping("/auth/complete") @ResponseStatus(HttpStatus.NO_CONTENT)
    void complete(@RequestBody Ticket ticket, HttpServletRequest req, HttpServletResponse res) {
        var session = req.getSession();
        if (!(session.getAttribute("pending") instanceof Pending p)
              || !p.ticket.equals(ticket.ticket) || !clock.instant().isBefore(p.until)) throw stale();
        if (p.hash != null) {
            accounts.createAccount(new AccountService.PreparedRegistration(p.id, p.email, p.hash));
        }
        session.invalidate();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(p.id, null,
            List.of(new SimpleGrantedAuthority("ROLE_READER"))));
        SecurityContextHolder.setContext(context);
        repository.saveContext(context, req, res);
    }

    @PostMapping("/auth/logout") @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(HttpSession session) {
        SecurityContextHolder.clearContext();
        session.invalidate();
    }

    private ApiProblem stale() { return new ApiProblem(409, "FORM_EXPIRED", "", "登录信息已变更，请重试"); }
}
