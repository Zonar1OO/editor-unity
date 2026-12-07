import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const run = (command, args, cwd = root) => {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status || 1);
};
run("npm", ["run", "build"]);
if (!existsSync(resolve(root, "android")))
  run("npx", ["cap", "add", "android"]);
run(process.execPath, ["scripts/configure-android.mjs"]);
run("npx", ["cap", "sync", "android"]);
if (process.argv.includes("--build")) {
  if (
    !(
      process.env.ANDROID_HOME ||
      process.env.ANDROID_SDK_ROOT ||
      existsSync(resolve(root, "android/local.properties"))
    )
  ) {
    console.error(
      "Android-проект подготовлен. Для APK нужны JDK 17 и Android SDK: задайте ANDROID_HOME или откройте проект в Android Studio. Без SDK можно собрать APK через workflow Build Android APK в GitHub Actions."
    );
    process.exit(1);
  }
  run(
    process.platform === "win32" ? "gradlew.bat" : "./gradlew",
    ["assembleDebug", "--no-daemon"],
    resolve(root, "android")
  );
  console.log("APK: android/app/build/outputs/apk/debug/app-debug.apk");
} else console.log("Android-проект готов. Откройте его: npx cap open android");
