import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { TGALoader } from "three/examples/jsm/loaders/TGALoader.js";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { nextId, type SceneObject } from "./Scene";
import { createTerrain } from "./Terrain";
import {
  cleanPath,
  extension,
  isModelPath,
  type AssetFile,
} from "./ImportFiles";

export interface LoadedModel {
  object: SceneObject;
  animations: { name: string; duration: number }[];
}
type ProgressFn = (pct: number, label: string) => void;
interface LoadOptions {
  files?: AssetFile[];
  path?: string;
  normalize?: boolean;
}

function normalize(root: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  root.scale.multiplyScalar(3 / (Math.max(size.x, size.y, size.z) || 1));
  box.setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  root.position.sub(new THREE.Vector3(center.x, box.min.y, center.z));
}

/** Local multi-file models share a virtual filesystem, including materials and textures. */
export async function loadModel(
  source: string | File,
  onProgress?: ProgressFn,
  options: LoadOptions = {}
): Promise<LoadedModel> {
  const local = source instanceof File;
  const name = local
    ? source.name
    : source.split(/[?#]/)[0].split("/").pop() || "Модель";
  const ext = extension(name);
  if (!isModelPath(name))
    throw new Error(
      `Формат .${ext} не поддерживается. Нужна модель GLB, glTF, OBJ, FBX, STL, PLY или DAE. Архив импортируйте кнопкой «Импорт».`
    );
  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  const objectUrls: string[] = [];
  const missing = new Set<string>();
  let loading = false;
  let finish: (() => void) | undefined;
  manager.onStart = () => {
    loading = true;
  };
  manager.onLoad = () => {
    loading = false;
    finish?.();
  };
  manager.onError = (url) => missing.add(url);
  const virtualBase = "https://editor-assets.invalid/";
  const path = cleanPath(options.path || name);
  const files = options.files || (local ? [{ path, file: source }] : []);
  const urls = new Map<string, string>();
  if (local) {
    const index = new Map(
      files.map((asset) => [cleanPath(asset.path).toLowerCase(), asset])
    );
    manager.setURLModifier((request) => {
      if (/^(data:|blob:)/.test(request)) return request;
      let decoded = request;
      try {
        decoded = decodeURIComponent(request);
      } catch {
        /* literal percent in file name */
      }
      const key = cleanPath(
        decoded.replace(virtualBase, "").split(/[?#]/)[0]
      ).toLowerCase();
      let asset = index.get(key);
      if (!asset) {
        const basename = key.split("/").pop();
        const matches = files.filter(
          (a) => cleanPath(a.path).split("/").pop()?.toLowerCase() === basename
        );
        if (matches.length === 1) asset = matches[0];
      }
      if (!asset)
        throw new Error(
          `Не найден ресурс «${key}». Выберите модель вместе с .bin, материалами и текстурами или импортируйте архив.`
        );
      let url = urls.get(asset.path);
      if (!url) {
        const mime = (
          {
            png: "image/png",
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            webp: "image/webp",
            bmp: "image/bmp",
          } as Record<string, string>
        )[extension(asset.path)];
        url = URL.createObjectURL(
          mime ? new Blob([asset.file], { type: mime }) : asset.file
        );
        urls.set(asset.path, url);
        objectUrls.push(url);
      }
      return url;
    });
  }
  const url = local ? virtualBase + path : source;
  try {
    onProgress?.(0.1, "Загрузка " + ext.toUpperCase());
    let root: THREE.Object3D;
    let clips: THREE.AnimationClip[] = [];
    if (ext === "glb" || ext === "gltf") {
      const gltf = await new GLTFLoader(manager).loadAsync(url);
      root = gltf.scene;
      clips = gltf.animations;
    } else if (ext === "obj") {
      const loader = new OBJLoader(manager);
      // Read mtllib explicitly; OBJLoader itself deliberately ignores it.
      const text = local
        ? await source.text()
        : await (await fetch(url)).text();
      const refs = [...text.matchAll(/^\s*mtllib\s+(.+)$/gm)].map((match) =>
        match[1].trim()
      );
      const base = url.slice(0, url.lastIndexOf("/") + 1);
      if (refs.length) {
        const creators = await Promise.all(
          refs.map((ref) => new MTLLoader(manager).loadAsync(base + ref))
        );
        const materials = creators[0];
        for (const creator of creators) {
          creator.preload();
          Object.assign(materials.materials, creator.materials);
        }
        loader.setMaterials(materials);
      }
      root = loader.parse(text);
    } else if (ext === "fbx") {
      root = await new FBXLoader(manager).loadAsync(url);
      clips = root.animations;
    } else if (ext === "dae") {
      const dae = await new ColladaLoader(manager).loadAsync(url);
      root = dae.scene;
      clips = root.animations;
    } else {
      const geometry =
        ext === "stl"
          ? await new STLLoader(manager).loadAsync(url)
          : await new PLYLoader(manager).loadAsync(url);
      geometry.computeVertexNormals();
      root = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: 0xb5c9a2,
          roughness: 0.7,
          vertexColors: !!geometry.getAttribute("color"),
        })
      );
    }
    if (loading)
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    if (missing.size)
      throw new Error("Не загрузились ресурсы: " + [...missing].join(", "));
    let vertices = 0;
    root.traverse((node) => {
      vertices +=
        (node as THREE.Mesh).geometry?.getAttribute("position")?.count || 0;
    });
    if (!vertices)
      throw new Error(
        "В файле нет геометрии для отображения. Проверьте формат и экспортируйте модель с мешами."
      );
    if (options.normalize !== false) normalize(root);
    root.animations = clips;
    root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    if (!local) root.userData.sourceUrl = source;
    const object: SceneObject = { id: nextId(), name, root, isModel: true };
    attachAnimations(object, clips);
    onProgress?.(1, "Модель готова");
    return {
      object,
      animations: clips.map((a) => ({ name: a.name, duration: a.duration })),
    };
  } finally {
    // Loaders resolve only after dependencies; wait for pending textures on failures too.
    if (loading)
      await new Promise<void>((resolve) => {
        finish = resolve;
        setTimeout(resolve, 5000);
      });
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
  }
}

export function attachAnimations(
  object: SceneObject,
  clips: THREE.AnimationClip[]
) {
  if (!clips.length) return;
  object.mixer = new THREE.AnimationMixer(object.root);
  object.actions = new Map(
    clips.map((clip) => [clip.name, object.mixer!.clipAction(clip)])
  );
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
    color: 0xb5cf98,
    roughness: 0.4,
    metalness: 0.1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.y = kind === "plane" ? 0 : 0.5;
  if (kind === "plane") mesh.rotation.x = -Math.PI / 2;

  return {
    id: nextId(),
    name: { cube: "Куб", sphere: "Сфера", plane: "Плоскость" }[kind],
    root: mesh,
  };
}

export function makeLight(): SceneObject {
  const light = new THREE.PointLight(0xffffff, 80, 60, 2);
  light.position.set(3, 4, 3);
  light.castShadow = true;
  return { id: nextId(), name: "Свет", root: light };
}
