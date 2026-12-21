package cn.shuyu.mp;

import cn.shuyu.ApiProblem;
import cn.shuyu.address.AddressController;
import cn.shuyu.catalog.MediaController;
import cn.shuyu.catalog.Publishing;
import cn.shuyu.circulation.Circulation;
import cn.shuyu.circulation.FlowController;
import cn.shuyu.circulation.Shipping;
import cn.shuyu.identity.ProfileController;
import java.io.IOException;
import java.security.Principal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/**
 * Explicit POST edit aliases and multipart media upload adapter for WeChat Mini Program,
 * where wx.request does not support PATCH and low-memory devices may use wx.uploadFile.
 * All validation, locking, and business rules delegate directly to the shared controllers/services.
 */
@RestController
@RequestMapping("/mp/v1")
class MpCompatController {
    private final ProfileController profile;
    private final AddressController addresses;
    private final Publishing publishing;
    private final FlowController flow;
    private final MediaController media;

    MpCompatController(
            ProfileController profile,
            AddressController addresses,
            Publishing publishing,
            FlowController flow,
            MediaController media) {
        this.profile = profile;
        this.addresses = addresses;
        this.publishing = publishing;
        this.flow = flow;
        this.media = media;
    }

    @PostMapping("/me/profile/edit")
    ProfileController.Identity editProfile(Principal user, @RequestBody ProfileController.Edit edit) {
        return profile.update(user, edit);
    }

    @PostMapping("/me/addresses/{id}/edit")
    AddressController.Address editAddress(
            Principal user, @PathVariable UUID id, @RequestBody AddressController.Input input) {
        return addresses.edit(user, id, input);
    }

    @PostMapping("/books/{number}/edit")
    Publishing.Created editBook(
            @PathVariable String number, Principal user, @RequestBody Publishing.Edit edit) {
        return publishing.edit(number, user, edit);
    }

    @PostMapping("/legs/{leg}/delivery/edit")
    Circulation.Transfer editDelivery(
            @PathVariable UUID leg, @RequestBody Shipping.Input input, Principal user) {
        return flow.edit(leg, input, user);
    }

    @PostMapping(value = "/media/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, UUID> uploadMultipart(Principal user, @RequestParam("file") MultipartFile file) throws IOException {
        if (file == null || file.isEmpty()) {
            throw ApiProblem.invalid("photos", "请选择一张图片");
        }
        int limit = 5 * 1024 * 1024;
        if (file.getSize() > limit) {
            throw new ApiProblem(413, "IMAGE_TOO_LARGE", "photos", "每张照片不能超过 5 MB");
        }
        return media.storeBytes(user, file.getInputStream().readNBytes(limit + 1));
    }
}
