import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const selected = (page: Page) =>
  page.evaluate(() => {
    const root = (window as any).engine.scene.getSelected()?.root;
    return (
      root && {
        position: root.position.toArray(),
        rotation: root.rotation.toArray().slice(0, 3),
        scale: root.scale.toArray(),
      }
    );
  });
const camera = (page: Page) =>
  page.evaluate(() => (window as any).engine.camera.position.toArray());
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#consoleBody")).toContainText("Мастерская готова");
});

test("Android-first dock, large hit areas and mutually exclusive sheets", async ({
  page,
}) => {
  expect(await page.locator("html").getAttribute("class")).toContain(
    "mobile-layout"
  );
  for (const locator of [
    page.locator("#btnSaveScene"),
    page.locator("#btnMobilePlay"),
    ...(await page.locator("#mobileDock button").all()),
  ]) {
    const rect = (await locator.boundingBox())!;
    expect(rect.width).toBeGreaterThanOrEqual(44);
    expect(rect.height).toBeGreaterThanOrEqual(44);
    expect(rect.x + rect.width).toBeLessThanOrEqual(391);
  }
  await page.locator('#mobileDock [data-panel="left"]').tap();
  const sheet = (await page.locator("#left").boundingBox())!;
  expect(sheet.y).toBeGreaterThan(100);
  expect(sheet.width).toBe(390);
  await page.locator('#mobileDock [data-panel="right"]').tap();
  await expect(page.locator("#left")).toBeHidden();
  await expect(page.locator("#right")).toBeVisible();
  await page.locator('[data-expand-sheet="right"]').tap();
  expect((await page.locator("#right").boundingBox())!.y).toBeLessThan(60);
  await page.locator('#right [data-panel="right"]').tap();
  await expect(page.locator("#right")).toBeHidden();
});

test("Touch-only precise move, rotate, scale and text fields", async ({
  page,
}) => {
  await page.locator('#mobileDock [data-panel="right"]').tap();
  await page.locator("#nudgePlus").tap();
  expect((await selected(page)).position[0]).toBe(1);
  await page.locator("#nudgeMode").selectOption("rotate");
  await page.locator('[data-nudge-axis="1"]').tap();
  await page.locator("#nudgeStep").selectOption("15");
  await page.locator("#nudgePlus").tap();
  expect((await selected(page)).rotation[1]).toBeCloseTo(Math.PI / 12);
  await page.locator("#nudgeMode").selectOption("scale");
  await page.locator("#nudgePlus").tap();
  expect((await selected(page)).scale[1]).toBeCloseTo(1.6);
  await page.locator("#pName").fill("Моя карта");
  await page.locator("#pName").blur();
  await expect(page.locator("#overlay")).toContainText("Моя карта");
});

test("Camera modes and hold buttons work without mouse or keys", async ({
  page,
}) => {
  await page.locator('[data-touch-mode="pan"]').tap();
  await expect(page.locator('[data-touch-mode="pan"]')).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  const initial = await camera(page);
  await page.locator('[data-camera-hold="zoomIn"]').first().tap();
  expect(await camera(page)).not.toEqual(initial);
  await page.locator('[data-open-dialog="cameraDialog"]').first().tap();
  const before = await camera(page);
  await page.locator('#cameraDialog [data-camera-hold="up"]').tap();
  expect((await camera(page))[1]).toBeGreaterThan(before[1]);
  await page.locator('#cameraDialog [data-view="top"]').tap();
  await expect(page.locator('#cameraDialog [data-view="top"]')).toHaveClass(
    /active/
  );
});

test("Actual Android-like touch drag rotates the scene", async ({ page }) => {
  const before = await camera(page);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 130, y: 350 }],
  });
  for (let i = 1; i <= 8; i++)
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 130 + 12 * i, y: 350 + 3 * i }],
    });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect.poll(() => camera(page)).not.toEqual(before);
});

test("Landscape remains touch UI, panels do not compress the canvas", async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator("#mobileDock")).toBeVisible();
  await page.locator('#mobileDock [data-panel="right"]').tap();
  const canvas = (await page.locator("#scene").boundingBox())!,
    props = (await page.locator("#right").boundingBox())!;
  expect(canvas.width).toBe(844);
  expect(props.width).toBeLessThan(430);
  expect(props.y).toBeLessThan(60);
  await page.locator('#right [data-tab="script"]').tap();
  expect((await page.locator("#right").boundingBox())!.width).toBeGreaterThan(
    800
  );
});

test("Scene and script survive reload through local backup recovery", async ({
  page,
}) => {
  await page.locator('#mobileDock [data-panel="right"]').tap();
  await page.locator("#nudgePlus").tap();
  await page.locator('[data-tab="script"]').tap();
  await page.locator("#codeEditor").fill('// Мой код\nengine.log("Привет");');
  await page.locator("#btnSaveScene").tap();
  await expect(page.locator("#toast")).toContainText("сохранены на устройстве");
  await page.reload();
  await expect(page.locator("#recoveryDialog")).toBeVisible();
  await page.locator("#btnRecoverProject").tap();
  await expect(page.locator("#recoveryDialog")).toBeHidden();
  expect(
    await page.evaluate(
      () => (window as any).engine.scene.allObjects()[0].root.position.x
    )
  ).toBe(1);
  await expect(page.locator("#codeEditor")).toHaveValue(
    '// Мой код\nengine.log("Привет");'
  );
});

test("Android file picker accepts arbitrary MIME types, real 7z imports and JSON exports", async ({
  page,
}) => {
  await expect(page.locator("#modelFile")).toHaveAttribute("accept", "*/*");
  await page.locator('#mobileDock [data-open-dialog="filesDialog"]').tap();
  const chooser = page.waitForEvent("filechooser");
  await page.locator('#filesDialog [data-trigger="btnPickFile"]').tap();
  await (await chooser).setFiles(fixture("map.7z"));
  await expect(page.locator("#importDialog")).toBeVisible();
  await page.locator("#btnConfirmImport").tap();
  await expect(page.locator("#consoleBody")).toContainText(
    "Импортирована модель «Map/map.obj»"
  );
  await page.locator('#mobileDock [data-open-dialog="filesDialog"]').tap();
  const download = page.waitForEvent("download");
  await page.locator("#btnExportProject").tap();
  expect((await download).suggestedFilename()).toBe("scene.json");
});

test("Graphics preferences persist and change rendering cost", async ({
  page,
}) => {
  await page.locator('#mobileDock [data-open-dialog="settingsDialog"]').tap();
  await expect(page.locator("#qualitySelect")).toHaveValue("balanced");
  await page.locator("#qualitySelect").selectOption("economy");
  expect(
    await page.evaluate(() => (window as any).engine.renderer.shadowMap.enabled)
  ).toBe(false);
  await page.locator("#qualitySelect").selectOption("high");
  expect(
    await page.evaluate(() => (window as any).engine.renderer.shadowMap.enabled)
  ).toBe(true);
  await page.reload();
  await page.locator('#mobileDock [data-open-dialog="settingsDialog"]').tap();
  await expect(page.locator("#qualitySelect")).toHaveValue("high");
});

test("Autosave runs without a manual save and survives process-like reload", async ({
  page,
}) => {
  await page.locator('#mobileDock [data-panel="left"]').tap();
  await page.locator('[data-add="sphere"]').tap();
  await page.locator('#mobileDock [data-open-dialog="filesDialog"]').tap();
  await expect(page.locator("#backupStatus")).toContainText("Объектов: 3", {
    timeout: 7000,
  });
  await page.reload();
  await expect(page.locator("#recoveryDialog")).toBeVisible();
  await page.locator("#btnRecoverProject").tap();
  expect(
    await page.evaluate(() => (window as any).engine.scene.allObjects().length)
  ).toBe(3);
});

test("Archive unpack can be canceled before the worker finishes", async ({
  page,
}) => {
  await page.route("**/archive/worker-bundle.js", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue().catch(() => {});
  });
  await page.locator("#modelFile").setInputFiles(fixture("map.7z"));
  await expect(page.locator("#importBusy")).toBeVisible();
  await page.locator("#btnCancelImport").tap();
  await expect(page.locator("#importBusy")).toBeHidden();
  await expect(page.locator("#toast")).toContainText("отменён");
  await expect(page.locator("#importDialog")).toBeHidden();
  expect(
    await page.evaluate(() => (window as any).engine.scene.allObjects().length)
  ).toBe(2);
});

test("Background lifecycle stops both simulation and render loop; returning does not resume game", async ({
  page,
}) => {
  await page.locator("#btnMobilePlay").tap();
  expect(await page.evaluate(() => (window as any).engine.isRunning())).toBe(
    true
  );
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(
    await page.evaluate(() => ({
      running: (window as any).engine.isRunning(),
      rendering: (window as any).engine.rendering,
    }))
  ).toEqual({ running: false, rendering: false });
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(
    await page.evaluate(() => ({
      running: (window as any).engine.isRunning(),
      rendering: (window as any).engine.rendering,
    }))
  ).toEqual({ running: false, rendering: true });
  await expect(page.locator("#btnMobilePlay")).toHaveText("▶ Пуск");
});

test("Back handling dismisses sheets and dialogs before offering to exit", async ({
  page,
}) => {
  // Exercise the same callback registered with Capacitor App.backButton (without a native bridge).
  const back = () =>
    page.evaluate(() => (window as any).editor.deviceTools.back());
  await page.locator('#mobileDock [data-panel="left"]').tap();
  await back();
  await expect(page.locator("#left")).toBeHidden();
  await page.locator('#mobileDock [data-open-dialog="filesDialog"]').tap();
  await back();
  await expect(page.locator("#filesDialog")).toBeHidden();
  await back();
  await expect(page.locator("#exitDialog")).toBeVisible();
  await page.locator("#exitDialog [data-close-dialog]").tap();
});

test("Narrow 320px phones retain accessible main actions and keyboard layout", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const id of ["btnSaveScene", "btnMobilePlay"]) {
    const rect = (await page.locator("#" + id).boundingBox())!;
    expect(rect.x + rect.width).toBeLessThanOrEqual(320);
    expect(rect.height).toBeGreaterThanOrEqual(44);
  }
  await page.locator('#mobileDock [data-panel="right"]').tap();
  await page.locator("#pName").focus();
  // Virtual keyboard event contract: hide the dock and use the remaining viewport for the field.
  await page.evaluate(() =>
    document.documentElement.classList.add("keyboard-open")
  );
  await expect(page.locator("#mobileDock")).toBeHidden();
  const panel = (await page.locator("#right").boundingBox())!;
  expect(panel.y).toBeLessThan(60);
  await page.locator("#pName").fill("Карта с телефона");
  await page.locator("#pName").blur();
  await expect(page.locator("#overlay")).toContainText("Карта с телефона");
});

test("Two-finger pinch zooms without losing selection", async ({ page }) => {
  const initial = await page.evaluate(() => ({
    distance: (window as any).engine.camera.position.distanceTo(
      (window as any).engine.controls.target
    ),
    selected: (window as any).engine.scene.getSelectedId(),
  }));
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { id: 1, x: 130, y: 350 },
      { id: 2, x: 240, y: 350 },
    ],
  });
  for (let i = 1; i <= 6; i++)
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { id: 1, x: 130 - i * 8, y: 350 },
        { id: 2, x: 240 + i * 8, y: 350 },
      ],
    });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  const after = await page.evaluate(() => ({
    distance: (window as any).engine.camera.position.distanceTo(
      (window as any).engine.controls.target
    ),
    selected: (window as any).engine.scene.getSelectedId(),
  }));
  expect(after.distance).toBeLessThan(initial.distance);
  expect(after.selected).toBe(initial.selected);
});
