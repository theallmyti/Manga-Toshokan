// Maps tap feedback settings to the phone vibrator.
package com.yourname.mangatracker.plugins;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MangaHaptics")
public class MangaHaptics extends Plugin {
    /** Vibrates for a recognized strength; unsupported hardware and off are silent. */
    @PluginMethod
    public void buzz(PluginCall call) {
        Vibrator vibrator = getContext().getSystemService(Vibrator.class);
        if (Build.VERSION.SDK_INT >= 31) {
            VibratorManager manager = getContext().getSystemService(VibratorManager.class);
            if (manager != null) vibrator = manager.getDefaultVibrator();
        }
        int duration;
        int amplitude;
        switch (call.getString("strength", "")) {
            case "light": duration = 6; amplitude = 55; break;
            case "medium": duration = 12; amplitude = 100; break;
            case "normal": duration = 18; amplitude = 160; break;
            case "strong": duration = 32; amplitude = 255; break;
            default: call.resolve(); return;
        }
        if (vibrator != null && vibrator.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator.vibrate(VibrationEffect.createOneShot(duration, amplitude));
            } else {
                vibrator.vibrate(duration);
            }
        }
        call.resolve();
    }
}
