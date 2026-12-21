package cn.shuyu;

import cn.shuyu.mp.MpSessionService;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.context.annotation.*;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.session.jdbc.PostgreSqlJdbcIndexedSessionRepositoryCustomizer;
import org.springframework.session.jdbc.config.annotation.web.http.EnableJdbcHttpSession;
import org.springframework.session.web.http.DefaultCookieSerializer;
import org.springframework.web.filter.OncePerRequestFilter;

@Configuration
@EnableJdbcHttpSession(maxInactiveIntervalInSeconds = 86400)
class WebSecurity {
    // Session cleanup can run on the first minute boundary, even during a cold start.
    @Bean @DependsOnDatabaseInitialization
    PostgreSqlJdbcIndexedSessionRepositoryCustomizer sessionSchemaReady() {
        return new PostgreSqlJdbcIndexedSessionRepositoryCustomizer();
    }

    @Bean Argon2PasswordEncoder encoder() {
        return Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
    }
    @Bean HttpSessionSecurityContextRepository contexts() {
        return new HttpSessionSecurityContextRepository();
    }
    @Bean DefaultCookieSerializer cookies(Environment env) {
        var c = new DefaultCookieSerializer();
        c.setCookieName("SHUYU");
        c.setCookiePath("/");
        c.setUseHttpOnlyCookie(true);
        c.setUseSecureCookie(!env.matchesProfiles("local"));
        c.setSameSite("Lax");
        return c;
    }

    /**
     * Stateless Bearer-only filter chain for WeChat Mini Program (/mp/v1/**).
     * Never accepts Web session cookies or HTTP Basic fallback.
     */
    @Bean @Order(1)
    SecurityFilterChain miniprogramSecurity(HttpSecurity http, MpSessionService sessions) throws Exception {
        var bearerFilter = new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
                    throws ServletException, IOException {
                String header = req.getHeader("Authorization");
                if (header != null && !header.isBlank()) {
                    if (!header.startsWith("Bearer ")) {
                        ApiProblem.reject(req, res, 401, "SESSION_INVALID", "登录状态无效，请重新登录");
                        return;
                    }
                    String token = header.substring(7).strip();
                    var publicId = sessions.resolveActivePublicId(token);
                    if (publicId.isEmpty()) {
                        ApiProblem.reject(req, res, 401, "SESSION_INVALID", "登录状态已失效，请重新登录");
                        return;
                    }
                    var context = SecurityContextHolder.createEmptyContext();
                    context.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(
                        publicId.get(), null, List.of(new SimpleGrantedAuthority("ROLE_READER"))));
                    SecurityContextHolder.setContext(context);
                }
                chain.doFilter(req, res);
            }
        };

        http.securityMatcher("/mp/v1/**")
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .csrf(c -> c.disable())
            .requestCache(c -> c.disable())
            .logout(l -> l.disable())
            .httpBasic(b -> b.disable())
            .formLogin(f -> f.disable())
            .addFilterBefore(bearerFilter, UsernamePasswordAuthenticationFilter.class)
            .exceptionHandling(e -> e
                .authenticationEntryPoint((q, r, x) -> ApiProblem.reject(q, r, 401, "SESSION_REQUIRED", "请先登录"))
                .accessDeniedHandler((q, r, x) -> ApiProblem.reject(q, r, 403, "FORBIDDEN", "当前操作无权访问")))
            .authorizeHttpRequests(a -> a
                .requestMatchers(HttpMethod.GET,
                    "/mp/v1/session", "/mp/v1/home", "/mp/v1/home/activity", "/mp/v1/cities/*/books",
                    "/mp/v1/books", "/mp/v1/books/count", "/mp/v1/books/random", "/mp/v1/books/*",
                    "/mp/v1/books/*/neighbors", "/mp/v1/books/*/queue", "/mp/v1/books/*/journey",
                    "/mp/v1/me/books/*/context", "/mp/v1/media/*", "/mp/v1/regions", "/mp/v1/readers/*").permitAll()
                .requestMatchers(HttpMethod.POST,
                    "/mp/v1/auth/wechat/exchange", "/mp/v1/auth/login", "/mp/v1/auth/register").permitAll()
                .requestMatchers(HttpMethod.GET,
                    "/mp/v1/me", "/mp/v1/me/**", "/mp/v1/editions/lookup",
                    "/mp/v1/books/*/candidates", "/mp/v1/cycles/*").authenticated()
                .requestMatchers(HttpMethod.POST,
                    "/mp/v1/auth/wechat/bind", "/mp/v1/auth/logout",
                    "/mp/v1/me/profile/edit", "/mp/v1/me/addresses", "/mp/v1/me/addresses/*/edit",
                    "/mp/v1/me/messages/*/acknowledge", "/mp/v1/me/messages/*/read", "/mp/v1/me/messages/read-ordinary",
                    "/mp/v1/me/books/*/archive",
                    "/mp/v1/media", "/mp/v1/media/upload",
                    "/mp/v1/books", "/mp/v1/books/*/edit", "/mp/v1/books/*/queue/me",
                    "/mp/v1/books/*/cycles", "/mp/v1/books/*/finish",
                    "/mp/v1/cycles/*/accept", "/mp/v1/cycles/*/decline", "/mp/v1/cycles/*/withdraw",
                    "/mp/v1/cycles/*/return", "/mp/v1/cycles/*/wait", "/mp/v1/cycles/*/exit",
                    "/mp/v1/legs/*/dispatch", "/mp/v1/legs/*/delivery/edit", "/mp/v1/legs/*/confirm").authenticated()
                .requestMatchers(HttpMethod.PUT,
                    "/mp/v1/me/addresses/*/default", "/mp/v1/me/bookmarks/*",
                    "/mp/v1/me/history/*/seen", "/mp/v1/cycles/*/return-address").authenticated()
                .requestMatchers(HttpMethod.DELETE,
                    "/mp/v1/me/addresses/*", "/mp/v1/me/bookmarks/*",
                    "/mp/v1/media/*", "/mp/v1/books/*/queue/me").authenticated()
                .anyRequest().denyAll());
        return http.build();
    }

    @Bean @Order(2)
    SecurityFilterChain security(HttpSecurity http, Environment env) throws Exception {
        http.securityContext(c -> c.securityContextRepository(contexts()))
            .requestCache(c -> c.disable()).logout(l -> l.disable())
            .exceptionHandling(e -> e
                .authenticationEntryPoint((q, r, x) -> ApiProblem.reject(q, r, 401, "SESSION_REQUIRED", "请先登录"))
                .accessDeniedHandler((q, r, x) -> ApiProblem.reject(q, r, 403, "REQUEST_EXPIRED", "页面已过期，请刷新后重试")))
            .authorizeHttpRequests(a -> a
                .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/metrics", "/actuator/metrics/*", "/api/v1/home", "/api/v1/books/*",
                    "/api/v1/me/books/*/context", "/api/v1/session", "/api/v1/auth/csrf",
                    "/api/v1/books", "/api/v1/books/*/neighbors", "/api/v1/books/*/queue", "/api/v1/books/*/journey",
                    "/api/v1/home/activity", "/api/v1/cities/*/books", "/api/v1/media/*", "/api/v1/regions", "/api/v1/readers/*").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/login",
                    "/api/v1/auth/complete").permitAll()
                .requestMatchers("/api/v1/books/*/queue/me", "/api/v1/books/*/candidates", "/api/v1/books/*/cycles",
                    "/api/v1/legs/**", "/api/v1/books/*/finish", "/api/v1/cycles/**", "/api/v1/me", "/api/v1/me/**", "/api/v1/auth/logout", "/api/v1/auth/switch",
                    "/api/v1/editions/lookup", "/api/v1/media", "/api/v1/media/*", "/api/v1/books", "/api/v1/books/*").authenticated()
                .anyRequest().denyAll());
        if (env.matchesProfiles("local")) http.httpBasic(Customizer.withDefaults());
        return http.build();
    }

    @Bean @Profile("!local")
    InMemoryUserDetailsManager noAccounts() { return new InMemoryUserDetailsManager(); }

    // Temporary credentials exist only on the loopback development server.
    @Bean @Profile("local")
    InMemoryUserDetailsManager fixtures(@Value("${M0_PASSWORD}") String password,
            @Value("${server.address}") String bind) {
        if (!"127.0.0.1".equals(bind) || password.isBlank())
            throw new IllegalStateException("Local samples require loopback and a development password");
        var users = new InMemoryUserDetailsManager();
        var encoded = encoder().encode(password);
        for (var name : java.util.List.of("holder", "invited", "queued")) {
            users.createUser(User.withUsername(name).password(encoded).roles("READER").build());
        }
        return users;
    }
}
