package cn.shuyu.discovery;

import java.security.Principal;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1", "/mp/v1"})
class BookController {
    private final PublicCatalog catalog;
    private final ReaderContext contexts;
    BookController(PublicCatalog catalog, ReaderContext contexts) {
        this.catalog = catalog;
        this.contexts = contexts;
    }

    @GetMapping("/books/{bookNo}")
    PublicCatalog.Book detail(@PathVariable String bookNo) {
        return catalog.detail(bookNo);
    }

    @GetMapping("/me/books/{bookNo}/context")
    ResponseEntity<ReaderContext.Context> context(@PathVariable String bookNo, Principal principal) {
        var result = contexts.load(bookNo, principal == null ? null : principal.getName());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate()).body(result);
    }

    static final class MissingBook extends cn.shuyu.ApiProblem {
        MissingBook(){super(404,"BOOK_NOT_FOUND","","找不到这一册书");}
    }
}
