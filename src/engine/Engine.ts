import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { SceneObject } from "./Scene";
import { Scene } from "./Scene";
import { Physics } from "./Physics";

/** A registered game script handle returned from the scripting layer. */
export type QualityProfile = "economy" | "balanced" | "high";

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
  private rendering = false;
  private frameInterval = 0;
  private lastFrame = 0;
  private resizeObserver: ResizeObserver;
  onFrame?: (dt: number) => void;
  private rafId = 0;
  private scripts: ScriptHandle[] = [];
  private simulationElapsed = 0;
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
    this.renderer.setSize(
      canvas.parentElement!.clientWidth,
      canvas.parentElement!.clientHeight,
      false
    );
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.camera = new THREE.PerspectiveCamera(
      55,
      canvas.parentElement!.clientWidth /
        Math.max(1, canvas.parentElement!.clientHeight),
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

    this.resizeObserver = new ResizeObserver(this.onResize);
    this.resizeObserver.observe(canvas.parentElement!);
    window.addEventListener("resize", this.onResize);
  }

  setFpsCallback(cb: (fps: number) => void) {
    this.onFps = cb;
  }

  onResize = () => {
    const w = Math.max(1, this.canvas.parentElement!.clientWidth);
    const h = Math.max(1, this.canvas.parentElement!.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** The editor keeps rendering even when game simulation is stopped. */
  startRendering() {
    if (this.rendering) return;
    this.rendering = true;
    this.clock.start();
    const loop = (time = 0) => {
      if (!this.rendering) return;
      this.rafId = requestAnimationFrame(loop);
      if (this.lastFrame && time - this.lastFrame < this.frameInterval - 1)
        return;
      this.lastFrame = time;
      this.tick();
    };
    loop();
  }

  suspendRendering() {
    this.rendering = false;
    cancelAnimationFrame(this.rafId);
    this.lastFrame = 0;
  }

  setQuality(profile: QualityProfile) {
    const high = profile === "high";
    this.frameInterval = high ? 1000 / 60 : 1000 / 30;
    this.renderer.setPixelRatio(
      Math.min(
        window.devicePixelRatio || 1,
        high ? 2 : profile === "balanced" ? 1.25 : 1
      )
    );
    const shadowsChanged = this.renderer.shadowMap.enabled !== high;
    this.renderer.shadowMap.enabled = high;
    if (shadowsChanged)
      this.scene.three.traverse((node) => {
        const mesh = node as THREE.Mesh;
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        materials.forEach((material) => {
          if (material) material.needsUpdate = true;
        });
      });
    this.onResize();
  }

  start() {
    this.running = true;
    this.startRendering();
  }

  stop() {
    this.running = false;
  }

  isRunning() {
    return this.running;
  }

  private tick() {
    const dt = Math.min(this.clock.getDelta(), 0.1);

    this.onFrame?.(dt);
    if (this.running) {
      this.simulationElapsed += dt;
      const elapsed = this.simulationElapsed;
      this.scene.update(dt, elapsed);
      this.physics.step(this.scene, dt);
      for (const s of [...this.scripts]) s.update?.(dt, elapsed);
    }
    this.controls.update();
    this.renderer.render(this.scene.three, this.camera);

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

  unregisterScript(script: ScriptHandle): void {
    this.scripts = this.scripts.filter((s) => s !== script);
    script.dispose?.();
  }

  clearScripts(): void {
    for (const s of this.scripts) s.dispose?.();
    this.scripts = [];
  }

  /** Add a raw object to the scene graph and track it. */
  addObject(obj: SceneObject, name = "object"): SceneObject {
    this.scene.add(obj, name);
    window.dispatchEvent(new Event("engine:scenechange"));
    return obj;
  }

  removeObject(obj: SceneObject): void {
    this.scene.remove(obj);
    this.physics.unregister(obj.id);
    window.dispatchEvent(new Event("engine:scenechange"));
    window.dispatchEvent(new Event("engine:selection"));
  }

  getObjectById(id: string): SceneObject | undefined {
    return this.scene.getObject(id);
  }

  selectObject(id: string | null): void {
    this.scene.select(id);
    window.dispatchEvent(new Event("engine:selection"));
  }

  dispose() {
    this.stop();
    this.rendering = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    window.removeEventListener("resize", this.onResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
