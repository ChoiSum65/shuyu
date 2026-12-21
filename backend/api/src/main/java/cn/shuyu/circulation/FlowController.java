package cn.shuyu.circulation;

import java.security.Principal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import cn.shuyu.circulation.Circulation.*;

@RestController
@RequestMapping({"/api/v1", "/mp/v1"})
public class FlowController {
    private final Circulation service;
    private final Shipping shipping;
    private final Receipts receipts;
    FlowController(Circulation service,Shipping shipping,Receipts receipts){this.service=service;this.shipping=shipping;this.receipts=receipts;}
    record Confirmation(UUID revision){}
    record Finish(int station){}
    @PostMapping("/cycles/{id}/return")
    Transfer returnBook(@PathVariable String id,Principal user){return service.startReturn(id,user);}
    @PostMapping("/cycles/{id}/wait") @ResponseStatus(HttpStatus.NO_CONTENT)
    void keepWaiting(@PathVariable String id,Principal user){shipping.overdue(id,false,user);}
    @PostMapping("/cycles/{id}/exit") @ResponseStatus(HttpStatus.NO_CONTENT)
    void exit(@PathVariable String id,Principal user){shipping.overdue(id,true,user);}
    @PostMapping("/legs/{leg}/dispatch")
    Transfer dispatch(@PathVariable UUID leg,@RequestBody Shipping.Input input,Principal user){return shipping.submit(leg,input,false,user);}
    @PatchMapping("/legs/{leg}/delivery")
    public Transfer edit(@PathVariable UUID leg,@RequestBody Shipping.Input input,Principal user){return shipping.submit(leg,input,true,user);}
    @PostMapping("/legs/{leg}/confirm")
    Receipts.Receipt confirm(@PathVariable UUID leg,@RequestBody Confirmation input,Principal user){return receipts.confirm(leg,input.revision,user.getName());}
    @PostMapping("/books/{no}/finish") @ResponseStatus(HttpStatus.NO_CONTENT)
    void finish(@PathVariable String no,@RequestBody Finish input,Principal user){shipping.finish(no,input.station,user);}
    record Choice(UUID addressId){}
    record Preview(Candidate candidate){}

    @PostMapping("/books/{no}/queue/me")
    Position join(@PathVariable String no,Principal user){return service.join(no,user);}

    @DeleteMapping("/books/{no}/queue/me") @ResponseStatus(HttpStatus.NO_CONTENT)
    void leave(@PathVariable String no,@RequestParam UUID entryId,Principal user){service.leave(no,entryId,user);}

    @GetMapping("/books/{no}/candidates")
    Preview next(@PathVariable String no,@RequestParam(required=false) UUID after,
        @RequestParam(defaultValue="0")int previous,Principal user){
        return new Preview(service.candidate(no,after,previous,user).orElse(null));
    }

    @PostMapping("/books/{no}/cycles")
    Transfer invite(@PathVariable String no,@RequestBody Invite input,Principal user){return service.invite(no,input,user);}

    @GetMapping("/cycles/{id}")
    Transfer get(@PathVariable String id,Principal user){return service.view(id,user);}

    @PostMapping("/cycles/{id}/accept")
    Transfer accept(@PathVariable String id,@RequestBody Choice choice,Principal user){
        return service.accept(id,choice.addressId,user);
    }
    @PutMapping("/cycles/{id}/return-address")
    Transfer update(@PathVariable String id,@RequestBody Choice choice,Principal user){
        return service.changeReturn(id,choice.addressId,user);
    }
    @PostMapping("/cycles/{id}/decline") @ResponseStatus(HttpStatus.NO_CONTENT)
    void decline(@PathVariable String id,Principal user){service.close(id,false,user);}
    @PostMapping("/cycles/{id}/withdraw") @ResponseStatus(HttpStatus.NO_CONTENT)
    void withdraw(@PathVariable String id,Principal user){service.close(id,true,user);}
}
