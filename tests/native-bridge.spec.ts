import { test, expect } from "@playwright/test";
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test.beforeEach(async ({ page }) => {
  // Contract test of the real Capacitor JS proxies. This does not replace a device APK test.
  await page.addInitScript(() => {
    const win = window as any;
    win.androidBridge = {};
    win.nativeCalls = [];
    win.nativeListeners = {};
    const methods: Record<string, string[]> = {
      App: ["exitApp"],
      Filesystem: ["readdir", "deleteFile", "writeFile", "getUri"],
      Share: ["share"],
      Keyboard: ["hide"],
      StatusBar: ["setOverlaysWebView", "setBackgroundColor", "setStyle"],
    };
    win.Capacitor = {
      PluginHeaders: Object.entries(methods).map(([name, methods]) => ({
        name,
        methods: [
          ...methods.map((name) => ({ name, rtype: "promise" })),
          { name: "addListener", rtype: "callback" },
          { name: "removeListener", rtype: "callback" },
        ],
      })),
      nativePromise: async (plugin: string, method: string, options: any) => {
        win.nativeCalls.push({ plugin, method, options });
        if (method === "readdir") return { files: [] };
        if (method === "getUri")
          return {
            uri:
              "file:///data/user/0/com.editorunity.app/cache/" + options.path,
          };
        return {};
      },
      nativeCallback: (
        plugin: string,
        method: string,
        options: any,
        callback: (event: unknown) => void
      ) => {
        win.nativeCalls.push({ plugin, method, options });
        win.nativeListeners[plugin + "." + options.eventName] = callback;
        return "listener-" + win.nativeCalls.length;
      },
    };
  });
  await page.goto("/");
  await expect(page.locator("#consoleBody")).toContainText("Мастерская готова");
});

test("Native Android export writes a cache JSON file and shares its URI instead of blob download", async ({
  page,
}) => {
  await expect(page.locator("html")).toHaveClass(/native-android/);
  await page.locator('#mobileDock [data-open-dialog="filesDialog"]').tap();
  await expect(page.locator("#exportHint")).toContainText("через Android");
  await page.locator("#btnExportProject").tap();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).nativeCalls.some(
          (c: any) => c.plugin === "Share" && c.method === "share"
        )
      )
    )
    .toBe(true);
  const calls = await page.evaluate(() => (window as any).nativeCalls);
  const write = calls.find(
    (c: any) => c.plugin === "Filesystem" && c.method === "writeFile"
  );
  expect(write.options.directory).toBe("CACHE");
  expect(write.options.encoding).toBe("utf8");
  expect(JSON.parse(write.options.data).objects).toHaveLength(2);
  const share = calls.find(
    (c: any) => c.plugin === "Share" && c.method === "share"
  );
  expect(share.options.files[0]).toMatch(
    /^file:.*\/cache\/exports\/scene-\d+\.json$/
  );
  expect(
    calls.find((c: any) => c.method === "setOverlaysWebView").options.overlay
  ).toBe(false);
});

test("Native back, keyboard and app lifecycle callbacks are registered and act on the editor", async ({
  page,
}) => {
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys((window as any).nativeListeners).length)
    )
    .toBeGreaterThanOrEqual(4);
  await page.locator('#mobileDock [data-panel="right"]').tap();
  await page.evaluate(() =>
    (window as any).nativeListeners["App.backButton"]({})
  );
  await expect(page.locator("#right")).toBeHidden();
  await page.evaluate(() =>
    (window as any).nativeListeners["Keyboard.keyboardDidShow"]({
      keyboardHeight: 300,
    })
  );
  await expect(page.locator("#mobileDock")).toBeHidden();
  await page.evaluate(() =>
    (window as any).nativeListeners["App.backButton"]({})
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).nativeCalls.some(
          (c: any) => c.plugin === "Keyboard" && c.method === "hide"
        )
      )
    )
    .toBe(true);
  await page.evaluate(() =>
    (window as any).nativeListeners["Keyboard.keyboardDidHide"]({})
  );
  await page.locator("#btnMobilePlay").tap();
  await page.evaluate(() =>
    (window as any).nativeListeners["App.appStateChange"]({ isActive: false })
  );
  expect(await page.evaluate(() => (window as any).engine.isRunning())).toBe(
    false
  );
  await page.evaluate(() =>
    (window as any).nativeListeners["App.appStateChange"]({ isActive: true })
  );
  await expect(page.locator("#btnMobilePlay")).toHaveText("▶ Пуск");
});
