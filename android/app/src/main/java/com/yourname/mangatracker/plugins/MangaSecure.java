// Sets the window screenshot flag for the Private screen.
package com.yourname.mangatracker.plugins;

import android.view.WindowManager;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MangaSecure")
public class MangaSecure extends Plugin {
    /** Applies the requested flag on the UI thread before resolving to the caller. */
    @PluginMethod
    public void setProtected(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (getActivity().isFinishing() || getActivity().isDestroyed()) {
                call.reject("Screenshot protection cannot be changed after the screen closes.");
                return;
            }
            if (Boolean.TRUE.equals(call.getBoolean("on"))) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
            call.resolve();
        });
    }
}
