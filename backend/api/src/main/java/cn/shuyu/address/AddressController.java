package cn.shuyu.address;

import static cn.shuyu.ApiProblem.*;
import cn.shuyu.ApiProblem;
import java.security.Principal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping({"/api/v1", "/mp/v1"})
public class AddressController {
    private final JdbcClient db;
    AddressController(JdbcClient db) { this.db=db; }
    record Region(String province,String city,List<String> districts) {}
    public record Address(UUID id,String name,String phone,String province,String city,String district,
                   String detail,String tag,boolean primary) {}
    public record Input(String name,String phone,String province,String city,String district,
                 String detail,String tag,boolean primary) {}

    @GetMapping("/regions")
    Map<String,Object> regions() {
        var items=db.sql("SELECT * FROM region ORDER BY ordinal").query((r,i) ->
            new Region(r.getString("province"),r.getString("city"),districts(r.getString("districts")))).list();
        return Map.of("version","2026.12","items",items);
    }
    private List<String> districts(String raw) { return raw.isBlank()?List.of():List.of(raw.split(" +")); }

    // Serialize all mutations for one owner, including the empty-list case.
    private long owner(Principal user,boolean lock) {
        return db.sql("SELECT id FROM reader WHERE public_id=?"+(lock?" FOR UPDATE":""))
            .param(user.getName()).query(Long.class).single();
    }
    private List<Address> list(long owner) {
        return db.sql("""
            SELECT id,name,phone,province,city,district,detail,tag,is_default AS "primary"
            FROM address WHERE owner_id=? ORDER BY is_default DESC,seq
            """).param(owner).query(Address.class).list();
    }
    private Address resolve(long owner,UUID id) {
        return list(owner).stream().filter(a->a.id.equals(id)).findFirst().orElseThrow(()->
            new ApiProblem(404,"ADDRESS_NOT_FOUND","","地址已失效，请重新选择"));
    }
    @GetMapping("/me/addresses")
    Map<String,List<Address>> addresses(Principal user) { return Map.of("items",list(owner(user,false))); }
    @GetMapping("/me/addresses/{id}")
    Address get(Principal user,@PathVariable UUID id) { return resolve(owner(user,false),id); }

    @PostMapping("/me/addresses") @Transactional @ResponseStatus(HttpStatus.CREATED)
    Address add(Principal user,@RequestBody Input input) { return save(owner(user,true),null,input); }
    @PatchMapping("/me/addresses/{id}") @Transactional
    public Address edit(Principal user,@PathVariable UUID id,@RequestBody Input input) {
        return save(owner(user,true),id,input);
    }
    private Address save(long owner,UUID id,Input input) {
        boolean primary=(id==null?list(owner).isEmpty():resolve(owner,id).primary) || input.primary;
        String name=clean(input.name),phone=clean(input.phone),p=clean(input.province),c=clean(input.city),
            d=clean(input.district),detail=clean(input.detail),tag=clean(input.tag);
        if (!length(name,2,20)) throw invalid("name","请填写 2–20 字的收件人姓名");
        if (!phone.matches("[0-9]{11}")) throw invalid("phone","请输入正确的 11 位手机号");
        if (p.isEmpty()) throw invalid("province","请选择所在省份");
        var options=districts(db.sql("SELECT districts FROM region WHERE province=? AND city=?")
            .params(p,c).query(String.class).optional().orElseThrow(()->invalid("city","请选择所在城市")));
        if (options.isEmpty()?!d.isEmpty():!options.contains(d)) throw invalid("district","请选择所在区县");
        if (!length(detail,5,60)) throw invalid("detail","请填写 5–60 字的详细地址");
        if (!Set.of("","家","学校","公司","其他").contains(tag)) throw invalid("tag","请选择地址标签");
        if (primary) reset(owner);
        if (id==null) {
            id=db.sql("""
                INSERT INTO address(name,phone,province,city,district,detail,tag,is_default,owner_id)
                VALUES (?,?,?,?,?,?,?,?,?) RETURNING id
                """).params(name,phone,p,c,d,detail,tag,primary,owner).query(UUID.class).single();
        } else {
            db.sql("""
                UPDATE address SET name=?,phone=?,province=?,city=?,district=?,detail=?,tag=?,is_default=?
                WHERE owner_id=? AND id=?
                """).params(name,phone,p,c,d,detail,tag,primary,owner,id).update();
        }
        return resolve(owner,id);
    }
    private boolean length(String text,int min,int max) {
        int n=text.codePointCount(0,text.length());
        return n>=min && n<=max;
    }
    private void reset(long owner) {
        db.sql("UPDATE address SET is_default=false WHERE owner_id=? AND is_default").param(owner).update();
    }
    @PutMapping("/me/addresses/{id}/default") @Transactional
    Address setDefault(Principal user,@PathVariable UUID id) {
        long owner=owner(user,true);
        resolve(owner,id);
        reset(owner);
        db.sql("UPDATE address SET is_default=true WHERE owner_id=? AND id=?").params(owner,id).update();
        return resolve(owner,id);
    }
    @DeleteMapping("/me/addresses/{id}") @Transactional @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(Principal user,@PathVariable UUID id) {
        long owner=owner(user,true);
        boolean primary=resolve(owner,id).primary;
        db.sql("DELETE FROM address WHERE owner_id=? AND id=?").params(owner,id).update();
        if (primary) db.sql("""
            UPDATE address SET is_default=true WHERE id=(
                SELECT id FROM address WHERE owner_id=? ORDER BY seq LIMIT 1)
            """).param(owner).update();
    }
}
