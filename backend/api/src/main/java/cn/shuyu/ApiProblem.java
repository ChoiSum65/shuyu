package cn.shuyu;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.*;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.filter.OncePerRequestFilter;

@Component @Order(-200)
class RequestId extends OncePerRequestFilter {
    private final io.micrometer.core.instrument.MeterRegistry meters;
    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(RequestId.class);
    RequestId(io.micrometer.core.instrument.MeterRegistry meters) {
        this.meters=meters;
        meters.counter("shuyu.media.failures");
    }
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String id = UUID.randomUUID().toString();
        req.setAttribute("requestId", id);
        res.setHeader("X-Request-Id",id);
        res.setHeader("Cache-Control","private, no-store");
        long start=System.nanoTime();
        boolean completed=false;
        try {
            chain.doFilter(req,res);
            completed=true;
        } finally {
            String uri = req.getRequestURI();
            if (uri.startsWith("/api/v1/") || uri.startsWith("/mp/v1/")) {
                int status=completed?res.getStatus():500;
                var route=req.getAttribute(org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
                if(status>=400 && (uri.startsWith("/api/v1/media") || uri.startsWith("/mp/v1/media")))
                    meters.counter("shuyu.media.failures").increment();
                log.info("request={} route={} status={} ms={}",id,route==null?"unmatched":route,status,
                    (System.nanoTime()-start)/1000000);
            }
        }
    }
}

public class ApiProblem extends RuntimeException {
    final int status;
    final String code, field;
    public ApiProblem(int status,String code,String field,String message) {
        super(message);
        this.status=status;
        this.code=code;
        this.field=field;
    }
    public static ApiProblem invalid(String field,String message) {
        return new ApiProblem(422,"INVALID_FIELD",field,message);
    }
    public static String clean(String value) { return value == null ? "" : value.strip(); }
    public static void reject(HttpServletRequest req,HttpServletResponse res,int status,String code,String message) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json;charset=UTF-8");
        res.getWriter().write("""
            {"code":"%s","message":"%s","fieldErrors":{},"requestId":"%s"}
            """.formatted(code,message,req.getAttribute("requestId")));
    }
}

@RestControllerAdvice
class ProblemHandler {
    @ExceptionHandler(ApiProblem.class)
    ResponseEntity<?> problem(ApiProblem p,HttpServletRequest request) {
        return ResponseEntity.status(p.status).body(Map.of(
            "code",p.code,"message",p.getMessage(),"requestId",request.getAttribute("requestId"),
            "fieldErrors",p.field.isEmpty()?Map.of():Map.of(p.field,p.getMessage())));
    }

    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    ResponseEntity<?> tooLarge(HttpServletRequest request) {
        return ResponseEntity.status(413).body(Map.of(
            "code","IMAGE_TOO_LARGE","message","每张照片不能超过 5 MB","requestId",request.getAttribute("requestId"),
            "fieldErrors",Map.of("photos","每张照片不能超过 5 MB")));
    }
}
