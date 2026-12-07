import * as THREE from "three";
import type { Scene } from "./Scene";

export interface PhysicsBody {
  velocity: THREE.Vector3;
  dynamic: boolean;
  onGround: boolean;
  /** Height of the lowest point above the ground (radius offset). */
  radius?: number;
}

/**
 * Minimal physics: gravity + collision with the terrain surface and the ground
 * plane. No external dependency — just enough for games (jumping, falling,
 * walking on terrain). Dynamic bodies are registered per SceneObject id.
 */
export class Physics {
  private bodies = new Map<string, PhysicsBody>();
  private gravity = -15;
  private terrain: ((x: number, z: number) => number) | null = null;

  /** Provide a terrain height sampler so objects rest on terrain. */
  setTerrain(sample: (x: number, z: number) => number): void {
    this.terrain = sample;
  }

  clearTerrain(): void {
    this.terrain = null;
  }

  register(id: string, radius = 0.5): PhysicsBody {
    const body: PhysicsBody = {
      velocity: new THREE.Vector3(),
      dynamic: true,
      onGround: false,
      radius,
    };
    this.bodies.set(id, body);
    return body;
  }

  unregister(id: string): void {
    this.bodies.delete(id);
  }

  clear(): void {
    this.bodies.clear();
  }

  /** Apply a jump impulse along the up vector. */
  jump(id: string, force = 8): boolean {
    const body = this.bodies.get(id);
    if (!body || !body.onGround) return false;
    body.velocity.y = force;
    body.onGround = false;
    return true;
  }

  /** Apply an impulse (e.g. from input). */
  impulse(id: string, vx: number, vy: number, vz: number): void {
    const body = this.bodies.get(id);
    if (body) body.velocity.add(new THREE.Vector3(vx, vy, vz));
  }

  /** Move a body's object with gravity and ground collision integrated. */
  step(scene: Scene, dt: number): void {
    for (const [id, body] of this.bodies) {
      if (!body.dynamic) continue;
      const obj = scene.getObject(id);
      if (!obj) continue;

      // gravity
      body.velocity.y += this.gravity * dt;

      // integrate
      const pos = obj.root.position;
      pos.x += body.velocity.x * dt;
      pos.z += body.velocity.z * dt;
      pos.y += body.velocity.y * dt;

      // ground height
      const ground = this.terrain ? this.terrain(pos.x, pos.z) : 0;
      const minY = ground + (body.radius ?? 0);

      if (pos.y <= minY) {
        pos.y = minY;
        if (body.velocity.y < 0) body.velocity.y = 0;
        body.onGround = true;
        // friction on ground
        body.velocity.x *= 0.85;
        body.velocity.z *= 0.85;
      } else {
        body.onGround = false;
      }
    }
  }

  isOnGround(id: string): boolean {
    return this.bodies.get(id)?.onGround ?? false;
  }
}
