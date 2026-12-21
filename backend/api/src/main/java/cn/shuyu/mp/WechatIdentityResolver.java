package cn.shuyu.mp;

import cn.shuyu.ApiProblem;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

public interface WechatIdentityResolver {
    record ResolvedIdentity(String appId, String openId, boolean simulated) {}

    String configuredAppId();

    ResolvedIdentity resolveCode(String code);
}

@Component
class DefaultWechatIdentityResolver implements WechatIdentityResolver {
    private static final String LOCAL_STUB_PREFIX = "wx_stub:";
    private final String appId;
    private final String appSecret;
    private final boolean localStubAllowed;
    private final HttpClient http;
    private final JsonMapper json = new JsonMapper();

    DefaultWechatIdentityResolver(
            Environment env,
            @Value("${shuyu.mp.wechat.app-id:}") String appId,
            @Value("${shuyu.mp.wechat.app-secret:}") String appSecret,
            @Value("${shuyu.mp.wechat.stub-enabled:true}") boolean stubEnabled) {
        this.appId = ApiProblem.clean(appId);
        this.appSecret = ApiProblem.clean(appSecret);
        // Local stub is strictly restricted to the local profile and never enabled in staging/production.
        this.localStubAllowed = env.matchesProfiles("local") && stubEnabled && this.appSecret.isEmpty();
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    }

    @Override
    public String configuredAppId() {
        if (!appId.isEmpty()) return appId;
        if (localStubAllowed) return "wx_local_stub_app";
        return "";
    }

    @Override
    public ResolvedIdentity resolveCode(String rawCode) {
        String code = ApiProblem.clean(rawCode);
        if (code.isEmpty() || code.length() > 128) {
            throw ApiProblem.invalid("code", "微信登录凭证无效，请重试");
        }
        if (localStubAllowed) {
            if ("wx_stub:invalid".equals(code) || "invalid".equals(code)) {
                throw new ApiProblem(401, "WECHAT_CODE_INVALID", "code", "微信登录凭证已失效，请重新登录");
            }
            if ("wx_stub:unavailable".equals(code)) {
                throw new ApiProblem(503, "WECHAT_UNAVAILABLE", "", "暂时无法连接微信服务，请使用邮箱登录或稍后再试");
            }
            String subject = code.startsWith(LOCAL_STUB_PREFIX) ? code.substring(LOCAL_STUB_PREFIX.length()) : code;
            if (!subject.matches("[A-Za-z0-9._-]{1,80}")) {
                throw ApiProblem.invalid("code", "微信登录凭证无效，请重试");
            }
            return new ResolvedIdentity(configuredAppId(), "stub_openid_" + subject, true);
        }
        if (appId.isEmpty() || appSecret.isEmpty()) {
            throw new ApiProblem(503, "WECHAT_NOT_CONFIGURED", "", "微信登录暂未完成平台配置，请先使用邮箱登录");
        }
        try {
            String query = "appid=" + enc(appId) + "&secret=" + enc(appSecret) + "&js_code=" + enc(code) + "&grant_type=authorization_code";
            var req = HttpRequest.newBuilder(URI.create("https://api.weixin.qq.com/sns/jscode2session?" + query))
                .timeout(Duration.ofSeconds(6)).GET().build();
            var res = http.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (res.statusCode() != 200) {
                throw new ApiProblem(503, "WECHAT_UNAVAILABLE", "", "微信身份服务暂时不可用，请稍后重试");
            }
            var node = json.readTree(res.body());
            int errcode = node.path("errcode").asInt(0);
            if (errcode != 0) {
                throw new ApiProblem(401, "WECHAT_CODE_INVALID", "code", "微信登录凭证无效或已过期，请重试");
            }
            String openId = node.path("openid").asString("");
            if (openId.isEmpty()) {
                throw new ApiProblem(503, "WECHAT_UNAVAILABLE", "", "微信身份服务返回异常，请稍后重试");
            }
            return new ResolvedIdentity(appId, openId, false);
        } catch (ApiProblem p) {
            throw p;
        } catch (Exception e) {
            throw new ApiProblem(503, "WECHAT_UNAVAILABLE", "", "微信身份服务连接失败，请稍后重试或使用邮箱登录");
        }
    }

    private static String enc(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
