import * as THREE from "three";
import { nextId, type SceneObject } from "./Scene";
import type { Engine } from "./Engine";
import {
  loadModel,
  makePrimitive,
  makeLight,
  attachAnimations,
} from "./Loaders";
import { createTerrain, type TerrainOptions } from "./Terrain";

type Triple = [number, number, number];
export interface SavedObject {
  id: string;
  type: "primitive" | "light" | "terrain" | "model";
  name: string;
  kind?: "cube" | "sphere" | "plane";
  position: Triple;
  rotation: Triple;
  scale: number | Triple; // scalar accepted for older scenes
  visible?: boolean;
  color?: number;
  intensity?: number;
  url?: string;
  model?: ReturnType<THREE.Object3D["toJSON"]>;
  terrain?: TerrainOptions;
}
export interface SavedScene {
  version: 1;
  objects: SavedObject[];
}

export function serialize(engine: Engine): SavedScene {
  return {
    version: 1,
    objects: engine.scene.allObjects().map((obj) => {
      const root = obj.root,
        light = root instanceof THREE.Light;
      const geometry = (root as THREE.Mesh).geometry;
      const kind = (
        {
          BoxGeometry: "cube",
          SphereGeometry: "sphere",
          PlaneGeometry: "plane",
        } as const
      )[geometry?.type as "BoxGeometry"];
      const material = (root as THREE.Mesh).material;
      const color = light
        ? root.color
        : material instanceof THREE.MeshStandardMaterial
        ? material.color
        : undefined;
      return {
        id: obj.id,
        name: obj.name,
        type: root.userData.terrain
          ? "terrain"
          : light
          ? "light"
          : obj.isModel
          ? "model"
          : "primitive",
        kind,
        position: root.position.toArray(),
        rotation: [root.rotation.x, root.rotation.y, root.rotation.z],
        scale: root.scale.toArray(),
        visible: root.visible,
        color: color?.getHex(),
        intensity: light ? root.intensity : undefined,
        // Embed imported geometry/materials/textures instead of expired blob URLs.
        model: obj.isModel ? root.toJSON() : undefined,
        terrain: root.userData.terrain,
      };
    }),
  };
}

const triple = (value: unknown): value is Triple =>
  Array.isArray(value) &&
  value.length === 3 &&
  value.every((v) => typeof v === "number" && Number.isFinite(v));
export function validateScene(data: SavedScene) {
  if (
    !data ||
    data.version !== 1 ||
    !Array.isArray(data.objects) ||
    data.objects.length > 5000
  )
    throw new Error("Некорректный файл сцены или неподдерживаемая версия.");
  for (const saved of data.objects) {
    if (
      !saved ||
      !["primitive", "light", "terrain", "model"].includes(saved.type) ||
      typeof saved.name !== "string" ||
      !triple(saved.position) ||
      !triple(saved.rotation) ||
      !(
        triple(saved.scale) ||
        (typeof saved.scale === "number" && Number.isFinite(saved.scale))
      )
    )
      throw new Error(
        "В сцене есть некорректные объекты. Текущая сцена не изменена."
      );
    if (saved.terrain) {
      const t = saved.terrain;
      if (
        (t.segments !== undefined &&
          (!Number.isInteger(t.segments) ||
            t.segments < 1 ||
            t.segments > 512)) ||
        (t.size !== undefined && (!Number.isFinite(t.size) || t.size <= 0)) ||
        (t.height !== undefined &&
          (!Number.isFinite(t.height) || t.height < 0)) ||
        (t.seed !== undefined && !Number.isFinite(t.seed))
      )
        throw new Error("Некорректные параметры ландшафта.");
    }
    if (saved.type === "model" && !saved.model && !saved.url)
      throw new Error(
        "В старой сцене нет данных локальной модели. Импортируйте её заново."
      );
  }
}

/** Build every object before replacing the current scene, so a failed load is non-destructive. */
export async function deserialize(
  engine: Engine,
  _runtime: unknown,
  data: SavedScene
): Promise<void> {
  validateScene(data);
  const prepared: SceneObject[] = [];
  let sampler: ((x: number, z: number) => number) | undefined;
  try {
    for (const saved of data.objects) {
      let object: SceneObject;
      if (saved.type === "model") {
        if (saved.model) {
          const root = await new THREE.ObjectLoader().parseAsync(saved.model);
          object = { id: nextId(), name: saved.name, root, isModel: true };
          attachAnimations(object, root.animations);
        } else object = (await loadModel(saved.url!)).object;
      } else if (saved.type === "terrain" || saved.terrain) {
        const terrain = createTerrain(saved.terrain);
        object = terrain.object;
        sampler = terrain.sampleHeight;
      } else
        object =
          saved.type === "light"
            ? makeLight()
            : makePrimitive(saved.kind || "cube");
      object.root.position.fromArray(saved.position);
      object.root.rotation.set(...saved.rotation);
      if (typeof saved.scale === "number")
        object.root.scale.setScalar(saved.scale);
      else object.root.scale.fromArray(saved.scale);
      object.root.visible = saved.visible !== false;
      if (typeof saved.color === "number") {
        if (object.root instanceof THREE.Light)
          object.root.color.setHex(saved.color);
        else {
          const material = (object.root as THREE.Mesh).material;
          if (material instanceof THREE.MeshStandardMaterial)
            material.color.setHex(saved.color);
        }
      }
      if (
        object.root instanceof THREE.Light &&
        typeof saved.intensity === "number" &&
        Number.isFinite(saved.intensity)
      )
        object.root.intensity = Math.max(0, saved.intensity);
      object.name = saved.name;
      prepared.push(object);
    }
  } catch (error) {
    // Dispose objects that were built but never attached to the live scene.
    for (const object of prepared) {
      object.root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        mesh.geometry?.dispose();
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        materials.forEach((m) => m?.dispose());
      });
    }
    throw error;
  }
  engine.selectObject(null);
  engine.clearScripts();
  engine.physics.clear();
  engine.physics.clearTerrain();
  for (const object of engine.scene.allObjects()) engine.removeObject(object);
  for (const object of prepared) engine.addObject(object, object.name);
  if (sampler) engine.physics.setTerrain(sampler);
}

export function downloadJson(data: unknown, filename: string): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
