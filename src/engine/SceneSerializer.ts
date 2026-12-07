import * as THREE from "three";
import type { Scene, SceneObject } from "./Scene";
import type { Engine } from "./Engine";
import { addObjectFromSaved } from "./Loaders";

/**
 * Serialize the current scene to a JSON snapshot and restore it.
 * Supports primitives, lights and terrain; model references are stored by URL
 * so they can be re-fetched on load.
 */

export interface SavedObject {
  id: string;
  type: "primitive" | "light" | "terrain" | "model";
  name: string;
  kind?: "cube" | "sphere" | "plane";
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  url?: string; // for models
  terrain?: { size: number; segments: number; height: number; seed: number };
}

export interface SavedScene {
  version: 1;
  objects: SavedObject[];
}

export function serialize(engine: Engine): SavedScene {
  const scene = engine.scene;
  const objects: SavedObject[] = [];
  for (const obj of scene.allObjects()) {
    const root = obj.root;
    const isLight = root instanceof THREE.Light;
    const isModel = obj.isModel;
    objects.push({
      id: obj.id,
      type: isLight ? "light" : isModel ? "model" : "primitive",
      name: obj.name,
      kind: (root as THREE.Mesh).isMesh ? guessKind(obj) : undefined,
      position: [root.position.x, root.position.y, root.position.z],
      rotation: [root.rotation.x, root.rotation.y, root.rotation.z],
      scale: root.scale.x,
      url: isModel ? (root.userData.sourceUrl as string | undefined) : undefined,
      terrain: obj.name === "Terrain" ? (root.userData.terrain as SavedObject["terrain"]) : undefined,
    });
  }
  return { version: 1, objects };
}

function guessKind(obj: SceneObject): "cube" | "sphere" | "plane" | undefined {
  const geo = (obj.root as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
  if (!geo) return undefined;
  if (geo.type === "BoxGeometry") return "cube";
  if (geo.type === "SphereGeometry") return "sphere";
  if (geo.type === "PlaneGeometry") return "plane";
  return undefined;
}

/** Restore a saved scene. Clears existing dynamic objects, then rebuilds. */
export async function deserialize(
  engine: Engine,
  runtime: { loadModel: (s: string | File) => Promise<{ id: string }> },
  data: SavedScene
): Promise<void> {
  // remove all non-default objects (keep terrain handling simple: clear all tracked)
  const existing = engine.scene.allObjects().slice();
  for (const o of existing) engine.scene.remove(o);

  for (const saved of data.objects) {
    await addObjectFromSaved(engine, runtime, saved);
  }
}

export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
