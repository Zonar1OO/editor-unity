import { App } from "@capacitor/app";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Keyboard } from "@capacitor/keyboard";
import { Share } from "@capacitor/share";
import { StatusBar, Style } from "@capacitor/status-bar";
import { nativeAndroid } from "./Device";
import { downloadJson } from "../engine/SceneSerializer";

/** Scoped cache + Android's system share sheet, not browser blob downloads in a WebView. */
export async function exportProject(
  data: unknown
): Promise<"shared" | "downloaded"> {
  if (!nativeAndroid) {
    downloadJson(data, "scene.json");
    return "downloaded";
  }
  const path = `exports/scene-${Date.now()}.json`;
  // Keep a few prior exports so another app can finish reading its shared URI.
  try {
    const { files } = await Filesystem.readdir({
      path: "exports",
      directory: Directory.Cache,
    });
    for (const file of files
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(2)) {
      if (/^scene-\d+\.json$/.test(file.name))
        await Filesystem.deleteFile({
          path: `exports/${file.name}`,
          directory: Directory.Cache,
        });
    }
  } catch {
    /* First export has no cache directory. */
  }
  await Filesystem.writeFile({
    path,
    data: JSON.stringify(data),
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
    recursive: true,
  });
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
  await Share.share({
    title: "Сцена Editor Unity",
    files: [uri],
    dialogTitle: "Сохранить или отправить сцену",
  });
  return "shared";
}

export async function setupAndroid(
  onBack: () => void,
  onPause: () => void,
  onResume: () => void
) {
  if (!nativeAndroid) return;
  await Promise.allSettled([
    StatusBar.setOverlaysWebView({ overlay: false }),
    StatusBar.setBackgroundColor({ color: "#1b1e23" }),
    StatusBar.setStyle({ style: Style.Dark }),
    App.addListener("backButton", onBack),
    App.addListener("appStateChange", ({ isActive }) =>
      isActive ? onResume() : onPause()
    ),
    Keyboard.addListener("keyboardDidShow", () => {
      document.documentElement.classList.add("keyboard-open");
      setTimeout(
        () => document.activeElement?.scrollIntoView({ block: "nearest" }),
        120
      );
    }),
    Keyboard.addListener("keyboardDidHide", () =>
      document.documentElement.classList.remove("keyboard-open")
    ),
  ]);
}
export async function hideAndroidKeyboard() {
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  if (nativeAndroid) await Keyboard.hide().catch(() => {});
}
export const exitAndroid = () => App.exitApp();
