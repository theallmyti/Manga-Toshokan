// Selects the Android Capacitor bridge for platform wrappers.

/** Returns whether this page is running in the Android app. */
export function isAndroid() {
  return globalThis.Capacitor?.getPlatform?.() === 'android';
}

/** Looks up a registered Android plugin. An older shell may lack it. */
export function androidPlugin(name) {
  return isAndroid() ? globalThis.Capacitor.Plugins?.[name] : undefined;
}
