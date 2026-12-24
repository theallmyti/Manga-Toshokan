// Opens validated web links outside the app's WebView.
package com.yourname.mangatracker.plugins;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URI;

@CapacitorPlugin(name = "MangaLinks")
public class MangaLinks extends Plugin {
    /** Opens the supplied HTTP(S) URL in a browsable activity or reports failure. */
    @PluginMethod
    public void open(PluginCall call) {
        JSObject result = new JSObject();
        try {
            URI url = URI.create(call.getString("url", ""));
            if ((! "http".equals(url.getScheme()) && ! "https".equals(url.getScheme()))
                || url.getHost() == null || url.getRawUserInfo() != null) {
                result.put("opened", false);
                result.put("reason", "Unsafe link refused.");
            } else {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.toASCIIString()));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                getActivity().startActivity(intent);
                result.put("opened", true);
            }
        } catch (RuntimeException error) {
            result.put("opened", false);
            result.put("reason", "Could not open this web link.");
        }
        call.resolve(result);
    }
}
