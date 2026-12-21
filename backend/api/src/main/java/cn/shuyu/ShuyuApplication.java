package cn.shuyu;

import java.time.Clock;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

@SpringBootApplication
public class ShuyuApplication {
    public static void main(String[] args) {
        var app=new SpringApplication(ShuyuApplication.class);
        app.addInitializers(context->ReleaseConfig.check(context.getEnvironment()));
        app.run(args);
    }
    @Bean Clock clock() { return Clock.systemUTC(); }
}
