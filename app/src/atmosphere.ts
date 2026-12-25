import {
  Color3, Color4, DefaultRenderingPipeline, DirectionalLight, HemisphericLight, ImageProcessingConfiguration, MeshBuilder, Scene,
  StandardMaterial, Texture, Vector3, VolumetricLightScatteringPostProcess, type Camera, type Mesh,
} from "@babylonjs/core";
import { QUALITY } from "./quality";
import { SkyMaterial } from "@babylonjs/materials";

const SHALLOW = Color3.FromHexString("#22706f"), DEEP = Color3.FromHexString("#020a14"), AIR = Color3.FromHexString("#ccdff0");
const MAP_BACKGROUND = Color3.FromHexString("#0e1420");

export interface Atmosphere {
  sunDir: Vector3;
  sun: DirectionalLight;
  /** Fraction of sunlight left at the eye after the last update (1 above water). */
  daylight: number;
  sky: Mesh;
  fogColor: Color3;
  /** Light shafts ignore these meshes (the water surface would otherwise block the sun). */
  transparentToSun(mesh: Mesh): void;
  /**
   * Sets light, fog, sky and lens effects for the camera's situation. depth is the true depth of the eye in metres
   * (0 above water), visibility the user's factor on the underwater view distance. Returns the fog density.
   */
  update(view: "orbit" | "fp" | "dive", camera: Camera, depth: number, visibility: number): number;
}

/** Sky, sun, fog and the post-processing chain. All of it is decoration; none of it is data. */
export function createAtmosphere(scene: Scene, mapCamera: Camera, eyeCamera: Camera): Atmosphere {
  const sunDir = new Vector3(0.6, 0.6, -0.3).normalize();

  // created first and without depth writes, so it is drawn behind everything
  const sky = MeshBuilder.CreateBox("sky", { size: 1000 }, scene);
  const skyMat = new SkyMaterial("sky", scene);
  skyMat.backFaceCulling = false;
  skyMat.disableDepthWrite = true;
  skyMat.useSunPosition = true;
  skyMat.sunPosition = sunDir.scale(1000);
  skyMat.turbidity = 6;
  skyMat.rayleigh = 1.2;
  skyMat.mieCoefficient = 0.004;
  skyMat.mieDirectionalG = 0.82;
  skyMat.rawHdrOutput = true; // linear, like everything else that goes into the tone mapper
  skyMat.luminance = 0.13;
  skyMat.fogEnabled = false;
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.isPickable = false;

  const hemi = new HemisphericLight("skylight", Vector3.Up(), scene);
  hemi.diffuse = new Color3(0.9, 0.95, 1);
  hemi.groundColor = new Color3(0.36, 0.38, 0.34);
  hemi.specular = Color3.Black();
  const sun = new DirectionalLight("sun", sunDir.negate(), scene);
  sun.diffuse = new Color3(1, 0.96, 0.88);

  scene.fogMode = Scene.FOGMODE_EXP2;
  const fogColor = (scene.fogColor = AIR.clone());

  const pipeline = new DefaultRenderingPipeline("pipeline", true, scene, [mapCamera, eyeCamera]);
  pipeline.samples = QUALITY.msaa;
  pipeline.fxaaEnabled = true;
  pipeline.bloomEnabled = QUALITY.bloom;
  pipeline.bloomThreshold = 0.8;
  pipeline.bloomWeight = 0.3;
  pipeline.bloomKernel = 64;
  pipeline.bloomScale = 0.5;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipeline.imageProcessing.exposure = 1.4;
  pipeline.imageProcessing.contrast = 1.1;
  pipeline.grain.animated = true;
  pipeline.grain.intensity = 5;
  pipeline.chromaticAberration.aberrationAmount = 14;

  // Light shafts under water: the sun as a bright disc beyond the surface, smeared towards the eye wherever the bed
  // does not block it. Only switched on below the surface, where the land is not drawn and the pass is cheap.
  const disc = MeshBuilder.CreateDisc("sun-disc", { radius: 1, tessellation: 24 }, scene);
  const discMat = new StandardMaterial("sun-disc", scene);
  const SUN = new Color3(1, 0.97, 0.85);
  discMat.emissiveColor = SUN.clone();
  discMat.disableLighting = true;
  discMat.fogEnabled = false;
  disc.material = discMat;
  disc.billboardMode = 7;
  disc.isPickable = false;
  const shafts = new VolumetricLightScatteringPostProcess("shafts", 0.5, eyeCamera, disc, 64, Texture.BILINEAR_SAMPLINGMODE, scene.getEngine(), false, scene);
  shafts.exposure = 0.22;
  shafts.decay = 0.965;
  shafts.weight = 0.5;
  shafts.density = 0.9;
  const shaftPass = shafts.getPass();
  let shaftsOn = true, lensUnder = false;
  const setShafts = (on: boolean) => {
    if (on === shaftsOn) return;
    shaftsOn = on;
    disc.setEnabled(on);
    const targets = scene.customRenderTargets, i = targets.indexOf(shaftPass);
    if (on) {
      eyeCamera.attachPostProcess(shafts);
      if (i < 0) targets.push(shaftPass);
    } else {
      eyeCamera.detachPostProcess(shafts);
      if (i >= 0) targets.splice(i, 1);
    }
  };
  setShafts(false);

  const self: Atmosphere = {
    sunDir, sun, sky, fogColor, daylight: 1,
    transparentToSun: (mesh) => void shafts.excludedMeshes.push(mesh),
    update(view, camera, depth, visibility) {
      const map = view === "orbit", under = depth > 0;
      const dark = under && view === "dive" ? depth : 0; // the free camera stays lit at any depth; only the dive darkens
      const daylight = (self.daylight = Math.max(0.12, Math.exp(-dark / 28)));
      if (under) Color3.LerpToRef(SHALLOW, DEEP, Math.min(1, dark / 60), fogColor);
      else fogColor.copyFrom(map ? MAP_BACKGROUND : AIR);
      const density = map ? 0 : under ? (0.012 + 0.02 * (1 - daylight)) / visibility : 0.00012;
      scene.fogDensity = density;
      const lin = fogColor.toLinearSpace();
      scene.clearColor = new Color4(lin.r, lin.g, lin.b, 1); // the far plane is pulled in under water; it must vanish into the fog
      sky.setEnabled(!map && !under);
      hemi.intensity = (map ? 0.75 : 0.7) * daylight;
      sun.intensity = (map ? 1.1 : 1.5) * daylight;
      if (under !== lensUnder) {
        lensUnder = under;
        pipeline.grainEnabled = pipeline.chromaticAberrationEnabled = under;
      }
      setShafts(under && !map);
      if (shaftsOn) {
        const d = camera.maxZ * 0.8;
        disc.position.copyFrom(camera.position).addInPlace(sunDir.scale(d));
        disc.scaling.setAll(d * 0.07);
        shafts.weight = 0.5 * daylight;
        // the disc is drawn in the view as well: a sun seen through a few metres of water, gone in the deep
        // and redder light is filtered out first, as on the bed
        const k = daylight ** 4;
        discMat.emissiveColor.set(SUN.r * k * Math.exp(-0.27 * depth), SUN.g * k * Math.exp(-0.035 * depth), SUN.b * k);
      }
      return density;
    },
  };
  return self;
}
