import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Engine } from "../engine/Engine";
import type { GameRuntime } from "../engine/GameRuntime";
import {
  loadModel,
  makePrimitive,
  makeLight,
  attachAnimations,
} from "../engine/Loaders";
import { nextId, type SceneObject } from "../engine/Scene";
import {
  unpackArchive,
  cleanPath,
  isModelPath,
  isArchivePath,
  getInputLimit,
  type AssetFile,
} from "../engine/ImportFiles";
import { DeviceTools } from "./DeviceTools";
import { isMobileLayout } from "../platform/Device";
import { Workspace } from "./Workspace";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
        c
      ]!)
  );
const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  !!target.closest("input,textarea,select,[contenteditable=true]");

export class Editor {
  private workspace = new Workspace();
  private deviceTools: DeviceTools;
  private transform: TransformControls;
  private selectionBox = new THREE.BoxHelper(new THREE.Object3D(), 0xb5ec82);
  private keys = new Set<string>();
  private down: { x: number; y: number; id: number } | null = null;
  private gizmoInteraction = false;
  private assets: AssetFile[] = [];
  private busy = false;
  private importAbort?: AbortController;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private lastRefresh = 0;
  private lastBoxRefresh = 0;
  private refreshPending = false;
  private renderedSelectionId: string | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  constructor(private engine: Engine, private runtime: GameRuntime) {
    this.transform = new TransformControls(
      engine.camera,
      engine.renderer.domElement
    );
    this.transform.setSize(0.85);
    engine.scene.three.add(this.transform);
    this.selectionBox.visible = false;
    this.selectionBox.material.depthTest = false;
    this.selectionBox.renderOrder = 999;
    engine.scene.three.add(this.selectionBox);
    this.transform.addEventListener("dragging-changed", (event) => {
      engine.controls.enabled = !event.value;
    });
    this.transform.addEventListener("mouseDown", () => {
      this.gizmoInteraction = true;
    });
    this.transform.addEventListener("mouseUp", () => {
      setTimeout(() => {
        this.gizmoInteraction = false;
      }, 0);
      this.renderProps();
    });
    this.transform.addEventListener("objectChange", () =>
      this.refreshTransformFields()
    );
    engine.controls.maxDistance = 1e8;
    engine.controls.minDistance = 0.01;
    engine.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
    engine.onFrame = (dt) => this.frame(dt);
    engine.setFpsCallback((fps) => {
      el("fpsCounter").textContent = `${fps} кадр/с`;
    });
    this.bind();
    this.renderList();
    this.renderProps();
    this.syncSelection();
    this.deviceTools = new DeviceTools(
      engine,
      runtime,
      this.workspace,
      this.transform,
      {
        refresh: () => this.refreshTransformFields(),
        focus: (all) => this.focus(all),
        setPlaying: (playing) => this.setPlaying(playing),
        toast: (message, error) => this.toast(message, error),
        error: (error) => this.error(error),
      }
    );
  }

  private bind() {
    document.querySelectorAll<HTMLButtonElement>("[data-add]").forEach(
      (button) =>
        (button.onclick = () => {
          const kind = button.dataset.add as
            | "cube"
            | "sphere"
            | "plane"
            | "light";
          const object = kind === "light" ? makeLight() : makePrimitive(kind);
          const target = this.engine.controls.target;
          object.root.position.x += target.x;
          object.root.position.z += target.z;
          this.engine.addObject(object, object.name);
          this.engine.selectObject(object.id);
          this.toast(`Создан объект «${object.name}»`);
        })
    );
    el("btnTerrain").onclick = () => {
      const terrain = this.runtime.addTerrain();
      this.engine.selectObject(terrain.id);
      this.focus();
    };
    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(
      (tab) =>
        (tab.onclick = () => {
          document
            .querySelectorAll<HTMLButtonElement>("[data-tab]")
            .forEach((t) => {
              const active = t === tab;
              t.classList.toggle("active", active);
              t.setAttribute("aria-selected", String(active));
            });
          el("tabScript").hidden = tab.dataset.tab !== "script";
          el("tabProps").hidden = tab.dataset.tab !== "props";
        })
    );
    window.addEventListener("engine:scenechange", () => {
      // A restored scene or script can add hundreds of objects in one task.
      // Rebuild the panels once per frame rather than once per object.
      if (this.refreshPending) return;
      this.refreshPending = true;
      requestAnimationFrame(() => {
        this.refreshPending = false;
        this.renderList();
        // Do not replace live form inputs when an unrelated object is added.
        // A queued scene refresh can otherwise erase the user's first keystroke.
        if (this.renderedSelectionId !== this.engine.scene.getSelectedId())
          this.syncSelection();
      });
    });
    window.addEventListener("engine:selection", () => this.syncSelection());
    window.addEventListener("engine:log", ((e: CustomEvent) =>
      this.log(e.detail.msg, e.detail.kind)) as EventListener);
    el<HTMLInputElement>("objectSearch").oninput = () => this.renderList();
    el("btnClearConsole").onclick = () => {
      el("consoleBody").replaceChildren();
      el("logCount").textContent = "0";
    };
    el("btnSaveScene").onclick = () => this.save();
    el("btnLoadScene").onclick = () =>
      el<HTMLInputElement>("sceneFile").click();
    el<HTMLInputElement>("sceneFile").onchange = async (event) => {
      const input = event.target as HTMLInputElement,
        file = input.files?.[0];
      input.value = "";
      if (!file) return;
      try {
        this.setPlaying(false);
        this.engine.selectObject(null);
        await this.runtime.loadSceneFile(file);
        this.renderList();
        this.renderProps();
        this.focus(true);
        this.toast("Сцена открыта");
      } catch (error) {
        this.error(error);
      }
    };
    el("btnPickFile").onclick = () => el<HTMLInputElement>("modelFile").click();
    el<HTMLInputElement>("modelFile").onchange = async (event) => {
      const input = event.target as HTMLInputElement;
      const files = [...(input.files || [])];
      input.value = "";
      await this.importFiles(files);
    };
    el("btnLoadModel").onclick = () => this.importUrl();
    el("btnCancelImport").onclick = () => {
      this.importAbort?.abort();
      el("importBusyText").textContent =
        "Отмена… Ожидание остановки загрузчика";
    };
    el("btnConfirmImport").onclick = () => this.confirmImport();
    el<HTMLDialogElement>("importDialog").addEventListener("close", () => {
      this.assets = [];
    });
    document
      .querySelectorAll<HTMLButtonElement>("[data-close-dialog]")
      .forEach(
        (button) => (button.onclick = () => button.closest("dialog")!.close())
      );
    for (const id of ["btnHelp", "btnControls"])
      el(id).onclick = () => el<HTMLDialogElement>("helpDialog").showModal();
    el("btnPlay").onclick = () => this.setPlaying(true);
    el("btnStop").onclick = () => this.setPlaying(false);
    el("btnRunCode").onclick = () => this.runCode();
    el("btnSample").onclick = () => {
      el<HTMLTextAreaElement>("codeEditor").value = SAMPLE_SCRIPT;
    };
    document
      .querySelectorAll<HTMLButtonElement>("[data-tool]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            this.setTool(
              button.dataset.tool as "translate" | "rotate" | "scale"
            ))
      );
    el("btnSpace").onclick = () => {
      const space = this.transform.space === "world" ? "local" : "world";
      this.transform.setSpace(space);
      el("btnSpace").textContent = space === "world" ? "Мир" : "Локал.";
    };
    el("btnSnap").onclick = () => {
      const snap = this.transform.translationSnap === null;
      this.transform.setTranslationSnap(snap ? 1 : null);
      this.transform.setRotationSnap(
        snap ? THREE.MathUtils.degToRad(15) : null
      );
      this.transform.setScaleSnap(snap ? 0.1 : null);
      el("btnSnap").classList.toggle("active", snap);
      el("btnSnap").setAttribute("aria-pressed", String(snap));
    };
    el("btnFocus").onclick = () => this.focus();
    el("btnCameraReset").onclick = () => {
      this.engine.controls.autoRotate = false;
      this.focus(true, new THREE.Vector3(1, 0.7, 1.4));
    };
    document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach(
      (button) =>
        (button.onclick = () => {
          const direction = (
            {
              top: [0, 1, 0.00001],
              front: [0, 0, 1],
              right: [1, 0, 0],
              perspective: [1, 0.7, 1.4],
            } as Record<string, number[]>
          )[button.dataset.view!];
          this.focus(
            !this.engine.scene.getSelected(),
            new THREE.Vector3(...direction)
          );
          document
            .querySelectorAll("[data-view]")
            .forEach((b) => b.classList.toggle("active", b === button));
        })
    );
    el("btnAutoRotate").onclick = () => {
      const controls = this.engine.controls;
      controls.autoRotate = !controls.autoRotate;
      el("btnAutoRotate").classList.toggle("primary", controls.autoRotate);
    };
    el("btnJump").onclick = () => {
      const selected = this.engine.scene.getSelected();
      if (!selected) {
        this.toast("Сначала выберите объект");
        return;
      }
      this.runtime.jump({ id: selected.id }, 9);
    };
    el("btnFullscreen").onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        this.workspace.toggleMaximize();
      }
    };
    this.bindSelection();
    this.bindKeyboard();
    this.bindDrop();
  }

  private bindSelection() {
    const canvas = this.engine.renderer.domElement;
    const pointers = new Set<number>();
    canvas.addEventListener("pointerdown", (event) => {
      el("viewport").focus({ preventScroll: true });
      pointers.add(event.pointerId);
      this.down =
        event.button === 0 &&
        pointers.size === 1 &&
        (!this.transform.enabled || !this.transform.axis)
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : null;
    });
    canvas.addEventListener("pointercancel", (event) => {
      pointers.delete(event.pointerId);
      this.down = null;
    });
    canvas.addEventListener("pointerup", (event) => {
      pointers.delete(event.pointerId);
      const down = this.down;
      this.down = null;
      if (
        !down ||
        down.id !== event.pointerId ||
        this.gizmoInteraction ||
        Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5
      )
        return;
      const rect = canvas.getBoundingClientRect();
      this.pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(this.pointer, this.engine.camera);
      const objects = this.engine.scene
        .allObjects()
        .filter((object) => object.root.visible);
      const hits = this.raycaster.intersectObjects(
        objects.map((object) => object.root),
        true
      );
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node) {
          const found = objects.find((object) => object.root === node);
          if (found) {
            this.engine.selectObject(found.id);
            return;
          }
          node = node.parent;
        }
      }
      this.engine.selectObject(null);
    });
    canvas.addEventListener("dblclick", () => {
      if (this.engine.scene.getSelected()) this.focus();
    });
  }

  private bindKeyboard() {
    window.addEventListener("keydown", (event) => {
      if (document.querySelector("dialog[open]")) return;
      if ((event.ctrlKey || event.metaKey) && event.code === "KeyS") {
        event.preventDefault();
        this.save();
        return;
      }
      if (
        editable(event.target) ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        this.transform.dragging
      )
        return;
      if (
        event.code === "Tab" &&
        (event.target === document.body ||
          (event.target instanceof HTMLElement &&
            !!event.target.closest("#viewport")))
      ) {
        event.preventDefault();
        if (!event.repeat) this.workspace.toggleMaximize();
        return;
      }
      if (event.code === "Slash") {
        event.preventDefault();
        this.workspace.show("left");
        el("objectSearch").focus();
        return;
      }
      if (event.code === "KeyF") {
        event.preventDefault();
        this.focus();
      }
      if (event.code === "Home") {
        event.preventDefault();
        this.focus(true);
      }
      if (event.code === "Escape") this.engine.selectObject(null);
      if (event.code === "Delete" || event.code === "Backspace") {
        event.preventDefault();
        this.removeSelected();
      }
      const mode = (
        { KeyW: "translate", KeyE: "rotate", KeyR: "scale" } as const
      )[event.code as "KeyW" | "KeyE" | "KeyR"];
      if (mode) this.setTool(mode);
      if (
        [
          "ArrowUp",
          "ArrowDown",
          "ArrowLeft",
          "ArrowRight",
          "PageUp",
          "PageDown",
          "ShiftLeft",
          "ShiftRight",
        ].includes(event.code)
      ) {
        event.preventDefault();
        this.keys.add(event.code);
      }
    });
    window.addEventListener("keyup", (event) => this.keys.delete(event.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  private bindDrop() {
    const viewport = el("viewport");
    let depth = 0;
    window.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    });
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      depth = 0;
      viewport.classList.remove("dragover");
    });
    viewport.addEventListener("dragenter", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      depth++;
      viewport.classList.add("dragover");
    });
    viewport.addEventListener("dragleave", () => {
      if (--depth <= 0) {
        depth = 0;
        viewport.classList.remove("dragover");
      }
    });
    viewport.addEventListener("drop", (event) => {
      event.preventDefault();
      depth = 0;
      viewport.classList.remove("dragover");
      this.importFiles([...(event.dataTransfer?.files || [])]);
    });
  }

  private async importFiles(files: File[]) {
    if (!files.length) return;
    if (this.busy) {
      this.toast("Дождитесь текущего импорта");
      return;
    }
    this.beginImport();
    try {
      if (files.reduce((sum, file) => sum + file.size, 0) > getInputLimit())
        throw new Error(
          `Выбрано больше ${
            getInputLimit() / 1024 / 1024
          } МБ. Импортируйте ресурсы частями.`
        );
      this.status("Подготовка импорта…");
      const assets: AssetFile[] = [];
      for (const file of files) {
        this.checkImportAborted();
        if (isArchivePath(file.name))
          assets.push(
            ...(await unpackArchive(
              file,
              (message) => this.status(message),
              this.importAbort?.signal
            ))
          );
        else
          assets.push({
            file,
            path: cleanPath(file.webkitRelativePath || file.name),
          });
      }
      const paths = assets.map((asset) => asset.path.toLowerCase());
      if (new Set(paths).size !== paths.length)
        throw new Error(
          "Выбраны файлы с одинаковыми путями. Импортируйте эти архивы по очереди."
        );
      const models = assets.filter((asset) => isModelPath(asset.path));
      if (!models.length) {
        const formats = [
          ...new Set(
            assets.map((asset) => asset.path.split(".").pop()?.toLowerCase())
          ),
        ]
          .filter(Boolean)
          .slice(0, 12)
          .join(", ");
        throw new Error(
          `Внутри нет поддерживаемой 3D-модели. Найдены: ${
            formats || "нет файлов"
          }. Нужен GLB, glTF, OBJ, FBX, STL, PLY или DAE. Форматы карт отдельных игр нужно предварительно экспортировать в один из этих форматов.`
        );
      }
      if (
        models.length === 1 &&
        !files.some((file) => isArchivePath(file.name))
      )
        await this.loadAsset(models[0], assets);
      else
        this.showImport(
          assets,
          models,
          files.map((file) => file.name).join(", ")
        );
    } catch (error) {
      this.error(error);
    } finally {
      this.busy = false;
      this.status("Готов к работе");
    }
  }

  private showImport(assets: AssetFile[], models: AssetFile[], title: string) {
    this.assets = assets;
    el("importTitle").textContent = title;
    el(
      "importSummary"
    ).textContent = `Файлов: ${assets.length}. Моделей для импорта: ${models.length}. Выберите нужные — текстуры и материалы отдельно отмечать не нужно.`;
    el("importEntries").innerHTML = models
      .map(
        (asset, i) =>
          `<label class="import-entry"><input type="checkbox" value="${assets.indexOf(
            asset
          )}" ${i === 0 ? "checked" : ""} /><span>${escape(
            asset.path
          )}</span><small>${(asset.file.size / 1024 / 1024).toFixed(
            2
          )} МБ</small></label>`
      )
      .join("");
    el<HTMLDialogElement>("importDialog").showModal();
  }

  private async confirmImport() {
    const selected = [
      ...el("importEntries").querySelectorAll<HTMLInputElement>(
        "input:checked"
      ),
    ].map((input) => this.assets[Number(input.value)]);
    if (!selected.length) {
      this.toast("Выберите хотя бы одну модель");
      return;
    }
    const assets = this.assets;
    el<HTMLDialogElement>("importDialog").close();
    this.beginImport();
    try {
      for (const asset of selected) await this.loadAsset(asset, assets);
    } catch (error) {
      this.error(error);
    } finally {
      this.assets = [];
      this.busy = false;
      this.status("Готов к работе");
    }
  }

  private async loadAsset(asset: AssetFile, assets: AssetFile[]) {
    this.status("Импорт: " + asset.path);
    const { object } = await loadModel(asset.file, undefined, {
      files: assets,
      path: asset.path,
      normalize: false,
    });
    if (this.importAbort?.signal.aborted) {
      this.engine.scene.remove(object);
      this.checkImportAborted();
    }
    this.engine.addObject(object, object.name);
    this.engine.selectObject(object.id);
    this.focus();
    this.log(
      `Импортирована модель «${asset.path}». Исходный масштаб сохранён.`,
      "ok"
    );
    this.toast(`«${object.name}» добавлен в сцену`);
  }

  private async importUrl() {
    const url = el<HTMLInputElement>("modelUrl").value.trim();
    if (!url || this.busy) return;
    try {
      if (!["http:", "https:"].includes(new URL(url).protocol))
        throw new Error();
    } catch {
      this.error(
        new Error("Укажите полный адрес, начинающийся с https:// или http://")
      );
      return;
    }
    if (isArchivePath(url)) {
      this.beginImport();
      try {
        this.status("Скачивание архива…");
        const controller = this.importAbort!;
        const timer = setTimeout(() => controller.abort(), 60_000);
        let blob: Blob;
        try {
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok)
            throw new Error(`Сервер ответил ${response.status}`);
          if (Number(response.headers.get("content-length")) > getInputLimit())
            throw new Error(`Архив больше ${getInputLimit() / 1024 / 1024} МБ`);
          // Stream with a size guard, including servers without Content-Length.
          if (!response.body) throw new Error("Сервер не прислал файл");
          const reader = response.body.getReader(),
            chunks: Uint8Array<ArrayBuffer>[] = [];
          let size = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > getInputLimit()) {
              await reader.cancel();
              throw new Error(
                `Архив больше ${getInputLimit() / 1024 / 1024} МБ`
              );
            }
            chunks.push(new Uint8Array(value));
          }
          blob = new Blob(chunks);
        } finally {
          clearTimeout(timer);
        }
        const name = new URL(url).pathname.split("/").pop() || "archive.7z";
        this.busy = false;
        await this.importFiles([new File([blob], name)]);
      } catch (error) {
        this.error(error);
      } finally {
        this.busy = false;
        this.status("Готов к работе");
      }
      return;
    }
    this.beginImport();
    try {
      this.status("Загрузка модели…");
      const { object } = await loadModel(url, undefined, { normalize: false });
      if (this.importAbort?.signal.aborted) {
        this.engine.scene.remove(object);
        this.checkImportAborted();
      }
      this.engine.addObject(object, object.name);
      this.engine.selectObject(object.id);
      this.focus();
      this.toast("Модель загружена");
    } catch (error) {
      this.error(error);
    } finally {
      this.busy = false;
      this.status("Готов к работе");
    }
  }

  private syncSelection() {
    this.renderedSelectionId = this.engine.scene.getSelectedId();
    const selected = this.engine.scene.getSelected();
    if (selected) {
      if (selected.root.visible) this.transform.attach(selected.root);
      else this.transform.detach();
      this.selectionBox.setFromObject(selected.root);
      this.selectionBox.visible =
        selected.root.visible && !(selected.root instanceof THREE.Light);
    } else {
      this.transform.detach();
      this.selectionBox.visible = false;
    }
    el("overlay").textContent = selected
      ? `◇ ${selected.name}`
      : "Ничего не выбрано";
    el("statusSelection").textContent = selected
      ? `Выбран: ${selected.name}`
      : "Визуальное редактирование";
    this.renderList();
    this.renderProps();
  }

  private renderList() {
    const objects = this.engine.scene.allObjects();
    el("objectCount").textContent = String(objects.length);
    const query = el<HTMLInputElement>("objectSearch").value.toLowerCase();
    const list = el("objList");
    list.replaceChildren();
    for (const object of objects.filter((o) =>
      o.name.toLowerCase().includes(query)
    )) {
      const li = document.createElement("li");
      li.tabIndex = 0;
      li.classList.toggle(
        "active",
        object.id === this.engine.scene.getSelectedId()
      );
      li.innerHTML = `<span class="icon">${
        object.root instanceof THREE.Light ? "☼" : object.isModel ? "◈" : "◇"
      }</span><span class="obj-name">${escape(
        object.name
      )}</span><span class="obj-info">${
        object.root.visible ? "" : "скрыт"
      }</span><button class="del" aria-label="Удалить ${escape(
        object.name
      )}" title="Удалить">×</button>`;
      li.onclick = () => this.engine.selectObject(object.id);
      li.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this.engine.selectObject(object.id);
        }
      };
      li.ondblclick = () => this.focus();
      li.querySelector("button")!.onclick = (e) => {
        e.stopPropagation();
        this.engine.removeObject(object);
      };
      list.appendChild(li);
    }
    if (!list.children.length) {
      const li = document.createElement("li");
      li.textContent = query
        ? "Объекты не найдены"
        : "Пока пусто. Создайте первый объект ↑";
      li.style.color = "#738090";
      list.appendChild(li);
    }
  }

  private renderProps() {
    const box = el("propsBox"),
      object = this.engine.scene.getSelected();
    if (!object) {
      box.innerHTML = `<div class="empty-props"><span>⌖</span><h3>Всё начинается с объекта</h3><p>Выберите объект в сцене или в списке слева.<br>Здесь появятся его свойства.</p></div><div class="props-tip"><strong>Не обязательно писать код</strong><br>Создавайте объекты кнопками слева, меняйте их цвет, положение и размер прямо в сцене.</div>`;
      return;
    }
    const root = object.root;
    const transformRow = (
      label: string,
      prefix: string,
      values: number[],
      step: string
    ) =>
      `<div class="transform-row"><label>${label}</label><div class="row">${values
        .map(
          (value, i) =>
            `<label class="axis-field"><span>${
              ["X", "Y", "Z"][i]
            }</span><input id="${prefix}${i}" aria-label="${label} ${
              ["X", "Y", "Z"][i]
            }" type="number" step="${step}" value="${Number(
              value.toFixed(3)
            )}" /></label>`
        )
        .join("")}</div></div>`;
    const material = (root as THREE.Mesh).material;
    const color =
      root instanceof THREE.Light
        ? root.color
        : !Array.isArray(material) &&
          material instanceof THREE.MeshStandardMaterial
        ? material.color
        : null;
    const animations = object.actions ? [...object.actions.keys()] : [];
    box.innerHTML = `<div class="props-section"><div class="object-heading"><span>${
      object.isModel ? "◈" : "◇"
    }</span><div><strong>${escape(object.name)}</strong><small>${
      object.isModel
        ? "Импортированная модель"
        : root instanceof THREE.Light
        ? "Точечный источник света"
        : "Объект сцены"
    }</small></div></div></div>
      <div class="props-section mobile-only"><div id="touchNudge" class="mobile-only"></div></div>
      <div class="props-section"><div class="field"><label for="pName">Название</label><input id="pName" value="${escape(
        object.name
      )}" /></div><label class="row hint"><input type="checkbox" id="pVisible" ${
      root.visible ? "checked" : ""
    } />Показывать в сцене</label></div>
      <div class="props-section"><h3>Трансформация</h3>${transformRow(
        "Положение",
        "p",
        root.position.toArray(),
        "0.1"
      )}${transformRow(
      "Поворот · градусы",
      "r",
      [root.rotation.x, root.rotation.y, root.rotation.z].map(
        THREE.MathUtils.radToDeg
      ),
      "1"
    )}${transformRow(
      "Масштаб",
      "s",
      root.scale.toArray(),
      "0.1"
    )}<button class="btn wide" id="pReset">↺ Сбросить трансформацию</button></div>
      ${
        color
          ? `<div class="props-section"><h3>${
              root instanceof THREE.Light ? "Свет" : "Материал"
            }</h3><div class="field"><label for="pColor">Цвет</label><input type="color" id="pColor" value="#${color.getHexString()}" /></div>${
              root instanceof THREE.Light
                ? `<div class="field"><label for="pIntensity">Интенсивность</label><input id="pIntensity" type="number" min="0" step="1" value="${root.intensity}" /></div>`
                : ""
            }</div>`
          : ""
      }
      ${
        animations.length
          ? `<div class="props-section"><h3>Анимация</h3><div class="field"><select id="pAnimation" aria-label="Анимация">${animations
              .map((name) => `<option>${escape(name)}</option>`)
              .join(
                ""
              )}</select></div><div class="row"><button class="btn" id="pPlayAnimation">▶ Играть</button><button class="btn" id="pStopAnimation">■ Остановить</button></div></div>`
          : ""
      }
      <div class="props-section"><div class="row"><button class="btn" id="pDuplicate">Дублировать</button><button class="btn danger" id="pDelete">Удалить</button></div></div><div class="props-tip"><strong>Тяните за цветные оси в сцене</strong><br>W — перенос · E — поворот · R — масштаб<br>F — направить камеру на объект</div>`;
    el<HTMLInputElement>("pName").onchange = (e) => {
      object.name = (e.target as HTMLInputElement).value || "Объект";
      this.syncSelection();
    };
    el<HTMLInputElement>("pVisible").onchange = (e) => {
      root.visible = (e.target as HTMLInputElement).checked;
      this.syncSelection();
    };
    for (const prefix of ["p", "r", "s"])
      for (let i = 0; i < 3; i++) {
        el<HTMLInputElement>(prefix + i).onchange = (e) => {
          const input = e.target as HTMLInputElement;
          let value = Number(input.value);
          if (!input.value || !Number.isFinite(value)) {
            this.refreshTransformFields();
            return;
          }
          if (prefix === "s" && Math.abs(value) < 0.001) value = 0.001;
          const axis = (["x", "y", "z"] as const)[i];
          if (prefix === "r")
            root.rotation[axis] = THREE.MathUtils.degToRad(value);
          else (prefix === "p" ? root.position : root.scale)[axis] = value;
          root.updateMatrixWorld(true);
          this.refreshTransformFields();
        };
      }
    el("pReset").onclick = () => {
      root.position.set(0, 0, 0);
      root.rotation.set(0, 0, 0);
      root.scale.set(1, 1, 1);
      this.refreshTransformFields();
    };
    if (color)
      el<HTMLInputElement>("pColor").oninput = (e) =>
        color.set((e.target as HTMLInputElement).value);
    if (root instanceof THREE.Light)
      el<HTMLInputElement>("pIntensity").onchange = (e) => {
        const value = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(value)) root.intensity = Math.max(0, value);
      };
    if (animations.length) {
      el("pPlayAnimation").onclick = () => {
        object.mixer?.stopAllAction();
        object.actions
          ?.get(el<HTMLSelectElement>("pAnimation").value)
          ?.reset()
          .play();
        this.setPlaying(true);
      };
      el("pStopAnimation").onclick = () => object.mixer?.stopAllAction();
    }
    el("pDelete").onclick = () => this.removeSelected();
    el("pDuplicate").onclick = () => {
      const copyRoot = clone(root);
      copyRoot.traverse((node) => {
        const mesh = node as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry = mesh.geometry.clone();
          mesh.material = Array.isArray(mesh.material)
            ? mesh.material.map((m) => m.clone())
            : mesh.material.clone();
        }
      });
      copyRoot.position.x += 1;
      const copy: SceneObject = {
        id: nextId(),
        name: object.name + " — копия",
        root: copyRoot,
        isModel: object.isModel,
      };
      attachAnimations(copy, root.animations);
      this.engine.addObject(copy, copy.name);
      this.engine.selectObject(copy.id);
    };
    window.dispatchEvent(new Event("editor:props"));
  }

  private refreshTransformFields() {
    const root = this.engine.scene.getSelected()?.root;
    if (!root) return;
    const values = {
      p: root.position.toArray(),
      r: [root.rotation.x, root.rotation.y, root.rotation.z].map(
        THREE.MathUtils.radToDeg
      ),
      s: root.scale.toArray(),
    };
    for (const [prefix, vector] of Object.entries(values))
      vector.forEach((value, i) => {
        const input = document.getElementById(
          prefix + i
        ) as HTMLInputElement | null;
        if (input && document.activeElement !== input)
          input.value = String(Number(value.toFixed(3)));
      });
  }

  private setTool(mode: "translate" | "rotate" | "scale") {
    this.transform.setMode(mode);
    window.dispatchEvent(new Event("editor:tool"));
    document
      .querySelectorAll<HTMLButtonElement>("[data-tool]")
      .forEach((button) =>
        button.classList.toggle("active", button.dataset.tool === mode)
      );
  }

  private removeSelected() {
    const object = this.engine.scene.getSelected();
    if (object) {
      this.engine.removeObject(object);
      this.toast(`Удалён объект «${object.name}»`);
    }
  }

  private focus(all = false, direction?: THREE.Vector3) {
    const selected = this.engine.scene.getSelected();
    const objects =
      all || !selected
        ? this.engine.scene.allObjects().filter((o) => o.root.visible)
        : [selected];
    const box = new THREE.Box3();
    for (const object of objects) {
      object.root.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(object.root);
      if (bounds.isEmpty())
        bounds.setFromCenterAndSize(
          object.root.position,
          new THREE.Vector3(2, 2, 2)
        );
      box.union(bounds);
    }
    if (box.isEmpty())
      box.setFromCenterAndSize(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(8, 6, 8)
      );
    const center = box.getCenter(new THREE.Vector3()),
      size = box.getSize(new THREE.Vector3());
    const camera = this.engine.camera,
      controls = this.engine.controls;
    // Bounding sphere fit accounts for narrow portrait viewports, not just vertical FOV.
    const halfFov = Math.min(
      THREE.MathUtils.degToRad(camera.fov / 2),
      Math.atan(
        Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect
      )
    );
    const distance = Math.max(
      0.1,
      (size.length() / 2 / Math.sin(halfFov)) * 1.18
    );
    const dir = direction || camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 0.001) dir.set(1, 0.7, 1.4);
    controls.enabled = true;
    controls.autoRotate = false;
    // Flush orbit damping before applying a new camera pose.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.target.copy(center);
    camera.position.copy(center).add(dir.normalize().multiplyScalar(distance));
    camera.near = Math.max(0.001, distance / 10000);
    camera.far = Math.max(2000, distance * 100);
    camera.updateProjectionMatrix();
    controls.update();
    controls.enableDamping = damping;
  }

  private frame(dt: number) {
    this.deviceTools?.frame(dt);
    if (
      !document.querySelector("dialog[open]") &&
      !editable(document.activeElement) &&
      this.keys.size &&
      !this.transform.dragging
    ) {
      const camera = this.engine.camera,
        controls = this.engine.controls;
      const speed =
        Math.max(0.5, camera.position.distanceTo(controls.target)) *
        dt *
        0.65 *
        (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 3 : 1);
      const forward = camera.getWorldDirection(new THREE.Vector3());
      const right = new THREE.Vector3()
        .crossVectors(forward, camera.up)
        .normalize();
      const offset = new THREE.Vector3();
      if (this.keys.has("ArrowUp")) offset.add(forward);
      if (this.keys.has("ArrowDown")) offset.sub(forward);
      if (this.keys.has("ArrowRight")) offset.add(right);
      if (this.keys.has("ArrowLeft")) offset.sub(right);
      if (this.keys.has("PageUp")) offset.y += 1;
      if (this.keys.has("PageDown")) offset.y -= 1;
      offset.multiplyScalar(speed);
      camera.position.add(offset);
      controls.target.add(offset);
    }
    const selected = this.engine.scene.getSelected();
    if (
      selected &&
      this.selectionBox.visible &&
      (!isMobileLayout() ||
        this.transform.dragging ||
        performance.now() - this.lastBoxRefresh > 150)
    ) {
      this.selectionBox.setFromObject(selected.root);
      this.lastBoxRefresh = performance.now();
    }
    if (performance.now() - this.lastRefresh > 150 && this.engine.isRunning()) {
      this.refreshTransformFields();
      this.lastRefresh = performance.now();
    }
  }

  private setPlaying(playing: boolean) {
    if (playing) this.engine.start();
    else this.engine.stop();
    el<HTMLButtonElement>("btnPlay").disabled = playing;
    el<HTMLButtonElement>("btnStop").disabled = !playing;
    el("modeLabel").textContent = playing ? "СИМУЛЯЦИЯ" : "РЕДАКТИРОВАНИЕ";
    window.dispatchEvent(new Event("editor:playing"));
    this.log(
      playing
        ? "Симуляция запущена."
        : "Симуляция остановлена. Камера и редактирование по-прежнему доступны.",
      "ok"
    );
  }

  private runCode() {
    this.engine.clearScripts();
    try {
      const fn = new Function(
        "engine",
        `"use strict";\n${el<HTMLTextAreaElement>("codeEditor").value}`
      );
      const result = fn(this.runtime);
      if (result instanceof Promise) result.catch((error) => this.error(error));
      this.setPlaying(true);
      this.renderList();
      this.focus(true);
      this.log("Сценарий выполнен.", "ok");
    } catch (error) {
      this.error(error);
    }
  }

  private save() {
    if (isMobileLayout()) {
      void this.deviceTools.saveFromUI();
      return;
    }
    try {
      this.runtime.saveScene();
      this.toast("Сцена сохранена в JSON");
    } catch (error) {
      this.error(error);
    }
  }
  private beginImport() {
    this.busy = true;
    this.importAbort = new AbortController();
    el("importBusy").hidden = false;
  }
  private checkImportAborted() {
    if (this.importAbort?.signal.aborted)
      throw new DOMException("Импорт отменён", "AbortError");
  }
  private status(message: string) {
    el("statusText").textContent = message;
    el("importBusyText").textContent = message;
    el("importBusy").hidden = !this.busy;
  }
  private error(error: unknown) {
    if ((error as Error)?.name === "AbortError") {
      this.toast("Импорт отменён или истекло время ожидания");
      return;
    }
    const original = (error as Error)?.message || String(error);
    let message = original;
    if (/DRACO/i.test(original))
      message =
        "Модель сжата Draco. Пока нужен экспорт glTF / GLB без сжатия Draco.";
    else if (/meshopt/i.test(original))
      message =
        "Модель сжата Meshopt. Экспортируйте glTF / GLB без этого сжатия.";
    else if (/KTX2|BasisU/i.test(original))
      message =
        "Текстуры KTX2 / Basis пока не поддерживаются. Экспортируйте модель с текстурами PNG или JPEG.";
    else if (/Failed to fetch|NetworkError|Load failed/i.test(original))
      message =
        "Не удалось загрузить ресурс. Проверьте адрес и доступность сервера (CORS) или импортируйте локальный архив с ресурсами.";
    else if (/Unexpected token|JSON.*position|JSON.*end/i.test(original))
      message =
        "Некорректный JSON. Выберите файл сцены, сохранённый этим редактором.";
    else if (/tainted|cross-origin|insecure/i.test(original))
      message =
        "Браузер ограничил доступ к текстурам с другого сайта. Импортируйте модель и текстуры локальными файлами.";
    this.log(message, "error");
    if (message !== original)
      this.log("Технические подробности: " + original, "info");
    this.toast(message, true);
  }
  private toast(message: string, error = false) {
    const toast = el("toast");
    toast.textContent = message;
    toast.classList.toggle("error", error);
    toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(
      () => {
        toast.hidden = true;
      },
      error ? 12000 : 3200
    );
  }
  log(message: string, kind: "info" | "warn" | "error" | "ok" = "info") {
    const body = el("consoleBody"),
      line = document.createElement("div");
    line.className = "line console-line-" + kind;
    const time = document.createElement("time");
    time.textContent = new Date().toLocaleTimeString("ru-RU");
    const text = document.createElement("span");
    text.textContent = message;
    line.append(time, text);
    body.appendChild(line);
    if (body.children.length > 500) body.firstElementChild?.remove();
    body.scrollTop = body.scrollHeight;
    el("logCount").textContent = String(body.children.length);
  }
}

export const SAMPLE_SCRIPT = `// Код необязателен: сцену можно собрать визуально.
// Пример: персонаж с физикой и вращающийся объект.
engine.addTerrain({ size: 30, height: 4, seed: 7 });
const player = engine.addCube([0, 5, 0]);
engine.makeDynamic(player, 0.5);
engine.onUpdate(() => {
  if (engine.isOnGround(player)) engine.jump(player, 8);
});
const cube = engine.addCube([4, 3, 0]);
engine.onUpdate((dt) => engine.rotate(cube, 0, dt * 0.6, 0));
engine.log("Сцена создана!", "ok");
`;
