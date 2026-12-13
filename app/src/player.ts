import { FreeCamera, Scene, Vector3 } from "@babylonjs/core";
import type { Ground } from "./ground";

const EYE = 1.7; // eye height above the ground in metres
const FOV = (70 * Math.PI) / 180, FOV_DPV = (84 * Math.PI) / 180;

export type Motion = "Flying" | "Swimming" | "DPV" | "Walking";

/**
 * The first-person camera. In "fp" it flies freely; in "dive" it walks on land and swims where the water is deeper
 * than eye height. Mouse look uses pointer lock, with dragging as the fallback where the lock is refused (iframes).
 */
export class Player {
  readonly camera: FreeCamera;
  /** Eye position without the swim and walk bob. */
  readonly pos = new Vector3(0, 2, 0);
  yaw = 0;
  pitch = 0;
  fly = true;
  motion: Motion = "Flying";
  speed = 0;
  /** Ground under the eye, scaled by the exaggeration; null outside the data. */
  groundY: number | null = null;
  active = false;
  /** Called when the diver breathes out. */
  onExhale = () => {};
  /** Called after a jump, so the track on the mini map can break. */
  onJump = () => {};

  private keys: Record<string, boolean> = {};
  private swim = false;
  private phase = 0;
  private breath = 0;
  private bob = new Vector3();

  constructor(
    scene: Scene,
    private canvas: HTMLCanvasElement,
    private ground: Ground,
    /** Current vertical exaggeration. */
    private scale: () => number,
    onKey: (code: string) => void,
  ) {
    const cam = (this.camera = new FreeCamera("eye", this.pos.clone(), scene));
    cam.minZ = 0.3;
    cam.maxZ = 6000;
    cam.fov = FOV;
    cam.inputs.clear(); // movement and look are handled here

    canvas.addEventListener("click", () => {
      if (this.active && document.pointerLockElement !== canvas) canvas.requestPointerLock?.();
    });
    let drag = false, px = 0, py = 0;
    const look = (dx: number, dy: number) => {
      this.yaw += dx * 0.002;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + dy * 0.002));
    };
    canvas.addEventListener("pointerdown", (e) => { drag = true; px = e.clientX; py = e.clientY; });
    addEventListener("pointerup", () => (drag = false));
    addEventListener("pointermove", (e) => {
      if (!this.active) return;
      if (document.pointerLockElement === canvas) look(e.movementX, e.movementY);
      else if (drag) { look(e.clientX - px, e.clientY - py); px = e.clientX; py = e.clientY; }
    });
    addEventListener("keydown", (e) => {
      if (!this.active) return;
      this.keys[e.code] = true;
      // Space would scroll; Ctrl+A/S/D would select all, save or bookmark while descending
      if (e.code === "Space" || (e.ctrlKey && /^Key[ASD]$/.test(e.code))) e.preventDefault();
      if (!e.repeat) onKey(e.code);
    });
    addEventListener("keyup", (e) => (this.keys[e.code] = false));
  }

  setActive(on: boolean) {
    this.active = on;
    this.keys = {};
    if (!on && document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  /** Stand at a point (local east, north) looking along a compass heading, slightly downwards. */
  place(x: number, n: number, headingDeg: number) {
    const h = this.ground.height(x, n), y = h === null ? -3 : h * this.scale() + EYE;
    this.pos.set(x, y, n);
    this.yaw = (headingDeg * Math.PI) / 180;
    this.pitch = 0.217;
    this.onJump();
  }

  get headingDeg() {
    return ((((this.yaw * 180) / Math.PI) % 360) + 360) % 360;
  }

  update(dt: number) {
    const k = this.keys, P = this.pos, K = this.scale();
    const before = P.clone();
    const fast = k.ShiftLeft || k.ShiftRight, down = k.ControlLeft || k.ControlRight;
    const f = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0), r = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0), moving = f !== 0 || r !== 0;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw), cp = Math.cos(this.pitch);
    const dir = new Vector3(sy * cp, -Math.sin(this.pitch), cy * cp), right = new Vector3(cy, 0, -sy);
    const groundAt = () => { const h = this.ground.height(P.x, P.z); return h === null ? null : h * K; };
    let gy = groundAt(), dpv = false;

    if (this.fly) this.swim = false;
    else if (!this.swim && gy !== null && gy + EYE < 0) this.swim = true;
    else if (this.swim && gy !== null && gy + EYE > 0.2) this.swim = false;

    if (this.fly) {
      const v = (fast ? 500 : 40) * dt;
      P.addInPlace(dir.scale(f * v)).addInPlace(right.scale(r * v));
      if (k.Space) P.y += v;
      if (down) P.y -= v;
      gy = groundAt();
      if (gy !== null && P.y < gy + 1.5) P.y = gy + 1.5;
      this.bob.setAll(0);
    } else if (this.swim) {
      dpv = !!(fast && moving); // DPV scooter: steady thrust, no fin kick
      this.phase += dt * (moving && !dpv ? 5 : 1.2);
      const kick = dpv ? 1 : 0.7 + 0.3 * Math.sin(this.phase * 2), v = (dpv ? 14 : 2.2) * dt * (moving ? kick : 0);
      P.addInPlace(dir.scale(f * v)).addInPlace(right.scale(r * v));
      if (k.Space) P.y += 1.5 * dt;
      if (down) P.y -= 1.5 * dt;
      P.y = Math.min(-0.12, P.y);
      gy = groundAt();
      if (gy !== null) P.y = Math.max(gy + 0.6, P.y);
      right.scaleToRef(Math.sin(this.phase) * 0.05 * (moving && !dpv ? 1 : 0.3), this.bob);
      this.bob.y = Math.sin(this.phase * 0.5) * 0.04;
      this.breath -= dt;
      if (this.breath <= 0) { this.onExhale(); this.breath = fast ? 2.2 : 4; }
    } else {
      this.phase += dt * (moving ? (fast ? 14 : 9) : 0);
      const v = (fast ? 12 : 3) * dt;
      P.x += (sy * f + cy * r) * v;
      P.z += (cy * f - sy * r) * v;
      gy = groundAt();
      if (gy !== null) P.y += (gy + EYE - P.y) * Math.min(1, dt * 10);
      this.bob.set(0, moving ? Math.abs(Math.sin(this.phase)) * 0.05 : 0, 0);
      this.breath = 1;
    }

    this.groundY = gy;
    this.motion = this.fly ? "Flying" : this.swim ? (dpv ? "DPV" : "Swimming") : "Walking";
    this.speed += (Vector3.Distance(P, before) / Math.max(dt, 1e-3) - this.speed) * 0.15;
    const cam = this.camera, fov = dpv ? FOV_DPV : FOV;
    cam.fov += (fov - cam.fov) * Math.min(1, dt * 4);
    P.addToRef(this.bob, cam.position);
    cam.rotation.set(this.pitch, this.yaw, 0);
  }
}
