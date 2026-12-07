import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SceneObject } from "./Scene";
import { Scene } from "./Scene";
import { Physics } from "./Physics";

/** A registered game script handle returned from the scripting layer. */
export interface ScriptHandle {
  update?: (dt: number, elapsed: number) => void;
  dispose?: () => void;
}

/**
 * Core engine: owns the renderer, camera, controls, the scene graph, the
 * physics system and the game loop. This is the "runtime" the editor and user
 * scripts talk to.
 */
export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly physics: Physics;
  readonly clock = new THREE.Clock();

  private canvas: HTMLCanvasElement;
  private running = false;
  private rafId = 0;
  private scripts: ScriptHandle[] = [];
  private fpsAccum = 0;
  private fpsFrames = 0;
  private onFps?: (fps: number) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(canvas.clientWidth, canvas.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.camera = new THREE.PerspectiveCamera(
      55,
      canvas.clientWidth / canvas.clientHeight,
      0.1,
      2000
    );
    this.camera.position.set(8, 8, 12);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1, 0);

    this.scene = new Scene(this.renderer);
    this.scene.initDefault();

    this.physics = new Physics();

    window.addEventListener("resize", this.onResize);
  }

  setFpsCallback(cb: (fps: number) => void) {
    this.onFps = cb;
  }

  onResize = () => {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    const loop = () => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
  }

  private tick() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const elapsed = this.clock.elapsedTime;

    this.scene.update(dt, elapsed);
    this.physics.step(this.scene, dt);
    this.controls.update();
    this.renderer.render(this.scene.three, this.camera);

    // run user scripts
    for (const s of this.scripts) s.update?.(dt, elapsed);

    // fps
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      const fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.onFps?.(fps);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  /** Register a script that will be updated every frame. */
  registerScript(s: ScriptHandle): void {
    this.scripts.push(s);
  }

  clearScripts(): void {
    for (const s of this.scripts) s.dispose?.();
    this.scripts = [];
  }

  /** Add a raw object to the scene graph and track it. */
  addObject(obj: SceneObject, name = "object"): SceneObject {
    this.scene.add(obj, name);
    return obj;
  }

  removeObject(obj: SceneObject): void {
    this.scene.remove(obj);
  }

  getObjectById(id: string): SceneObject | undefined {
    return this.scene.getObject(id);
  }

  selectObject(id: string | null): void {
    this.scene.select(id);
  }

  dispose() {
    this.stop();
    window.removeEventListener("resize", this.onResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
