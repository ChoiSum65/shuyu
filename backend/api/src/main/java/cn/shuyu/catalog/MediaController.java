package cn.shuyu.catalog;

import cn.shuyu.ApiProblem;
import java.awt.Color;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.*;
import java.nio.file.*;
import java.security.Principal;
import java.util.*;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@EnableScheduling
@RequestMapping({"/api/v1/media", "/mp/v1/media"})
public class MediaController {
    private final Path root;
    private final JdbcClient db;
    MediaController(JdbcClient db,@Value("${shuyu.media.root:.local/media}") String folder){
        this.db=db;root=Path.of(folder).toAbsolutePath().normalize();
    }

    @PostMapping @ResponseStatus(HttpStatus.CREATED)
    Map<String,UUID> upload(Principal user, jakarta.servlet.http.HttpServletRequest request) throws IOException {
        int limit=5*1024*1024;
        byte[] bytes=request.getInputStream().readNBytes(limit+1);
        return storeBytes(user, bytes);
    }

    public Map<String,UUID> storeBytes(Principal user, byte[] bytes) throws IOException {
        int limit=5*1024*1024;
        if(bytes==null||bytes.length==0)throw ApiProblem.invalid("photos","请选择一张图片");
        if(bytes.length>limit)throw new ApiProblem(413,"IMAGE_TOO_LARGE","photos","每张照片不能超过 5 MB");
        var id=UUID.randomUUID();
        try(var stream=new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))){
            var reader=ImageIO.getImageReaders(stream).next();
            try{
                reader.setInput(stream,true,true);
                int w=reader.getWidth(0),h=reader.getHeight(0);
                if(!Set.of("JPEG","PNG","WEBP").contains(reader.getFormatName().toUpperCase(Locale.ROOT))
                    || w<1 || h<1 || w>16000 || h>16000 || (long)w*h>25000000L)throw new IllegalArgumentException();
                var image=reader.read(0);
                Files.createDirectories(root);
                write(image,1920,path(id,false));
                write(image,480,path(id,true));
                db.sql("INSERT INTO media_asset(id,owner_id,bytes) VALUES(?,(SELECT id FROM reader WHERE public_id=?),?)")
                    .params(id,user.getName(),bytes.length).update();
            }finally{reader.dispose();}
        }catch(IOException|RuntimeException bad){
            erase(id);
            throw ApiProblem.invalid("photos","无法读取这张图片，请换一张 JPG、PNG 或 WebP 封面。");
        }
        return Map.of("id",id);
    }

    private Path path(UUID id,boolean thumb){return root.resolve(id+(thumb?"-small.jpg":".jpg"));}
    private void erase(UUID id) throws IOException{
        Files.deleteIfExists(path(id,true));
        Files.deleteIfExists(path(id,false));
    }
    private void write(BufferedImage source,int bound,Path file)throws IOException{
        double scale=Math.min(1.0,(double)bound/Math.max(source.getHeight(),source.getWidth()));
        int w=Math.max(1,(int)(source.getWidth()*scale)),h=Math.max(1,(int)(source.getHeight()*scale));
        var out=new BufferedImage(w,h,BufferedImage.TYPE_INT_RGB);
        var g=out.createGraphics();
        try{
            g.setColor(Color.WHITE);
            g.fillRect(0,0,w,h);
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION,RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.drawImage(source,0,0,w,h,null);
        }finally{g.dispose();}
        try(var stream=Files.newOutputStream(file,StandardOpenOption.CREATE_NEW)){ImageIO.write(out,"jpg",stream);}
    }

    @GetMapping("/{id}")
    ResponseEntity<byte[]> read(@PathVariable UUID id,@RequestParam(defaultValue="false") boolean thumb,Principal user) throws IOException {
        boolean visible=db.sql("""
            SELECT EXISTS(SELECT FROM media_asset m JOIN reader r ON r.id=m.owner_id
              WHERE m.id=? AND NOT m.retired AND (r.public_id=? OR EXISTS(SELECT FROM copy_photo WHERE asset_id=m.id)))
            """).params(id,user==null?"":user.getName()).query(Boolean.class).single();
        var p=path(id,thumb);
        if(!visible||!Files.isRegularFile(p))throw missing();
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore()).body(Files.readAllBytes(p));
    }
    @DeleteMapping("/{id}") @Transactional @ResponseStatus(HttpStatus.NO_CONTENT)
    void discard(@PathVariable UUID id,Principal user){
        db.sql("SELECT id FROM media_asset WHERE id=? FOR UPDATE").param(id).query(UUID.class).optional();
        if(db.sql("""
            UPDATE media_asset SET retired=true WHERE id=? AND owner_id=(SELECT id FROM reader WHERE public_id=?)
              AND NOT EXISTS(SELECT FROM copy_photo WHERE asset_id=?)
            """).params(id,user.getName(),id).update()!=1)throw missing();
    }

    private ApiProblem missing(){return new ApiProblem(404,"MEDIA_NOT_FOUND","photos","图片不可用");}

    @Scheduled(initialDelay=60000,fixedDelay=3600000) @Transactional
    public void clean()throws IOException{
        for(var id:db.sql("""
            SELECT id FROM media_asset m WHERE (retired OR created_at<now()-interval '24 hours')
            AND NOT EXISTS(SELECT FROM copy_photo WHERE asset_id=m.id) FOR UPDATE SKIP LOCKED
            """).query(UUID.class).list()){
            erase(id);
            db.sql("DELETE FROM media_asset WHERE id=?").param(id).update();
        }
    }
}
