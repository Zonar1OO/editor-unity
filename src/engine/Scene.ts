import * as THREE from "three";

let idCounter = 1;
export const nextId = () => "obj-" + idCounter++;

/**
 * A SceneObject wraps a THREE.Object3D with bookkeeping: a stable id, a name
 * and optional animation mixer (for skeletal/model animations).
 */
export interface SceneObject {
  id: string;
  name: string;
  root: THREE.Object3D;
  /** Mixer used for clip-based (skeletal/model) animations. */
  mixer?: THREE.AnimationMixer;
  /** Active animation actions by clip name. */
  actions?: Map<string, THREE.AnimationAction>;
  /** Whether this object was loaded from a model file. */
  isModel?: boolean;
}

/**
 * Scene graph manager. Holds the THREE.Scene, a ground grid, default lighting
 * and a registry of tracked objects. Also owns the selection state shared
 * between the viewport and the props panel.
 */
export class Scene {
  readonly three = new THREE.Scene();
  private objects = new Map<string, SceneObject>();
  private selectedId: string | null = null;
  private grid: THREE.GridHelper;
  private ambient: THREE.AmbientLight;
  private dirLight: THREE.DirectionalLight;

  constructor(renderer: THREE.WebGLRenderer) {
    this.three.background = new THREE.Color(0x29323a);
    // No fixed fog: imported maps may span thousands of units.

    this.ambient = new THREE.AmbientLight(0xffffff, 0.55);
    this.three.add(this.ambient);

    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
    this.dirLight.position.set(10, 18, 8);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    const d = 30;
    const cam = this.dirLight.shadow.camera;
    cam.left = -d;
    cam.right = d;
    cam.top = d;
    cam.bottom = -d;
    cam.near = 1;
    cam.far = 100;
    this.dirLight.shadow.bias = -0.0005;
    this.three.add(this.dirLight);
    this.three.add(this.dirLight.target);

    this.grid = new THREE.GridHelper(60, 60, 0x64716e, 0x414e55);
    (this.grid.material as THREE.Material).opacity = 0.5;
    (this.grid.material as THREE.Material).transparent = true;
    this.three.add(this.grid);
  }

  /** Build the default scene content. */
  initDefault() {
    // A subtle ground plane to receive shadows.
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({ color: 0x283139, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    ground.receiveShadow = true;
    ground.userData.skipTracking = true;
    this.three.add(ground);
  }

  add(obj: SceneObject, name = "object"): void {
    obj.name = name;
    this.three.add(obj.root);
    this.objects.set(obj.id, obj);
  }

  remove(obj: SceneObject): void {
    this.three.remove(obj.root);
    this.objects.delete(obj.id);
    // dispose geometries/materials to free GPU memory (important on weak PCs)
    obj.root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as
        | THREE.Material
        | THREE.Material[]
        | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    if (obj.mixer) obj.mixer.stopAllAction();
    if (this.selectedId === obj.id) this.selectedId = null;
  }

  getObject(id: string): SceneObject | undefined {
    return this.objects.get(id);
  }

  allObjects(): SceneObject[] {
    return [...this.objects.values()];
  }

  /** Update animation mixers. */
  update(dt: number, _elapsed: number): void {
    for (const obj of this.objects.values()) {
      if (obj.mixer) obj.mixer.update(dt);
    }
  }

  select(id: string | null): void {
    this.selectedId = id;
  }

  getSelected(): SceneObject | undefined {
    return this.selectedId ? this.objects.get(this.selectedId) : undefined;
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }
}
