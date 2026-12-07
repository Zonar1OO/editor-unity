import * as THREE from "three";
import type { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { Engine, QualityProfile } from "../engine/Engine";
import type { GameRuntime } from "../engine/GameRuntime";
import type { Workspace } from "./Workspace";
import { isMobileLayout, nativeAndroid } from "../platform/Device";
import {
  exportProject,
  setupAndroid,
  hideAndroidKeyboard,
  exitAndroid,
} from "../platform/Android";
import { serialize } from "../engine/SceneSerializer";
import {
  readBackup,
  writeBackup,
  deleteBackup,
  type ProjectBackup,
} from "./ProjectStore";

const el = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
type TouchMode = "orbit" | "pan" | "object";
interface Hooks {
  refresh: () => void;
  focus: (all?: boolean) => void;
  setPlaying: (playing: boolean) => void;
  toast: (message: string, error?: boolean) => void;
  error: (error: unknown) => void;
}
interface Preferences {
  quality: QualityProfile;
  sensitivity: number;
  autoSave: boolean;
}
const PREFS = "editor-unity.device.v1";

/** Touch interactions and platform features, deliberately independent of desktop keyboard controls. */
export class DeviceTools {
  private touchMode: TouchMode = isMobileLayout() ? "orbit" : "object";
  private cameraMotion: string | null = null;
  private nudgeAxis = 0;
  private prefs: Preferences;
  private backupTimer?: ReturnType<typeof setTimeout>;
  private writeQueue: Promise<void> = Promise.resolve();
  private revision = 0;
  private dirty = false;
  private checkingBackup = true;
  private recoveryPending = false;
  private restoring = false;
  private storedBackup?: ProjectBackup;
  private warnedStorage = false;

  constructor(
    private engine: Engine,
    private runtime: GameRuntime,
    private workspace: Workspace,
    private transform: TransformControls,
    private hooks: Hooks
  ) {
    this.prefs = this.readPreferences();
    this.applyPreferences();
    this.bindUI();
    this.syncInteraction();
    this.renderNudge();
    void this.checkRecovery();
    void setupAndroid(
      () => this.back(),
      () => this.pause(),
      () => this.resume()
    );
    document.addEventListener("visibilitychange", () =>
      document.hidden ? this.pause() : this.resume()
    );
    window.addEventListener("pagehide", () => {
      void this.flushBackup();
    });
    window.addEventListener("blur", () => {
      this.cameraMotion = null;
    });
  }

  private bindUI() {
    document
      .querySelectorAll<HTMLButtonElement>("[data-open-dialog]")
      .forEach((button) =>
        button.addEventListener("click", () => {
          button.closest("dialog")?.close();
          this.openDialog(button.dataset.openDialog!);
        })
      );
    document
      .querySelectorAll<HTMLButtonElement>("[data-trigger]")
      .forEach((button) =>
        button.addEventListener("click", () => {
          button.closest("dialog")?.close();
          el(button.dataset.trigger!).click();
        })
      );
    document
      .querySelectorAll<HTMLButtonElement>("[data-touch-mode]")
      .forEach((button) =>
        button.addEventListener("click", () =>
          this.setTouchMode(button.dataset.touchMode as TouchMode)
        )
      );
    el("btnSettings").onclick = () => this.openDialog("settingsDialog");
    el("btnMobilePlay").onclick = () => {
      if (!this.engine.isRunning()) void this.flushBackup();
      this.hooks.setPlaying(!this.engine.isRunning());
    };
    el("btnExportProject").onclick = async () => {
      try {
        const result = await exportProject(serialize(this.engine));
        this.hooks.toast(
          result === "shared"
            ? "Открыто системное меню. Выберите, куда сохранить или отправить JSON."
            : "Файл сцены скачан"
        );
      } catch (error) {
        if (/cancelled|canceled/i.test((error as Error)?.message || ""))
          this.hooks.toast("Экспорт отменён");
        else this.hooks.error(error);
      }
    };
    el("btnLocalSave").onclick = () => this.saveFromUI();
    el("btnRestoreBackup").onclick = () => {
      if (!this.storedBackup) {
        this.hooks.toast("Пока нет сохранённой копии");
        return;
      }
      this.showRecovery();
    };
    el("btnRecoverProject").onclick = () => {
      void this.restoreBackup();
    };
    el("btnNewProject").onclick = async () => {
      try {
        await deleteBackup();
        this.storedBackup = undefined;
        this.recoveryPending = false;
        el<HTMLDialogElement>("recoveryDialog").close();
        this.markDirty();
        el("backupStatus").textContent =
          "Новая сцена. Изменения будут сохранены автоматически.";
      } catch (error) {
        this.storageError(error);
      }
    };
    el("btnConfirmExit").onclick = async () => {
      try {
        if (this.recoveryPending) {
          el<HTMLDialogElement>("exitDialog").close();
          this.showRecovery();
          return;
        }
        await this.saveLocal();
        await exitAndroid();
      } catch (error) {
        this.hooks.error(error);
      }
    };
    el("btnImportLink").onclick = () => {
      el<HTMLDialogElement>("filesDialog").close();
      this.workspace.show("left");
      el<HTMLDetailsElement>("sectionImport").open = true;
      this.workspace.expand("left");
      requestAnimationFrame(() => {
        el("modelUrl").focus();
        el("modelUrl").scrollIntoView({ block: "center" });
      });
    };
    el<HTMLSelectElement>("qualitySelect").onchange = (e) => {
      this.prefs.quality = (e.target as HTMLSelectElement)
        .value as QualityProfile;
      this.applyPreferences();
    };
    el<HTMLInputElement>("sensitivityInput").oninput = (e) => {
      this.prefs.sensitivity = +(e.target as HTMLInputElement).value;
      this.applyPreferences();
    };
    el<HTMLInputElement>("autoSaveInput").onchange = (e) => {
      this.prefs.autoSave = (e.target as HTMLInputElement).checked;
      this.applyPreferences();
      if (this.prefs.autoSave) this.scheduleBackup();
    };
    el("platformInfo").textContent = nativeAndroid
      ? "Android-приложение · файлы открываются системным проводником, экспорт — через меню Android."
      : "Веб-версия · резервная копия хранится в этом браузере. Для APK используйте Android-сборку проекта.";
    el("exportHint").textContent = nativeAndroid
      ? "Сохранить / поделиться через Android"
      : "Скачать файл сцены";
    for (const id of ["modelFile", "sceneFile"])
      if (isMobileLayout()) el<HTMLInputElement>(id).accept = "*/*";
    document
      .querySelectorAll<HTMLButtonElement>("[data-camera-hold]")
      .forEach((button) => {
        button.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          button.setPointerCapture(event.pointerId);
          this.cameraMotion = button.dataset.cameraHold!;
          this.moveCamera(this.cameraMotion, 0.05);
        });
        const end = () => {
          if (this.cameraMotion) this.markDirty();
          this.cameraMotion = null;
        };
        button.addEventListener("pointerup", end);
        button.addEventListener("pointercancel", end);
        button.addEventListener("lostpointercapture", end);
        button.addEventListener("click", (event) => {
          if (event.detail === 0)
            this.moveCamera(button.dataset.cameraHold!, 0.12);
        });
      });
    document.addEventListener(
      "close",
      () => {
        this.cameraMotion = null;
      },
      true
    );
    document.addEventListener("change", (event) => {
      if ((event.target as HTMLElement).closest("#propsBox,#codeEditor"))
        this.markDirty();
    });
    document.addEventListener("input", (event) => {
      if ((event.target as HTMLElement).closest("#pColor,#codeEditor"))
        this.markDirty();
    });
    window.addEventListener("engine:scenechange", () => this.markDirty());
    window.addEventListener("engine:selection", () => this.syncInteraction());
    window.addEventListener("editor:props", () => {
      this.syncInteraction();
      this.renderNudge();
    });
    window.addEventListener("editor:tool", () => {
      if (isMobileLayout()) this.setTouchMode("object");
      this.renderNudge();
    });
    window.addEventListener("editor:playing", () => {
      const running = this.engine.isRunning();
      el("btnMobilePlay").textContent = running ? "■ Стоп" : "▶ Пуск";
      el("btnMobilePlay").setAttribute(
        "aria-label",
        running ? "Остановить симуляцию" : "Запустить симуляцию"
      );
      el("btnMobilePlay").classList.toggle("running", running);
      if (!running) this.markDirty();
    });
    window.addEventListener("device:layout", () => {
      this.touchMode = isMobileLayout() ? "orbit" : "object";
      this.transform.setSize(isMobileLayout() ? 1.15 : 0.85);
      this.syncInteraction();
      for (const id of ["modelFile", "sceneFile"])
        if (isMobileLayout()) el<HTMLInputElement>(id).accept = "*/*";
    });
    this.transform.addEventListener("mouseUp", () => this.markDirty());
    this.engine.controls.addEventListener("end", () => this.markDirty());
    document
      .querySelectorAll("[data-view]")
      .forEach((button) =>
        button.addEventListener("click", () => this.markDirty())
      );
    el("propsBox").addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest("#pReset")) this.markDirty();
    });
    document
      .querySelector('[data-tab="script"]')!
      .addEventListener("click", () => this.workspace.expand("right"));
  }

  openDialog(id: string) {
    this.cameraMotion = null;
    document
      .querySelectorAll<HTMLDialogElement>("dialog[open]")
      .forEach((dialog) => {
        if (dialog.id !== id) dialog.close();
      });
    const dialog = el<HTMLDialogElement>(id);
    if (!dialog.open) dialog.showModal();
  }

  private setTouchMode(mode: TouchMode) {
    this.touchMode = mode;
    this.syncInteraction();
  }
  private syncInteraction() {
    const mobile = isMobileLayout();
    const edit = !mobile || this.touchMode === "object";
    const selected = this.engine.scene.getSelected();
    this.transform.enabled = edit;
    this.transform.visible = edit && !!selected?.root.visible;
    this.transform.setSize(mobile ? 1.15 : 0.85);
    this.engine.controls.touches.ONE =
      this.touchMode === "pan" ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    this.engine.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    // In object mode an empty one-finger drag must not rotate the camera accidentally.
    this.engine.controls.enableRotate = !mobile || this.touchMode !== "object";
    document
      .querySelectorAll<HTMLButtonElement>("[data-touch-mode]")
      .forEach((button) =>
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.touchMode === this.touchMode)
        )
      );
    el("mobileGestureHint").textContent =
      this.touchMode === "object"
        ? "Тяните цветные оси · точные шаги — в «Свойствах»"
        : this.touchMode === "pan"
        ? "Один палец — сдвиг · два — приближение"
        : "Один палец — обзор · два — масштаб и сдвиг";
  }

  private renderNudge() {
    const container = document.getElementById("touchNudge");
    if (!container || !this.engine.scene.getSelected()) return;
    const mode = this.transform.mode;
    const steps =
      mode === "rotate"
        ? [1, 5, 15, 45]
        : mode === "scale"
        ? [0.01, 0.1, 0.5, 1]
        : [0.1, 1, 10, 100];
    const label =
      mode === "rotate"
        ? "Поворот"
        : mode === "scale"
        ? "Масштаб"
        : "Положение";
    container.className = "touch-nudge mobile-only";
    container.style.flexDirection = "column";
    container.innerHTML = `<h3>Точно, без перетаскивания</h3><select id="nudgeMode" aria-label="Что изменить"><option value="translate">Положение</option><option value="rotate">Поворот</option><option value="scale">Масштаб</option></select><div class="row">${[
      "X",
      "Y",
      "Z",
    ]
      .map(
        (axis, i) =>
          `<button class="btn" data-nudge-axis="${i}" aria-pressed="${
            i === this.nudgeAxis
          }" aria-label="Ось ${axis}">${axis}</button>`
      )
      .join(
        ""
      )}</div><div class="row"><button class="btn" id="nudgeMinus" aria-label="Уменьшить на шаг">−</button><select id="nudgeStep" aria-label="Шаг изменения">${steps
      .map(
        (step, i) =>
          `<option ${i === 1 ? "selected" : ""} value="${step}">${step}${
            mode === "rotate" ? "°" : ""
          }</option>`
      )
      .join(
        ""
      )}</select><button class="btn" id="nudgePlus" aria-label="Увеличить на шаг">+</button></div><p>${label} по выбранной оси. Кнопки работают без клавиатуры.</p>`;
    el<HTMLSelectElement>("nudgeMode").value = mode;
    el<HTMLSelectElement>("nudgeMode").onchange = (e) => {
      const mode = (e.target as HTMLSelectElement).value;
      document
        .querySelector<HTMLButtonElement>(`[data-tool="${mode}"]`)!
        .click();
    };
    container.querySelectorAll<HTMLButtonElement>("[data-nudge-axis]").forEach(
      (button) =>
        (button.onclick = () => {
          this.nudgeAxis = +button.dataset.nudgeAxis!;
          container
            .querySelectorAll("[data-nudge-axis]")
            .forEach((b) =>
              b.setAttribute("aria-pressed", String(b === button))
            );
        })
    );
    const apply = (sign: number) => {
      const root = this.engine.scene.getSelected()?.root;
      if (!root) return;
      const value = +el<HTMLSelectElement>("nudgeStep").value * sign;
      const axis = (["x", "y", "z"] as const)[this.nudgeAxis];
      if (this.transform.mode === "rotate")
        root.rotation[axis] += THREE.MathUtils.degToRad(value);
      else if (this.transform.mode === "scale")
        root.scale[axis] = Math.max(0.001, root.scale[axis] + value);
      else root.position[axis] += value;
      root.updateMatrixWorld(true);
      this.hooks.refresh();
      this.markDirty();
    };
    el("nudgeMinus").onclick = () => apply(-1);
    el("nudgePlus").onclick = () => apply(1);
  }

  frame(dt: number) {
    if (this.cameraMotion && !document.hidden)
      this.moveCamera(this.cameraMotion, dt);
  }
  private moveCamera(action: string, dt: number) {
    const camera = this.engine.camera,
      controls = this.engine.controls;
    controls.autoRotate = false;
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const distance = Math.max(0.1, camera.position.distanceTo(controls.target));
    if (action === "zoomIn" || action === "zoomOut") {
      const offset = camera.position.clone().sub(controls.target);
      offset.setLength(
        THREE.MathUtils.clamp(
          distance * Math.exp((action === "zoomIn" ? -1 : 1) * dt * 1.8),
          controls.minDistance,
          controls.maxDistance
        )
      );
      camera.position.copy(controls.target).add(offset);
    } else {
      const right = new THREE.Vector3()
        .crossVectors(forward, camera.up)
        .normalize();
      const offset =
        action === "left"
          ? right.negate()
          : action === "right"
          ? right
          : action === "forward"
          ? forward
          : action === "back"
          ? forward.negate()
          : new THREE.Vector3(0, action === "up" ? 1 : -1, 0);
      offset.multiplyScalar(distance * dt * 0.7);
      camera.position.add(offset);
      controls.target.add(offset);
    }
    controls.update();
  }

  private readPreferences(): Preferences {
    const prefs: Preferences = {
      quality: isMobileLayout() ? "balanced" : "high",
      sensitivity: 1,
      autoSave: true,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS) || "null");
      if (saved && ["economy", "balanced", "high"].includes(saved.quality))
        prefs.quality = saved.quality;
      if (saved && Number.isFinite(saved.sensitivity))
        prefs.sensitivity = Math.max(0.3, Math.min(2, saved.sensitivity));
      if (typeof saved?.autoSave === "boolean") prefs.autoSave = saved.autoSave;
    } catch {
      /* Optional preferences. */
    }
    return prefs;
  }
  private applyPreferences() {
    this.engine.setQuality(this.prefs.quality);
    this.engine.controls.rotateSpeed = this.prefs.sensitivity;
    this.engine.controls.panSpeed = this.prefs.sensitivity;
    this.engine.controls.zoomSpeed = this.prefs.sensitivity;
    el<HTMLSelectElement>("qualitySelect").value = this.prefs.quality;
    el<HTMLInputElement>("sensitivityInput").value = String(
      this.prefs.sensitivity
    );
    el("sensitivityValue").textContent = `${this.prefs.sensitivity.toFixed(
      1
    )}×`;
    el<HTMLInputElement>("autoSaveInput").checked = this.prefs.autoSave;
    try {
      localStorage.setItem(PREFS, JSON.stringify(this.prefs));
    } catch {
      /* Optional preferences. */
    }
  }

  markDirty() {
    if (this.restoring) return;
    this.revision++;
    this.dirty = true;
    this.scheduleBackup();
  }
  private scheduleBackup() {
    clearTimeout(this.backupTimer);
    if (
      !this.prefs.autoSave ||
      this.checkingBackup ||
      this.recoveryPending ||
      this.engine.isRunning()
    )
      return;
    this.backupTimer = setTimeout(() => {
      void this.flushBackup();
    }, 1500);
  }
  async flushBackup() {
    if (
      !this.dirty ||
      this.checkingBackup ||
      this.recoveryPending ||
      !this.prefs.autoSave
    )
      return;
    try {
      await this.saveLocal();
    } catch (error) {
      this.storageError(error);
    }
  }
  async saveFromUI() {
    if (this.recoveryPending || this.checkingBackup) {
      if (this.storedBackup) this.showRecovery();
      return;
    }
    try {
      void navigator.storage?.persist?.().catch(() => false);
      await this.saveLocal();
      this.hooks.toast(
        "Сцена и код сохранены на устройстве. Перенос JSON — в «Файлах»."
      );
    } catch (error) {
      this.storageError(error);
    }
  }
  private saveLocal(): Promise<void> {
    clearTimeout(this.backupTimer);
    const task = this.writeQueue
      .catch(() => {})
      .then(async () => {
        if (this.recoveryPending || this.restoring) return;
        const revision = this.revision;
        const data: ProjectBackup = {
          version: 1,
          updatedAt: Date.now(),
          scene: serialize(this.engine),
          code: el<HTMLTextAreaElement>("codeEditor").value,
          camera: {
            position: this.engine.camera.position.toArray(),
            target: this.engine.controls.target.toArray(),
          },
        };
        await writeBackup(data);
        this.storedBackup = data;
        if (revision === this.revision) this.dirty = false;
        this.updateBackupStatus();
      });
    this.writeQueue = task;
    return task;
  }
  private async checkRecovery() {
    try {
      this.storedBackup = await readBackup();
      if (this.storedBackup) {
        this.recoveryPending = true;
        this.showRecovery();
      }
      this.updateBackupStatus();
    } catch (error) {
      this.storageError(error);
    } finally {
      this.checkingBackup = false;
      if (!this.recoveryPending && this.dirty) this.scheduleBackup();
    }
  }
  private showRecovery() {
    if (!this.storedBackup) return;
    el("recoverySummary").textContent = `На устройстве есть копия от ${new Date(
      this.storedBackup.updatedAt
    ).toLocaleString("ru-RU")}. Объектов: ${
      this.storedBackup.scene?.objects?.length ?? "—"
    }.`;
    this.openDialog("recoveryDialog");
  }
  private async restoreBackup() {
    if (!this.storedBackup || this.restoring) return;
    this.restoring = true;
    try {
      this.hooks.setPlaying(false);
      await this.runtime.loadScene(this.storedBackup.scene);
      el<HTMLTextAreaElement>("codeEditor").value =
        typeof this.storedBackup.code === "string"
          ? this.storedBackup.code
          : "";
      this.hooks.focus(true);
      const camera = this.storedBackup.camera;
      if (
        camera &&
        [camera.position, camera.target].every(
          (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
        )
      ) {
        this.engine.camera.position.fromArray(camera.position);
        this.engine.controls.target.fromArray(camera.target);
        this.engine.controls.update();
      }
      this.dirty = false;
      this.recoveryPending = false;
      el<HTMLDialogElement>("recoveryDialog").close();
      this.workspace.closePanels();
      this.hooks.toast("Сцена, код и камера восстановлены");
    } catch (error) {
      this.hooks.error(error);
    } finally {
      this.restoring = false;
    }
  }
  private updateBackupStatus() {
    el("backupStatus").textContent = this.storedBackup
      ? `Последняя копия: ${new Date(
          this.storedBackup.updatedAt
        ).toLocaleString("ru-RU")}. Объектов: ${
          this.storedBackup.scene.objects.length
        }.`
      : "Изменения сохраняются автоматически после редактирования.";
  }
  private storageError(error: unknown) {
    el("backupStatus").textContent =
      "Не удалось сохранить копию. Возможно, недостаточно памяти или хранилище отключено. Экспортируйте JSON.";
    if (!this.warnedStorage) {
      this.warnedStorage = true;
      this.hooks.toast(
        "Локальное хранилище недоступно или заполнено. Экспортируйте JSON через «Файлы».",
        true
      );
    }
    console.warn("Project backup:", error);
  }
  private pause() {
    this.cameraMotion = null;
    if (this.engine.isRunning()) this.hooks.setPlaying(false);
    this.engine.suspendRendering();
    void this.flushBackup();
  }
  private resume() {
    if (!document.hidden) this.engine.startRendering();
  }
  private back() {
    if (document.documentElement.classList.contains("keyboard-open")) {
      void hideAndroidKeyboard();
      return;
    }
    const dialogs = [
      ...document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
    ];
    if (dialogs.length) {
      dialogs[dialogs.length - 1].close();
      return;
    }
    if (!el("importBusy").hidden) {
      el("btnCancelImport").click();
      return;
    }
    if (this.workspace.closePanels()) return;
    this.openDialog("exitDialog");
  }
}
