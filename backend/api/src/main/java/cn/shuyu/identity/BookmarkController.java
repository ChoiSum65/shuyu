package cn.shuyu.identity;

import cn.shuyu.ApiProblem;
import java.security.Principal;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1/me/bookmarks/{bookNo}", "/mp/v1/me/bookmarks/{bookNo}"})
class BookmarkController {
    private final JdbcClient db;
    BookmarkController(JdbcClient db) { this.db=db; }

    @PutMapping @ResponseStatus(HttpStatus.NO_CONTENT)
    void save(Principal principal,@PathVariable String bookNo) {
        int changed=db.sql("""
            INSERT INTO bookmark(reader_id,copy_id)
            SELECT r.id,b.id FROM reader r CROSS JOIN book_copy b WHERE r.public_id=? AND b.book_no=?
            ON CONFLICT (reader_id,copy_id) DO UPDATE SET saved_at=bookmark.saved_at
            """).params(principal.getName(),bookNo).update();
        if (changed==0) throw new ApiProblem(409,"COPY_UNAVAILABLE","","这本书已无法收藏");
    }

    @DeleteMapping @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(Principal principal,@PathVariable String bookNo) {
        db.sql("""
            DELETE FROM bookmark USING reader r,book_copy b WHERE reader_id=r.id AND copy_id=b.id
            AND r.public_id=? AND b.book_no=?
            """).params(principal.getName(),bookNo).update();
    }
}
