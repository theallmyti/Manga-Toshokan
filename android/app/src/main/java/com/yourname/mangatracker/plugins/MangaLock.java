// Uses the phone's own enrolled screen lock for the Private screen.
package com.yourname.mangatracker.plugins;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MangaLock")
public class MangaLock extends Plugin {
    private PluginCall current;
    private CancellationSignal signal;

    /** Starts authentication on the UI thread. Only a system success can grant access. */
    @PluginMethod
    public void verify(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (current != null) { call.reject("Device authentication is already open."); return; }
            current = call;
            try {
                KeyguardManager keyguard = getContext().getSystemService(KeyguardManager.class);
                if (keyguard == null || !keyguard.isDeviceSecure()) {
                    finish(call, false, false, "Set up a screen lock in Android settings.");
                } else if (Build.VERSION.SDK_INT >= 28) {
                    showBiometrics(call);
                } else {
                    showCredential(call);
                }
            } catch (RuntimeException error) {
                finish(call, false, false, "Device authentication is unavailable.");
            }
        });
    }

    /** Uses enrolled biometrics with built-in or separate device credential fallback, depending on API. */
    private void showBiometrics(PluginCall call) {
        signal = new CancellationSignal();
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(getContext()).setTitle("Unlock Private");
        if (Build.VERSION.SDK_INT >= 30) {
            builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK
                | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        } else {
            builder.setNegativeButton("Use screen lock", getContext().getMainExecutor(), (dialog, which) -> fallback(call));
        }
        builder.build().authenticate(signal, getContext().getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                /** Resolves only on the OS-reported authentication success. */
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    if (signal != null) finish(call, true, false, null);
                }

                /** Separates cancellation and unavailable hardware from successful authentication. */
                @Override public void onAuthenticationError(int error, CharSequence message) {
                    if (signal == null || current != call) return;
                    if (Build.VERSION.SDK_INT < 30 && (error == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS
                        || error == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT
                        || error == BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE
                        || error == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT
                        || error == BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT)) {
                        fallback(call);
                        return;
                    }
                    boolean cancelled = error == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                        || error == BiometricPrompt.BIOMETRIC_ERROR_CANCELED;
                    finish(call, false, cancelled, cancelled ? null : "Device authentication did not succeed.");
                }
            });
    }

    /** Hands an active biometric request to Keyguard without letting late biometric callbacks finish it. */
    private void fallback(PluginCall call) {
        if (current != call || signal == null) return;
        signal = null;
        try {
            showCredential(call);
        } catch (RuntimeException error) {
            finish(call, false, false, "Device authentication is unavailable.");
        }
    }

    /** Opens the system PIN, password or pattern on older Android versions if configured. */
    private void showCredential(PluginCall call) {
        KeyguardManager manager = getContext().getSystemService(KeyguardManager.class);
        Intent credential = manager == null ? null : manager.createConfirmDeviceCredentialIntent("Unlock Private", null);
        if (credential == null) {
            finish(call, false, false, "Set up a screen lock in Android settings.");
            return;
        }
        startActivityForResult(call, credential, "credentialResult");
    }

    /** Accepts only a successful system activity result for the current call. */
    @ActivityCallback
    private void credentialResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean ok = result.getResultCode() == Activity.RESULT_OK;
        finish(call, ok, !ok, null);
    }

    /** Resolves the active request once and drops its cancellation signal. */
    private void finish(PluginCall call, boolean ok, boolean cancelled, String reason) {
        if (current != call) return;
        current = null;
        signal = null;
        JSObject result = new JSObject().put("ok", ok).put("cancelled", cancelled);
        if (reason != null) result.put("reason", reason);
        call.resolve(result);
    }

    /** Cancels a dismissed activity's outstanding request so it cannot grant access later. */
    @Override protected void handleOnDestroy() {
        CancellationSignal pending = signal;
        if (current != null) finish(current, false, true, null);
        if (pending != null) pending.cancel();
    }
}
