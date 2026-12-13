import { DirectionalLight, MeshBuilder, Scene, ShadowGenerator, TransformNode, Vector3, type AbstractMesh, type Mesh } from "@babylonjs/core";

/** Layer no camera draws; the shadow map draws its casters regardless of layer. */
const SHADOW_ONLY = 0x10000000;

export interface DiverShadow {
  /** The body's meshes, so other passes (light shafts, mirror) can leave them out. */
  meshes: Mesh[];
  /**
   * Places the body behind the eye and turns the shadow on when enough sun reaches it. upright: walking on land,
   * otherwise lying flat like a swimming diver. daylight is the fraction of sunlight left at the eye (1 above water).
   */
  update(on: boolean, eye: Vector3, yaw: number, upright: boolean, daylight: number, dt: number): void;
}

/**
 * The player's shadow: a diver-shaped body (head, torso, tank, fins) that no camera renders but the sun's shadow map
 * does. The shadow map covers only a few metres around the body, so it stays sharp and cheap in a 20 km scene.
 */
export function createDiverShadow(scene: Scene, sun: DirectionalLight, sunDir: Vector3, receivers: AbstractMesh[]): DiverShadow {
  // built lying along +z with the eye at the origin: the body trails behind and a little below it
  const body = new TransformNode("diver", scene);
  const part = (m: Mesh, x: number, y: number, z: number) => {
    m.parent = body;
    m.position.set(x, y, z);
    m.layerMask = SHADOW_ONLY;
    m.isPickable = false;
    return m;
  };
  const meshes = [
    part(MeshBuilder.CreateSphere("diver-head", { diameter: 0.24, segments: 8 }, scene), 0, -0.12, -0.05),
    part(MeshBuilder.CreateCapsule("diver-torso", { height: 1.25, radius: 0.2, orientation: Vector3.Forward() }, scene), 0, -0.2, -0.85),
    part(MeshBuilder.CreateCylinder("diver-tank", { height: 0.65, diameter: 0.18, tessellation: 10 }, scene), 0, -0.02, -0.6),
    part(MeshBuilder.CreateBox("diver-fin-l", { width: 0.18, height: 0.03, depth: 0.55 }, scene), -0.13, -0.22, -1.75),
    part(MeshBuilder.CreateBox("diver-fin-r", { width: 0.18, height: 0.03, depth: 0.55 }, scene), 0.13, -0.22, -1.75),
  ];
  meshes[2].rotation.x = Math.PI / 2; // tank along the back

  const gen = new ShadowGenerator(1024, sun);
  gen.useBlurExponentialShadowMap = true; // soft edges, as light scattered in water would give
  gen.blurKernel = 16;
  gen.depthScale = 60;
  for (const m of meshes) gen.addShadowCaster(m, false);
  for (const r of receivers) r.receiveShadows = true;
  // a fixed box around the body: 8 m across, from 25 m sunwards of it to 80 m beyond (the bed up to ~50 m below)
  sun.autoUpdateExtends = false;
  sun.shadowFrustumSize = 8;
  sun.shadowMinZ = 1;
  sun.shadowMaxZ = 105;
  sun.shadowEnabled = false;

  let lean = 0; // 0 lying, 1 upright
  return {
    meshes,
    update(on, eye, yaw, upright, daylight, dt) {
      // fades out between 40 % and 20 % of daylight left (about 25 to 45 m deep)
      const strength = on ? Math.min(1, Math.max(0, (daylight - 0.2) / 0.2)) : 0;
      sun.shadowEnabled = strength > 0;
      if (!strength) return;
      lean += ((upright ? 1 : 0) - lean) * Math.min(1, dt * 4);
      body.position.copyFrom(eye);
      body.rotation.set((-Math.PI / 2) * lean, yaw, 0);
      sun.position.copyFrom(eye).addInPlace(sunDir.scale(25));
      gen.setDarkness(1 - 0.55 * strength); // 0 would be black; the sky light still fills it in
    },
  };
}
