import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { nextId, type SceneObject } from "./Scene";
import { createTerrain } from "./Terrain";

/** Result of a model load. */
export interface LoadedModel {
  object: SceneObject;
  animations: { name: string; duration: number }[];
}

type ProgressFn = (pct: number, label: string) => void;

const gltfLoader = new GLTFLoader();
const objLoader = new OBJLoader();
const fbxLoader = new FBXLoader();

function normalize(object3d: THREE.Object3D, targetSize = 3): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(object3d);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = targetSize / maxDim;
  object3d.scale.multiplyScalar(scale);
  // center on ground plane
  const box2 = new THREE.Box3().setFromObject(object3d);
  const center = new THREE.Vector3();
  box2.getCenter(center);
  object3d.position.sub(new THREE.Vector3(center.x, box2.min.y, center.z));
  return object3d;
}

function collectMeshes(root: THREE.Object3D, anims: THREE.AnimationClip[]) {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.material = mesh.material ?? new THREE.MeshStandardMaterial({ color: 0xcccccc });
    }
  });
  return anims;
}

/**
 * Load a model from a URL or a File. Supports:
 *  - .gltf / .glb  (primary web-3D standard, best compatibility)
 *  - .obj         (geometry-only)
 *  - .fbx         (Autodesk; parsed via three's FBXLoader)
 */
export async function loadModel(
  source: string | File,
  onProgress?: ProgressFn
): Promise<LoadedModel> {
  const isFile = source instanceof File;
  let url: string;
  let ext = "";

  if (isFile) {
    url = URL.createObjectURL(source);
    ext = (source.name.split(".").pop() || "").toLowerCase();
  } else {
    url = source;
    ext = (source.split("?")[0].split(".").pop() || "").toLowerCase();
  }

  try {
    onProgress?.(0.05, "Loading " + ext.toUpperCase());

    let root: THREE.Object3D;
    let animations: THREE.AnimationClip[] = [];

    if (ext === "glb" || ext === "gltf") {
      const gltf = await loadWithProgress(gltfLoader, url, onProgress);
      root = gltf.scene;
      animations = gltf.animations ?? [];
    } else if (ext === "obj") {
      const obj = await loadWithProgress(objLoader, url, onProgress);
      root = obj;
    } else if (ext === "fbx") {
      const fbx = await loadWithProgress(fbxLoader, url, onProgress);
      root = fbx;
      animations = fbx.animations ?? [];
    } else {
      // try glTF by default, fall back to OBJ
      try {
        const gltf = await loadWithProgress(gltfLoader, url, onProgress);
        root = gltf.scene;
        animations = gltf.animations ?? [];
      } catch {
        const obj = await loadWithProgress(objLoader, url, onProgress);
        root = obj;
      }
    }

    normalize(root);
    collectMeshes(root, animations);

    const id = nextId();
    const object: SceneObject = { id, name: isFile ? source.name : url.split("/").pop() || "model", root };

    if (animations.length > 0) {
      object.mixer = new THREE.AnimationMixer(root);
      object.actions = new Map();
      for (const clip of animations) {
        const action = object.mixer.clipAction(clip);
        object.actions.set(clip.name, action);
      }
    }

    return {
      object,
      animations: animations.map((a) => ({ name: a.name, duration: a.duration })),
    };
  } finally {
    if (isFile) URL.revokeObjectURL(url);
  }
}

/** Wrap a three.js loader with progress reporting and a timeout guard. */
function loadWithProgress<T>(loader: {
  load: (url: string, onLoad: (r: T) => void, onProgress?: (e: ProgressEvent) => void, onError?: (e: unknown) => void) => void;
}, url: string, onProgress?: ProgressFn): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    loader.load(
      url,
      (result) => resolve(result),
      (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(0.1 + (event.loaded / event.total) * 0.85, "Downloading");
        }
      },
      (err) => reject(new Error((err as Error)?.message || "Failed to load model"))
    );
  });
}

/**
 * Generate a placeholder geometry object (cube/sphere/plane/light) for quick
 * scene building. Returns a SceneObject ready to add.
 */
export function makePrimitive(kind: "cube" | "sphere" | "plane"): SceneObject {
  let geo: THREE.BufferGeometry;
  if (kind === "cube") geo = new THREE.BoxGeometry(1, 1, 1);
  else if (kind === "sphere") geo = new THREE.SphereGeometry(0.6, 32, 24);
  else geo = new THREE.PlaneGeometry(4, 4);

  const mat = new THREE.MeshStandardMaterial({
    color: 0x5b9cff,
    roughness: 0.4,
    metalness: 0.1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.y = kind === "plane" ? 0 : 0.5;
  if (kind === "plane") mesh.rotation.x = -Math.PI / 2;

  return { id: nextId(), name: kind.charAt(0).toUpperCase() + kind.slice(1), root: mesh };
}

export function makeLight(): SceneObject {
  const light = new THREE.PointLight(0xffffff, 80, 60, 2);
  light.position.set(3, 4, 3);
  light.castShadow = true;
  return { id: nextId(), name: "Light", root: light };
}

/** Rebuild a single object from a saved-scene entry (used by deserialize). */
export async function addObjectFromSaved(
  engine: { addObject: (o: SceneObject, name: string) => void },
  runtime: { loadModel: (s: string | File) => Promise<{ id: string }> },
  saved: {
    id: string;
    type: string;
    name: string;
    kind?: "cube" | "sphere" | "plane";
    position: [number, number, number];
    rotation: [number, number, number];
    scale: number;
    url?: string;
    terrain?: { size: number; segments: number; height: number; seed: number };
  }
): Promise<void> {
  let obj: SceneObject | undefined;

  if (saved.type === "light") {
    obj = makeLight();
  } else if (saved.type === "terrain") {
    const terrain = createTerrain(saved.terrain ?? {});
    obj = terrain.object;
    (obj.root as THREE.Object3D).userData.terrain = saved.terrain;
  } else if (saved.type === "model" && saved.url) {
    const loaded = await loadModel(saved.url);
    obj = loaded.object;
  } else {
    obj = makePrimitive(saved.kind ?? "cube");
  }

  if (obj) {
    obj.root.position.set(saved.position[0], saved.position[1], saved.position[2]);
    obj.root.rotation.set(saved.rotation[0], saved.rotation[1], saved.rotation[2]);
    obj.root.scale.setScalar(saved.scale);
    engine.addObject(obj, saved.name || obj.name);
  }
}
