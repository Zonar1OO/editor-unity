import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const state = (page: Page) =>
  page.evaluate(() => {
    const engine = (window as any).engine;
    const selected = engine.scene.getSelected();
    return {
      running: engine.isRunning(),
      count: engine.scene.allObjects().length,
      camera: engine.camera.position.toArray(),
      selected: selected && {
        name: selected.name,
        position: selected.root.position.toArray(),
        rotation: selected.root.rotation.toArray().slice(0, 3),
        scale: selected.root.scale.toArray(),
        isModel: selected.isModel,
      },
    };
  });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#consoleBody")).toContainText("Мастерская готова");
});

test("Russian visual editor and transform tools work without scripts", async ({
  page,
}) => {
  await expect(page.locator("#tabProps")).toBeVisible();
  await expect(page.locator("#tabScript")).toBeHidden();
  await page.locator('[data-add="cube"]').click();
  await expect(page.locator("#objectCount")).toHaveText("3");
  await page.locator("#p0").fill("4.5");
  await page.locator("#p0").press("Enter");
  await page.locator("#r1").fill("90");
  await page.locator("#r1").press("Enter");
  await page.locator("#s2").fill("2");
  await page.locator("#s2").press("Enter");
  const current = await state(page);
  expect(current.selected.position[0]).toBe(4.5);
  expect(current.selected.rotation[1]).toBeCloseTo(Math.PI / 2);
  expect(current.selected.scale).toEqual([1, 1, 2]);
  await page.locator("#viewport").focus();
  await page.keyboard.press("e");
  await expect(page.locator('[data-tool="rotate"]')).toHaveClass(/active/);
  await page.keyboard.press("r");
  await expect(page.locator('[data-tool="scale"]')).toHaveClass(/active/);
  expect(current.running).toBe(false);
});

test("Stop pauses simulation but orbit and keyboard camera still work", async ({
  page,
}) => {
  await page.locator("#btnPlay").click();
  expect((await state(page)).running).toBe(true);
  await page.locator("#btnStop").click();
  expect((await state(page)).running).toBe(false);
  const before = (await state(page)).camera;
  const canvas = (await page.locator("#scene").boundingBox())!;
  await page.mouse.move(
    canvas.x + canvas.width * 0.4,
    canvas.y + canvas.height * 0.4
  );
  await page.mouse.down();
  await page.mouse.move(
    canvas.x + canvas.width * 0.6,
    canvas.y + canvas.height * 0.5,
    { steps: 10 }
  );
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).camera).not.toEqual(before);
  const moved = (await state(page)).camera;
  await page.locator("#viewport").focus();
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(200);
  await page.keyboard.up("ArrowUp");
  expect((await state(page)).camera).not.toEqual(moved);
  await page.locator('.camera-widget [data-view="top"]').click();
  await expect(page.locator('.camera-widget [data-view="top"]')).toHaveClass(
    /active/
  );
});

test("Panel visibility, resizing, maximize and persisted layout", async ({
  page,
}) => {
  const width = (await page.locator("#left").boundingBox())!.width;
  const handle = (await page.locator(".resize-left").boundingBox())!;
  await page.mouse.move(handle.x + 3, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(handle.x + 55, handle.y + 20);
  await page.mouse.up();
  expect((await page.locator("#left").boundingBox())!.width).toBeGreaterThan(
    width + 30
  );
  await page.locator('#workspacebar [data-panel="left"]').click();
  await expect(page.locator("#left")).toBeHidden();
  await page.reload();
  await expect(page.locator("#left")).toBeHidden();
  await page.locator("#btnMaximize").click();
  await expect(page.locator("#right")).toBeHidden();
  await expect(page.locator("#console")).toBeHidden();
  await page.locator("#btnMaximize").click();
  await expect(page.locator("#right")).toBeVisible();
  await page.locator("#btnResetLayout").click();
  await expect(page.locator("#left")).toBeVisible();
  const size = await page
    .locator("#scene")
    .evaluate((canvas: HTMLCanvasElement) => ({
      css: canvas.clientWidth,
      pixels: canvas.width,
    }));
  expect(size.css).toBeGreaterThan(600);
  expect(size.pixels).toBe(size.css);
});

for (const archive of ["map.7z", "map.zip"]) {
  test(`Real ${archive} extracts model, MTL and nested texture`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.locator("#modelFile").setInputFiles(fixture(archive));
    await expect(page.locator("#importDialog")).toBeVisible();
    await expect(page.locator("#importEntries")).toContainText("Map/map.obj");
    await page.locator("#btnConfirmImport").click();
    await expect(page.locator("#consoleBody")).toContainText(
      "Импортирована модель «Map/map.obj»",
      { timeout: 20000 }
    );
    expect((await state(page)).selected.isModel).toBe(true);
    const loaded = await page.evaluate(() => {
      const root = (window as any).engine.scene.getSelected().root;
      const mesh = root.children.find((node: any) => node.isMesh);
      return {
        scale: root.scale.toArray(),
        hasTexture: !!mesh.material.map,
        loadedTexture: !!mesh.material.map?.image?.width,
        maxX:
          mesh.geometry.boundingBox?.max.x ??
          Math.max(...mesh.geometry.attributes.position.array),
      };
    });
    expect(loaded.scale).toEqual([1, 1, 1]);
    expect(loaded.maxX).toBe(10);
    expect(loaded.hasTexture).toBe(true);
    expect(loaded.loadedTexture).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("Archive with unsupported map reports format, not a fake successful import", async ({
  page,
}) => {
  await page.locator("#modelFile").setInputFiles(fixture("unsupported.7z"));
  await expect(page.locator("#toast")).toContainText("bsp");
  expect((await state(page)).count).toBe(2);
});

test("Archive paths cannot escape the virtual filesystem", async ({ page }) => {
  await page.locator("#modelFile").setInputFiles(fixture("unsafe.zip"));
  await expect(page.locator("#toast")).toContainText("Небезопасный путь");
  expect((await state(page)).count).toBe(2);
  expect(await page.evaluate(() => (({} as any).polluted))).toBeUndefined();
});

test("glTF with external buffer imports as one local asset bundle", async ({
  page,
}) => {
  await page
    .locator("#modelFile")
    .setInputFiles([fixture("triangle.gltf"), fixture("geometry.bin")]);
  await expect(page.locator("#consoleBody")).toContainText(
    "Импортирована модель «triangle.gltf»"
  );
  expect((await state(page)).selected.isModel).toBe(true);
});

test("Missing glTF sidecar explains what to import", async ({ page }) => {
  await page.locator("#modelFile").setInputFiles(fixture("triangle.gltf"));
  await expect(page.locator("#toast")).toContainText("geometry.bin");
  expect((await state(page)).count).toBe(2);
});

test("Scene roundtrip preserves local model, material, nonuniform scale and degree rotation", async ({
  page,
}) => {
  await page.locator("#modelFile").setInputFiles(fixture("triangle.stl"));
  await expect(page.locator("#consoleBody")).toContainText(
    "Импортирована модель «triangle.stl»"
  );
  await page.locator("#r1").fill("45");
  await page.locator("#r1").press("Enter");
  await page.locator("#s2").fill("3");
  await page.locator("#s2").press("Enter");
  await page.locator("#pName").fill('Карта <не HTML> "тест"');
  await page.locator("#pName").press("Enter");
  const downloadEvent = page.waitForEvent("download");
  await page.locator("#btnSaveScene").click();
  const download = await downloadEvent;
  const json = await readFile((await download.path())!, "utf8");
  const data = JSON.parse(json),
    saved = data.objects.find((o: any) => o.type === "model");
  expect(saved.model.geometries).toHaveLength(1);
  expect(saved.scale).toEqual([1, 1, 3]);
  await page.locator("#sceneFile").setInputFiles({
    name: "scene.json",
    mimeType: "application/json",
    buffer: Buffer.from(json),
  });
  await expect(page.locator("#consoleBody")).toContainText(
    "Сцена открыта. Объектов: 3"
  );
  await page
    .locator("#objList li")
    .filter({ hasText: 'Карта <не HTML> "тест"' })
    .click();
  expect((await state(page)).selected.isModel).toBe(true);
  expect((await state(page)).selected.scale).toEqual([1, 1, 3]);
  await expect(page.locator("#r1")).toHaveValue("45");
});

test("Invalid scene does not destroy current scene", async ({ page }) => {
  await page.locator("#sceneFile").setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1,"objects":[{}]}'),
  });
  await expect(page.locator("#toast")).toContainText("некорректные объекты");
  expect((await state(page)).count).toBe(2);
});

test("Mobile starts with unobstructed canvas and panels can be opened", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#left")).toBeHidden();
  await expect(page.locator("#right")).toBeHidden();
  expect((await page.locator("#scene").boundingBox())!.width).toBe(390);
  await page.locator('#mobileDock [data-panel="left"]').click();
  await expect(page.locator("#left")).toBeVisible();
  await page.locator('#mobileDock [data-panel="right"]').click();
  await expect(page.locator("#right")).toBeVisible();
  await expect(page.locator("#left")).toBeHidden();
  await page.locator("#btnMobileScene").click();
  await page.locator('#mobileDock [data-open-dialog="settingsDialog"]').click();
  await page.locator('#settingsDialog [data-trigger="btnHelp"]').click();
  await expect(page.locator("#helpDialog")).toBeVisible();
});

test("Dragging a visible gizmo moves the selected object without orbiting or deselecting", async ({
  page,
}) => {
  const points = await page.evaluate(() => {
    const engine = (window as any).engine,
      root = engine.scene.getSelected().root;
    const canvas = engine.renderer.domElement.getBoundingClientRect();
    return [0.5, 0.8, 1, 1.3, 1.5, 1.8, 2].map((offset) => {
      const point = root.position.clone();
      point.x += offset;
      point.project(engine.camera);
      return {
        x: canvas.x + ((point.x + 1) / 2) * canvas.width,
        y: canvas.y + ((-point.y + 1) / 2) * canvas.height,
      };
    });
  });
  let found: { x: number; y: number } | undefined;
  for (const point of points) {
    await page.mouse.move(point.x, point.y);
    if (
      await page.evaluate(() => (window as any).editor.transform.axis === "X")
    ) {
      found = point;
      break;
    }
  }
  expect(found).toBeTruthy();
  const before = await state(page);
  await page.mouse.down();
  await page.mouse.move(found!.x + 65, found!.y + 20, { steps: 10 });
  await page.mouse.up();
  const after = await state(page);
  expect(after.selected.name).toBe(before.selected.name);
  expect(after.selected.position[0]).not.toBe(before.selected.position[0]);
  expect(after.camera).toEqual(before.camera);
  await expect(page.locator("#p0")).not.toHaveValue("0");
});

test("Imported OBJ textures are embedded in saved scenes and restored", async ({
  page,
}) => {
  await page.locator("#modelFile").setInputFiles(fixture("map.7z"));
  await expect(page.locator("#importDialog")).toBeVisible();
  await page.locator("#btnConfirmImport").click();
  await expect(page.locator("#consoleBody")).toContainText(
    "Импортирована модель «Map/map.obj»"
  );
  const event = page.waitForEvent("download");
  await page.locator("#btnSaveScene").click();
  const download = await event,
    data = await readFile((await download.path())!, "utf8");
  const saved = JSON.parse(data).objects.find((o: any) => o.type === "model");
  expect(saved.model.images[0].url).toMatch(/^data:image\//);
  expect(saved.model.images[0].url).not.toMatch(/^blob:/);
  await page.locator("#sceneFile").setInputFiles({
    name: "restored.json",
    mimeType: "application/json",
    buffer: Buffer.from(data),
  });
  await expect(page.locator("#consoleBody")).toContainText(
    "Сцена открыта. Объектов: 3"
  );
  const textureWidth = await page.evaluate(() => {
    const model = (window as any).engine.scene
      .allObjects()
      .find((o: any) => o.isModel);
    return model.root.children.find((o: any) => o.isMesh).material.map.image
      .width;
  });
  expect(textureWidth).toBe(1);
});

test("Tween animations pause on Stop and continue on Play", async ({
  page,
}) => {
  await page.evaluate(() => {
    const runtime = (window as any).game,
      engine = (window as any).engine;
    runtime.animate(
      { id: engine.scene.getSelectedId() },
      { position: [20, 1, 0] },
      3000
    );
  });
  await page.locator("#btnPlay").click();
  await page.waitForTimeout(180);
  await page.locator("#btnStop").click();
  const stopped = (await state(page)).selected.position;
  await page.waitForTimeout(250);
  expect((await state(page)).selected.position).toEqual(stopped);
  await page.locator("#btnPlay").click();
  await page.waitForTimeout(150);
  expect((await state(page)).selected.position[0]).toBeGreaterThan(stopped[0]);
});
