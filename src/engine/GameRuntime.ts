import * as THREE from "three";
import type { Engine } from "./Engine";
import {
  loadModel,
  makePrimitive,
  makeLight,
  type LoadedModel,
} from "./Loaders";
import { nextId, type SceneObject } from "./Scene";
import { createTerrain, type Terrain, type TerrainOptions } from "./Terrain";
import {
  serialize,
  deserialize,
  downloadJson,
  type SavedScene,
} from "./SceneSerializer";

/**
 * Optional game scripting API alongside the visual scene editor.
 * User code runs against this object as plain JavaScript.
 *
 * Example:
 *   const box = engine.addCube();
 *   engine.onUpdate((dt) => { box.rotation.y += dt; });
 *   const model = await engine.loadModel("hero.glb");
 *   engine.playAnimation(model, "run");
 */
export class GameRuntime {
  constructor(private engine: Engine) {}

  /** Reference to the raw engine (advanced use). */
  get raw(): Engine {
    return this.engine;
  }

  log(msg: unknown, kind: "info" | "warn" | "error" | "ok" = "info") {
    console.log(msg);
    // surface to editor console
    window.dispatchEvent(
      new CustomEvent("engine:log", { detail: { msg: String(msg), kind } })
    );
  }

  // ---- scene building ----
  addCube(pos?: [number, number, number]) {
    const o = makePrimitive("cube");
    if (pos) o.root.position.set(pos[0], pos[1], pos[2]);
    this.engine.addObject(o, "Куб");
    return this.wrap(o);
  }

  addSphere(pos?: [number, number, number]) {
    const o = makePrimitive("sphere");
    if (pos) o.root.position.set(pos[0], pos[1], pos[2]);
    this.engine.addObject(o, "Сфера");
    return this.wrap(o);
  }

  addPlane(pos?: [number, number, number]) {
    const o = makePrimitive("plane");
    if (pos) o.root.position.set(pos[0], pos[1], pos[2]);
    this.engine.addObject(o, "Плоскость");
    return this.wrap(o);
  }

  addLight(pos?: [number, number, number]) {
    const o = makeLight();
    if (pos) o.root.position.set(pos[0], pos[1], pos[2]);
    this.engine.addObject(o, "Свет");
    return this.wrap(o);
  }

  remove(handle: GameObject): void {
    const real = this.resolve(handle);
    if (real) this.engine.removeObject(real);
  }

  /** Load a glTF/GLB/OBJ/FBX model from a URL or file. */
  async loadModel(source: string | File): Promise<GameObject> {
    const loaded: LoadedModel = await loadModel(source);
    this.engine.addObject(loaded.object, loaded.object.name);
    const handle = this.wrap(loaded.object);
    (handle as GameObject).animations = loaded.animations.map((a) => a.name);
    this.log(
      `Модель «${loaded.object.name}» загружена. Анимаций: ${loaded.animations.length}`,
      "ok"
    );
    return handle;
  }

  // ---- transforms ----
  setPosition(handle: GameObject, x: number, y: number, z: number) {
    this.resolve(handle)?.root.position.set(x, y, z);
  }
  setScale(handle: GameObject, s: number | [number, number, number]) {
    const o = this.resolve(handle)?.root;
    if (!o) return;
    if (Array.isArray(s)) o.scale.set(s[0], s[1], s[2]);
    else o.scale.setScalar(s);
  }
  setRotation(handle: GameObject, x: number, y: number, z: number) {
    this.resolve(handle)?.root.rotation.set(x, y, z);
  }
  rotate(handle: GameObject, dx: number, dy: number, dz: number) {
    const o = this.resolve(handle)?.root;
    if (o)
      o.rotation.set(o.rotation.x + dx, o.rotation.y + dy, o.rotation.z + dz);
  }

  // ---- animations ----
  /** Play a model animation clip by name. */
  playAnimation(handle: GameObject, name: string, loop = true): boolean {
    const o = this.resolve(handle);
    if (!o?.actions) {
      this.log(`У объекта «${o?.name}» нет анимаций`, "warn");
      return false;
    }
    const action = o.actions.get(name);
    if (!action) {
      this.log(
        `Анимация «${name}» не найдена. Доступны: ${[...o.actions.keys()].join(
          ", "
        )}`,
        "warn"
      );
      return false;
    }
    action
      .reset()
      .setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1)
      .play();
    return true;
  }
  stopAnimation(handle: GameObject, name: string) {
    const o = this.resolve(handle);
    o?.actions?.get(name)?.stop();
  }

  /**
   * Tween an object's position/scale/rotation over time. Returns a promise that
   * resolves when done. A lightweight hand-rolled tween — no external deps.
   */
  animate(
    handle: GameObject,
    props: Partial<{
      position: [number, number, number];
      scale: number | [number, number, number];
      rotation: [number, number, number];
    }>,
    durationMs = 1000,
    easing: (t: number) => number = (t) => t // linear
  ): Promise<void> {
    const o = this.resolve(handle)?.root;
    if (!o) return Promise.resolve();
    const start = {
      px: o.position.x,
      py: o.position.y,
      pz: o.position.z,
      sx: o.scale.x,
      sy: o.scale.y,
      sz: o.scale.z,
      rx: o.rotation.x,
      ry: o.rotation.y,
      rz: o.rotation.z,
    };
    const target = {
      px: props.position?.[0] ?? start.px,
      py: props.position?.[1] ?? start.py,
      pz: props.position?.[2] ?? start.pz,
      sx: Array.isArray(props.scale) ? props.scale[0] : props.scale ?? start.sx,
      sy: Array.isArray(props.scale) ? props.scale[1] : props.scale ?? start.sy,
      sz: Array.isArray(props.scale) ? props.scale[2] : props.scale ?? start.sz,
      rx: props.rotation?.[0] ?? start.rx,
      ry: props.rotation?.[1] ?? start.ry,
      rz: props.rotation?.[2] ?? start.rz,
    };
    return new Promise((resolve) => {
      let elapsedMs = 0;
      const handle = {
        update: (dt: number) => {
          elapsedMs += dt * 1000;
          const t = durationMs <= 0 ? 1 : Math.min(1, elapsedMs / durationMs);
          const e = easing(t);
          o.position.set(
            start.px + (target.px - start.px) * e,
            start.py + (target.py - start.py) * e,
            start.pz + (target.pz - start.pz) * e
          );
          o.scale.set(
            start.sx + (target.sx - start.sx) * e,
            start.sy + (target.sy - start.sy) * e,
            start.sz + (target.sz - start.sz) * e
          );
          o.rotation.set(
            start.rx + (target.rx - start.rx) * e,
            start.ry + (target.ry - start.ry) * e,
            start.rz + (target.rz - start.rz) * e
          );
          if (t >= 1) {
            this.engine.unregisterScript(handle);
            resolve();
          }
        },
      };
      this.engine.registerScript(handle);
    });
  }

  // ---- terrain & physics ----
  /** Generate a procedural terrain and set it as the physics ground. */
  addTerrain(opts: TerrainOptions = {}): GameObject {
    const terrain: Terrain = createTerrain(opts);
    this.engine.addObject(terrain.object, "Ландшафт");
    // tell physics to rest objects on the terrain surface
    this.engine.physics.setTerrain(terrain.sampleHeight);
    this.log(`Ландшафт создан (${terrain.size} × ${terrain.segments})`, "ok");
    return this.wrap(terrain.object);
  }

  /** Make an object physically dynamic (gravity + ground collision). */
  makeDynamic(handle: GameObject, radius = 0.5): boolean {
    const o = this.resolve(handle);
    if (!o) return false;
    this.engine.physics.register(o.id, radius);
    this.log(`Для объекта «${o.name}» включена физика`, "ok");
    return true;
  }

  /** Remove physics from an object. */
  makeStatic(handle: GameObject): void {
    const o = this.resolve(handle);
    if (o) this.engine.physics.unregister(o.id);
  }

  /** Apply a jump impulse if the object is on the ground. */
  jump(handle: GameObject, force = 8): boolean {
    const o = this.resolve(handle);
    if (!o) return false;
    const ok = this.engine.physics.jump(o.id, force);
    if (!ok)
      this.log(
        `«${o.name}» не может прыгнуть: нет физики или объект не на земле`,
        "warn"
      );
    return ok;
  }

  /** Apply an impulse velocity (e.g. from input). */
  applyImpulse(handle: GameObject, vx: number, vy: number, vz: number): void {
    const o = this.resolve(handle);
    if (o) this.engine.physics.impulse(o.id, vx, vy, vz);
  }

  isOnGround(handle: GameObject): boolean {
    const o = this.resolve(handle);
    return o ? this.engine.physics.isOnGround(o.id) : false;
  }

  // ---- scene save / load ----
  /** Serialize the current scene and trigger a JSON download. */
  saveScene(filename = "scene.json"): SavedScene {
    const data = serialize(this.engine);
    downloadJson(data, filename);
    this.log(`Сцена сохранена. Объектов: ${data.objects.length}`, "ok");
    return data;
  }

  /** Restore a scene from a JSON object. */
  async loadScene(data: SavedScene): Promise<void> {
    await deserialize(this.engine, this, data);
    this.log(`Сцена открыта. Объектов: ${data.objects.length}`, "ok");
  }

  /** Load a scene from a previously-saved JSON file. */
  async loadSceneFile(file: File): Promise<void> {
    if (file.size > 128 * 1024 * 1024)
      throw new Error("Файл сцены больше 128 МБ.");
    const text = await file.text();
    const data = JSON.parse(text) as SavedScene;
    await this.loadScene(data);
  }

  /** Register a per-frame callback. Returns a handle to cancel. */
  onUpdate(fn: (dt: number, elapsed: number) => void): () => void {
    const handle = { update: fn };
    this.engine.registerScript(handle);
    return () => this.engine.unregisterScript(handle);
  }

  /** Query whether the render loop is running. */
  isRunning(): boolean {
    return this.engine.isRunning();
  }

  private resolve(handle: GameObject): SceneObject | undefined {
    return this.engine.getObjectById(handle?.id) || (handle as any)?._obj;
  }

  private wrap(obj: SceneObject): GameObject {
    return { id: obj.id, _obj: obj } as GameObject;
  }
}

/** User-facing handle to a scene object. */
export interface GameObject {
  id: string;
  /** Names of animation clips available on this object (models only). */
  animations?: string[];
  /** The raw Three.js object (advanced use). */
  _obj?: SceneObject;
}
