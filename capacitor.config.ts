import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Capacitor configuration — wraps the web engine into a native Android app.
 *
 * Build the Android APK with:
 *   npm run build
 *   npx cap add android
 *   npx cap sync
 *   npx cap open android   # opens Android Studio
 *   # or build the APK directly:
 *   cd android && ./gradlew assembleDebug
 *
 * The web build output (dist/) is the app source; Capacitor serves it inside a
 * native WebView on the device, giving full access to the 3D engine and the
 * touch controls on Android.
 */
const config: CapacitorConfig = {
  appId: "com.editorunity.app",
  appName: "Editor Unity",
  webDir: "dist",
  android: {
    // allow cleartext so models can be loaded from http test servers
    allowMixedContent: true,
    backgroundColor: "#1b1e23",
  },
  plugins: {
    Keyboard: { resizeOnFullScreen: true },
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: "#1b1e23",
      style: "DARK",
    },
  },
  server: {
    // allow the WebView to load from any host (dev + local assets)
    androidScheme: "https",
  },
};

export default config;
