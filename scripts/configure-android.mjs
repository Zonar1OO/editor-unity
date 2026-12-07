import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const manifest = resolve(
  process.argv[2] || "android",
  "app/src/main/AndroidManifest.xml"
);
const source = readFileSync(manifest, "utf8");
const updated = source.replace(
  /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/,
  (activity) =>
    activity.includes("android:windowSoftInputMode")
      ? activity
      : activity.replace(
          "android:name=",
          'android:windowSoftInputMode="adjustResize"\n            android:name='
        )
);
if (updated !== source) writeFileSync(manifest, updated);
