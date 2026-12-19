import { Color3, Color4, DynamicTexture, Effect, Engine, Mesh, MeshBuilder, ParticleSystem, Scene, ShaderMaterial, SpotLight, Vector3, type Camera } from "@babylonjs/core";

function sprite(scene: Scene, name: string, draw: (x: CanvasRenderingContext2D) => void): DynamicTexture {
  const t = new DynamicTexture(name, 64, scene, true);
  t.hasAlpha = true;
  draw(t.getContext() as CanvasRenderingContext2D);
  t.update(false);
  return t;
}

export interface DiveEffects {
  /** Torch on or off; the visible beam only shows in water. */
  setTorch(on: boolean, inWater: boolean): void;
  /** A burst of bubbles in front of the mask, rising to the surface. */
  exhale(eye: Vector3, dir: Vector3): void;
  /** Suspended particles follow the eye while it is under water. depth is in scene metres. */
  update(eye: Vector3, depth: number): void;
}

/** Decoration for the dive: torch, bubbles and suspended particles. */
export function createDiveEffects(scene: Scene, camera: Camera): DiveEffects {
  const speck = sprite(scene, "speck", (x) => {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.35, "rgba(255,255,255,.45)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  });
  const bubble = sprite(scene, "bubble", (x) => {
    let g = x.createRadialGradient(32, 32, 14, 32, 32, 30);
    g.addColorStop(0, "rgba(255,255,255,.06)"); g.addColorStop(0.8, "rgba(255,255,255,.35)"); g.addColorStop(0.93, "rgba(255,255,255,.95)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    g = x.createRadialGradient(22, 21, 0, 22, 21, 9);
    g.addColorStop(0, "rgba(255,255,255,.95)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  });

  // torch: a spot light held at the lower right of the view. A wide cutoff with a steep exponent fades the light spot
  // smoothly to nothing; a narrow cutoff would end it in a hard ring.
  const ANGLE = 0.33, HAND = new Vector3(0.28, -0.22, 0), BEAM = 22;
  const torch = new SpotLight("torch", HAND, Vector3.Forward(), 1.4, 18, scene);
  torch.parent = camera;
  torch.diffuse = new Color3(1, 0.94, 0.81);
  torch.specular = Color3.Black();
  torch.intensity = 5;
  torch.range = 60;
  torch.setEnabled(false);
  // visible beam: an open cone from the hand, added to the image; brightest along the axis near the torch, fading with
  // distance and towards the cone's silhouette, so it has no hard outline
  Effect.ShadersStore.torchBeamVertexShader = `precision highp float;
attribute vec3 position;attribute vec3 normal;uniform mat4 world;uniform mat4 worldViewProjection;
varying vec3 vW;varying vec3 vN;varying float vT;
void main(){vW=(world*vec4(position,1.)).xyz;vN=normalize(mat3(world)*normal);vT=.5+position.y/${BEAM.toFixed(1)};gl_Position=worldViewProjection*vec4(position,1.);}`;
  Effect.ShadersStore.torchBeamFragmentShader = `precision highp float;
uniform vec3 eye;uniform vec3 tint;varying vec3 vW;varying vec3 vN;varying float vT;
void main(){float face=abs(dot(normalize(vN),normalize(eye-vW)));
  float a=pow(face,3.)*pow(1.-clamp(vT,0.,1.),2.)*smoothstep(0.,.08,vT)*.16;
  gl_FragColor=vec4(tint*a,1.);}`;
  const glow = new ShaderMaterial("beam", scene, "torchBeam", { attributes: ["position", "normal"], uniforms: ["world", "worldViewProjection", "eye", "tint"], needAlphaBlending: true });
  glow.setColor3("tint", new Color3(1, 0.94, 0.81));
  glow.alphaMode = Engine.ALPHA_ADD;
  glow.disableDepthWrite = true;
  glow.backFaceCulling = false;
  glow.onBindObservable.add(() => glow.getEffect()?.setVector3("eye", camera.globalPosition));
  // the cylinder's wide end is its top (+y); tipped forward it points along the view, apex at the hand
  const beam = MeshBuilder.CreateCylinder("beam", { height: BEAM, diameterTop: 2 * Math.tan(ANGLE) * BEAM, diameterBottom: 0, tessellation: 36, cap: Mesh.NO_CAP }, scene);
  beam.material = glow;
  beam.parent = camera;
  beam.rotation.x = Math.PI / 2;
  beam.position.set(HAND.x, HAND.y, BEAM / 2);
  beam.isPickable = false;
  beam.setEnabled(false);

  // suspended particles in a 24 m box around the eye, so movement through the water is visible
  const snow = new ParticleSystem("snow", 1400, scene);
  const snowAt = (snow.emitter = new Vector3());
  snow.particleTexture = speck;
  snow.minEmitBox = new Vector3(-12, -12, -12);
  snow.maxEmitBox = new Vector3(12, 12, 12);
  snow.direction1 = new Vector3(-0.04, -0.03, -0.04);
  snow.direction2 = new Vector3(0.04, 0, 0.04);
  snow.minEmitPower = snow.maxEmitPower = 1;
  snow.minSize = 0.015; snow.maxSize = 0.06;
  snow.minLifeTime = 4; snow.maxLifeTime = 9;
  snow.emitRate = 170;
  snow.gravity = Vector3.Zero();
  snow.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  snow.addColorGradient(0, new Color4(0.87, 0.95, 1, 0));
  snow.addColorGradient(0.15, new Color4(0.87, 0.95, 1, 0.5));
  snow.addColorGradient(0.85, new Color4(0.87, 0.95, 1, 0.5));
  snow.addColorGradient(1, new Color4(0.87, 0.95, 1, 0));

  const bubbles = new ParticleSystem("bubbles", 240, scene);
  const mouth = (bubbles.emitter = new Vector3());
  bubbles.particleTexture = bubble;
  bubbles.minEmitBox = new Vector3(-0.17, -0.1, -0.17);
  bubbles.maxEmitBox = new Vector3(0.17, 0.1, 0.17);
  bubbles.direction1 = new Vector3(-0.12, 1, -0.12);
  bubbles.direction2 = new Vector3(0.12, 1, 0.12);
  bubbles.minEmitPower = 0.3; bubbles.maxEmitPower = 0.5;
  bubbles.minSize = 0.03; bubbles.maxSize = 0.11;
  bubbles.gravity = Vector3.Zero();
  bubbles.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  bubbles.color1 = bubbles.color2 = new Color4(0.87, 0.95, 1, 0.9);
  bubbles.colorDead = new Color4(0.87, 0.95, 1, 0.6);
  bubbles.emitRate = 0;
  bubbles.manualEmitCount = 0;
  bubbles.start();

  let snowing = false;
  return {
    setTorch(on, inWater) {
      torch.setEnabled(on);
      beam.setEnabled(on && inWater);
    },
    exhale(eye, dir) {
      mouth.set(eye.x + dir.x * 0.9, eye.y + dir.y * 0.9 - 0.35, eye.z + dir.z * 0.9);
      // shortcut: every bubble of a burst lives as long as the fastest one needs to reach the surface, so slower ones
      // fade a little below it; replace with a per-particle update if that ever shows
      bubbles.minLifeTime = bubbles.maxLifeTime = Math.min(30, Math.max(0.2, -mouth.y / 0.5));
      bubbles.manualEmitCount = 12;
    },
    update(eye, depth) {
      const under = depth > 0;
      if (under !== snowing) {
        snowing = under;
        if (under) snow.start();
        else { snow.stop(); snow.reset(); }
      }
      if (under) {
        snowAt.copyFrom(eye);
        snow.maxEmitBox.y = Math.min(12, depth - 0.3); // none above the surface
      }
    },
  };
}
