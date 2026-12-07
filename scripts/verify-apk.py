"""Fail CI if the APK is missing native plugins or offline archive assets."""
import json
import sys
import zipfile
from pathlib import Path

apk = Path(sys.argv[1] if len(sys.argv) > 1 else "android/app/build/outputs/apk/debug/app-debug.apk")
with zipfile.ZipFile(apk) as archive:
    required = {
        "AndroidManifest.xml", "classes.dex", "assets/public/index.html",
        "assets/public/archive/worker-bundle.js", "assets/public/archive/libarchive.wasm",
        "assets/capacitor.plugins.json", "assets/capacitor.config.json",
    }
    missing = required - set(archive.namelist())
    if missing:
        raise SystemExit("APK missing required assets: " + ", ".join(sorted(missing)))
    wasm = archive.read("assets/public/archive/libarchive.wasm")
    if not wasm.startswith(b"\x00asm"):
        raise SystemExit("Archive decoder is not a valid WASM binary")
    plugins = {plugin["pkg"] for plugin in json.loads(archive.read("assets/capacitor.plugins.json"))}
    required_plugins = {"@capacitor/app", "@capacitor/filesystem", "@capacitor/keyboard", "@capacitor/share", "@capacitor/status-bar"}
    if required_plugins - plugins:
        raise SystemExit("APK missing plugins: " + ", ".join(sorted(required_plugins - plugins)))
    config = json.loads(archive.read("assets/capacitor.config.json"))
    if config.get("appId") != "com.editorunity.app" or config.get("server", {}).get("url"):
        raise SystemExit("APK must load the bundled editor, not a remote dev server")
print(f"Verified {apk}: bundled editor, archive WASM, and all 5 Android plugins ({apk.stat().st_size:,} bytes)")
