import * as THREE from "three";
import type { Engine } from "../engine/Engine";
import type { GameRuntime } from "../engine/GameRuntime";
import { loadModel, makePrimitive, makeLight } from "../engine/Loaders";

/**
 * The editor UI. Wires the DOM panels to the engine: object list, add buttons,
 * model loading, code editor with run, console, and click-to-select in the
 * viewport.
 */
export class Editor {
  private engine: Engine;
  private runtime: GameRuntime;

  // DOM refs
  private objList: HTMLUListElement;
  private propsBox: HTMLElement;
  private consoleBody: HTMLElement;
  private overlay: HTMLElement;
  private codeEditor: HTMLTextAreaElement;
  private fps: HTMLElement;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();

  constructor(engine: Engine, runtime: GameRuntime) {
    this.engine = engine;
    this.runtime = runtime;

    this.objList = document.getElementById("objList") as HTMLUListElement;
    this.propsBox = document.getElementById("propsBox") as HTMLElement;
    this.consoleBody = document.getElementById("consoleBody") as HTMLElement;
    this.overlay = document.getElementById("overlay") as HTMLElement;
    this.codeEditor = document.getElementById("codeEditor") as HTMLTextAreaElement;
    this.fps = document.getElementById("fpsCounter") as HTMLElement;

    this.bind();
    this.renderList();
    this.renderProps();
    this.engine.setFpsCallback((f) => (this.fps.textContent = f + " fps"));
  }

  private bind() {
    // Add primitives
    document.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.add as "cube" | "sphere" | "plane" | "light";
        let obj;
        if (kind === "light") obj = makeLight();
        else obj = makePrimitive(kind as "cube" | "sphere" | "plane");
        this.engine.addObject(obj, obj.name);
        this.renderList();
      });
    });

    // Model load from URL
    const urlInput = document.getElementById("modelUrl") as HTMLInputElement;
    document.getElementById("btnLoadModel")!.addEventListener("click", () => {
      const url = urlInput.value.trim();
      if (!url) return;
      this.log("Loading model: " + url);
      loadModel(url, (pct, label) => this.log(`${label}: ${Math.round(pct * 100)}%`))
        .then(({ object, animations }) => {
          this.engine.addObject(object, object.name);
          this.log(`Loaded "${object.name}" (${animations.length} animations)`, "ok");
          this.renderList();
        })
        .catch((e) => this.log("Load error: " + e.message, "error"));
    });

    // Pick local file
    const fileInput = document.getElementById("modelFile") as HTMLInputElement;
    document.getElementById("btnPickFile")!.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      this.log("Loading file: " + file.name);
      loadModel(file, (pct, label) => this.log(`${label}: ${Math.round(pct * 100)}%`))
        .then(({ object, animations }) => {
          this.engine.addObject(object, object.name);
          this.log(`Loaded "${object.name}" (${animations.length} animations)`, "ok");
          this.renderList();
        })
        .catch((e) => this.log("Load error: " + e.message, "error"));
    });

    // Console log events from runtime
    window.addEventListener("engine:log", ((e: CustomEvent) => {
      this.addConsoleLine(e.detail.msg, e.detail.kind);
    }) as EventListener);

    // Terrain
    document.getElementById("btnTerrain")?.addEventListener("click", () => {
      this.runtime.addTerrain();
      this.renderList();
    });

    // Save scene
    document.getElementById("btnSaveScene")?.addEventListener("click", () => {
      this.runtime.saveScene();
    });

    // Load scene from file
    const sceneFile = document.getElementById("sceneFile") as HTMLInputElement;
    document.getElementById("btnLoadScene")?.addEventListener("click", () => sceneFile.click());
    sceneFile?.addEventListener("change", () => {
      const file = sceneFile.files?.[0];
      if (!file) return;
      this.log("Restoring scene: " + file.name);
      this.runtime.loadSceneFile(file).then(() => this.renderList());
    });

    // Touch controls (mobile)
    this.setupTouchControls();

    // Viewport click-to-select
    const canvas = this.engine.renderer.domElement;
    canvas.addEventListener("pointerdown", (e) => {
      // only select on left click without drag
      this._down = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!this._down) return;
      const moved = Math.abs(e.clientX - this._down.x) + Math.abs(e.clientY - this._down.y);
      this._down = null;
      if (moved > 4) return; // was a drag
      const rect = canvas.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointer, this.engine.camera);
      const hits = this.raycaster.intersectObject(this.engine.scene.three, true);
      // find nearest tracked object containing the hit
      for (const hit of hits) {
        let node: THREE.Object3D | null = hit.object;
        while (node) {
          const obj = this.engine.scene.allObjects().find((o) => o.root === node || o.root.children.includes(node as THREE.Object3D));
          if (obj) {
            this.engine.selectObject(obj.id);
            this.renderList();
            this.renderProps();
            return;
          }
          node = node.parent;
        }
      }
      // clicked empty space -> deselect
      this.engine.selectObject(null);
      this.renderList();
      this.renderProps();
    });

    // Tabs
    document.querySelectorAll<HTMLDivElement>(".tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const which = tab.dataset.tab;
        document.getElementById("tabScript")!.style.display = which === "script" ? "" : "none";
        document.getElementById("tabProps")!.style.display = which === "props" ? "" : "none";
      });
    });

    // Run / stop
    document.getElementById("btnPlay")!.addEventListener("click", () => {
      this.engine.start();
      this.log("▶ Engine running", "ok");
    });
    document.getElementById("btnStop")!.addEventListener("click", () => {
      this.engine.stop();
      this.log("■ Engine stopped");
    });

    // Code run
    document.getElementById("btnRunCode")!.addEventListener("click", () => this.runCode());
    document.getElementById("btnSample")!.addEventListener("click", () => {
      this.codeEditor.value = SAMPLE_SCRIPT;
    });
  }

  private _down: { x: number; y: number } | null = null;

  /**
   * Mobile/touch support. OrbitControls already handles one-finger rotate and
   * two-finger zoom/pan, so we only add: auto-rotate toggle, a jump button for
   * the selected dynamic object, and a touch-friendly fullscreen button.
   */
  private setupTouchControls() {
    const canvas = this.engine.renderer.domElement;

    // toggle auto-rotate of the camera for a nicer mobile view
    document.getElementById("btnAutoRotate")?.addEventListener("click", (e) => {
      this.engine.controls.autoRotate = !this.engine.controls.autoRotate;
      this.engine.controls.autoRotateSpeed = 1.0;
      this.log("Auto-rotate: " + (this.engine.controls.autoRotate ? "on" : "off"), "info");
      (e.currentTarget as HTMLElement).classList.toggle("primary", this.engine.controls.autoRotate);
    });

    // jump the selected dynamic object
    document.getElementById("btnJump")?.addEventListener("click", () => {
      const selected = this.engine.scene.getSelected();
      if (!selected) {
        this.log("Select an object first", "warn");
        return;
      }
      this.runtime.jump({ id: selected.id }, 9);
    });

    // fullscreen
    document.getElementById("btnFullscreen")?.addEventListener("click", () => {
      const el = document.documentElement;
      if (!document.fullscreenElement) el.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    // Enable damping + touch on controls (defaults handle touch already)
    this.engine.controls.enableDamping = true;

    // Re-center camera on a double-tap (mobile gesture)
    let lastTap = 0;
    canvas.addEventListener("touchend", () => {
      const now = Date.now();
      if (now - lastTap < 300) {
        this.engine.camera.position.set(8, 8, 12);
        this.engine.controls.target.set(0, 1, 0);
        this.log("Camera reset", "info");
      }
      lastTap = now;
    });
  }

  private runCode() {
    const code = this.codeEditor.value;
    this.log("Running script…", "info");
    // Reset scripts, then execute user code with the runtime API in scope.
    this.engine.clearScripts();
    try {
      // Provide `engine` (GameRuntime) and a safe console.
      const fn = new Function(
        "engine",
        `"use strict";\n${code}`
      ) as (engine: GameRuntime) => unknown;
      const result = fn(this.runtime);
      // If user returned a promise, await and surface errors.
      if (result instanceof Promise) {
        result.catch((e) => this.log("Script error: " + e.message, "error"));
      }
      this.log("Script executed.", "ok");
    } catch (e) {
      this.log("Script error: " + (e as Error).message, "error");
    }
  }

  private renderList() {
    const objs = this.engine.scene.allObjects();
    this.objList.innerHTML = "";
    if (objs.length === 0) {
      const li = document.createElement("li");
      li.style.color = "#6b6b74";
      li.style.cursor = "default";
      li.textContent = "No objects yet. Add one →";
      this.objList.appendChild(li);
      return;
    }
    const selected = this.engine.scene.getSelectedId();
    for (const obj of objs) {
      const li = document.createElement("li");
      if (obj.id === selected) li.classList.add("active");
      const icon = document.createElement("span");
      icon.className = "icon";
      icon.textContent = obj.isModel ? "🧩" : "◆";
      const name = document.createElement("span");
      name.textContent = obj.name;
      li.appendChild(icon);
      li.appendChild(name);
      const info = document.createElement("span");
      info.className = "obj-info";
      info.textContent = obj.actions?.size ? `${obj.actions.size} anim` : "";
      li.appendChild(info);
      li.addEventListener("click", () => {
        this.engine.selectObject(obj.id);
        this.renderList();
        this.renderProps();
      });
      const del = document.createElement("span");
      del.className = "del";
      del.textContent = "✕";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        this.engine.removeObject(obj);
        this.renderList();
        this.renderProps();
      });
      li.appendChild(del);
      this.objList.appendChild(li);
    }
  }

  private renderProps() {
    const obj = this.engine.scene.getSelected();
    if (!obj) {
      this.propsBox.innerHTML = '<span>Select an object in the viewport or scene list.</span>';
      return;
    }
    const pos = obj.root.position;
    const rot = obj.root.rotation;
    const scale = obj.root.scale;
    const anims = obj.actions ? [...obj.actions.keys()] : [];
    this.propsBox.innerHTML = `
      <div class="field"><label>Name</label><input id="pName" value="${obj.name}" /></div>
      <div class="row">
        <div class="field"><label>X</label><input id="pX" type="number" step="0.1" value="${pos.x.toFixed(2)}" /></div>
        <div class="field"><label>Y</label><input id="pY" type="number" step="0.1" value="${pos.y.toFixed(2)}" /></div>
        <div class="field"><label>Z</label><input id="pZ" type="number" step="0.1" value="${pos.z.toFixed(2)}" /></div>
      </div>
      <div class="row">
        <div class="field"><label>Rot X</label><input id="pRX" type="number" step="0.1" value="${rot.x.toFixed(2)}" /></div>
        <div class="field"><label>Rot Y</label><input id="pRY" type="number" step="0.1" value="${rot.y.toFixed(2)}" /></div>
        <div class="field"><label>Rot Z</label><input id="pRZ" type="number" step="0.1" value="${rot.z.toFixed(2)}" /></div>
      </div>
      <div class="field"><label>Scale</label><input id="pS" type="number" step="0.1" value="${scale.x.toFixed(2)}" /></div>
      ${
        anims.length
          ? `<div class="field"><label>Animations</label>
              <select id="pAnim">${anims.map((a) => `<option value="${a}">${a}</option>`).join("")}</select>
             <button class="btn" id="pPlay" style="margin-top:6px">▶ Play</button></div>`
          : ""
      }
    `;
    const bind = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener("change", fn);
    bind("pName", () => { obj.name = (document.getElementById("pName") as HTMLInputElement).value; this.renderList(); });
    bind("pX", () => { pos.x = +(document.getElementById("pX") as HTMLInputElement).value; });
    bind("pY", () => { pos.y = +(document.getElementById("pY") as HTMLInputElement).value; });
    bind("pZ", () => { pos.z = +(document.getElementById("pZ") as HTMLInputElement).value; });
    bind("pRX", () => { rot.x = +(document.getElementById("pRX") as HTMLInputElement).value; });
    bind("pRY", () => { rot.y = +(document.getElementById("pRY") as HTMLInputElement).value; });
    bind("pRZ", () => { rot.z = +(document.getElementById("pRZ") as HTMLInputElement).value; });
    bind("pS", () => { const s = +(document.getElementById("pS") as HTMLInputElement).value; scale.setScalar(s); });
    bind("pPlay", () => {
      const name = (document.getElementById("pAnim") as HTMLSelectElement).value;
      obj.actions?.get(name)?.reset().play();
      this.log(`▶ Playing "${name}"`, "ok");
    });
  }

  log(msg: string, kind: "info" | "warn" | "error" | "ok" = "info") {
    this.addConsoleLine(msg, kind);
  }

  private addConsoleLine(msg: string, kind: "info" | "warn" | "error" | "ok" = "info") {
    const line = document.createElement("div");
    line.className = "line console-line-" + kind;
    line.textContent = msg;
    this.consoleBody.appendChild(line);
    this.consoleBody.scrollTop = this.consoleBody.scrollHeight;
  }
}

export const SAMPLE_SCRIPT = `// Write your game in plain JavaScript.
// API: engine.addCube/addSphere/addPlane/addLight/addTerrain/loadModel
//      engine.onUpdate(fn)  engine.animate(obj, props, ms)
//      engine.makeDynamic/jump/isOnGround  engine.saveScene/loadScene

engine.log("Game script started!", "ok");

// Build a terrain (physics ground) + a dynamic character
engine.addTerrain({ size: 50, height: 8, seed: 7 });
const player = engine.addCube([0, 3, 0]);
engine.makeDynamic(player, 0.6);

// Auto-jump to show physics on terrain
engine.onUpdate((dt) => {
  if (engine.isOnGround(player)) {
    engine.jump(player, 9);
  }
});

// A rotating decorative cube (pure animation)
const cube = engine.addCube([4, 1.5, 0]);
engine.onUpdate((dt) => {
  cube._obj.root.rotation.y += dt * 0.6;
});

// Tween the cube up and down
engine.animate(cube, { position: [4, 3, 0] }, 1200)
  .then(() => engine.animate(cube, { position: [4, 1.5, 0] }, 1200));

// Load a free model and play its animation
// engine.loadModel("hero.glb")
//   .then((hero) => engine.playAnimation(hero, "run"));

// Save the scene to a JSON file
// engine.saveScene("my-scene.json");
`;
