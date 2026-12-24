// Switches the launcher entry to the icon selected by Settings.
package com.yourname.mangatracker.plugins;

import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "MangaIcon")
public class MangaIcon extends Plugin {
    private static final String[] KINDS = {"round", "quiet", "line", "bold"};
    private static final String[] ALIASES = {"LauncherRound", "LauncherQuiet", "LauncherLine", "LauncherBold"};

    /** Enables the chosen alias before disabling others, or switches all atomically on API 33+. */
    @PluginMethod
    public void select(PluginCall call) {
        String kind = call.getString("kind", "round");
        int chosen = java.util.Arrays.asList(KINDS).indexOf(kind);
        if (chosen < 0) { call.reject("Unknown launcher icon."); return; }
        PackageManager packages = getContext().getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                List<PackageManager.ComponentEnabledSetting> settings = new ArrayList<>();
                for (int i = 0; i < ALIASES.length; i++) {
                    settings.add(new PackageManager.ComponentEnabledSetting(alias(i), state(i == chosen), PackageManager.DONT_KILL_APP));
                }
                packages.setComponentEnabledSettings(settings);
            } else {
                packages.setComponentEnabledSetting(alias(chosen), state(true), PackageManager.DONT_KILL_APP);
                for (int i = 0; i < ALIASES.length; i++) {
                    if (i != chosen) packages.setComponentEnabledSetting(alias(i), state(false), PackageManager.DONT_KILL_APP);
                }
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (RuntimeException error) {
            call.reject("Could not switch launcher icons.");
        }
    }

    /** Builds the local component declared in AndroidManifest.xml for the given icon index. */
    private ComponentName alias(int index) {
        return new ComponentName(getContext(), "com.yourname.mangatracker." + ALIASES[index]);
    }

    /** Maps enabled state to Android's explicit alias override. */
    private int state(boolean enabled) {
        return enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
    }
}
