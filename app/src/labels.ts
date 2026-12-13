import { Matrix, Vector3, type Scene } from "@babylonjs/core";
import type { Lake } from "./data";
import type { Ground } from "./ground";

export type LabelKind = "place" | "dive" | "depth";

interface Label {
  el: HTMLDivElement;
  kind: LabelKind;
  x: number;
  n: number;
  /** Ground height at true scale and the lift above it in scene metres. */
  h: number;
  lift: number;
  shown: boolean;
}

/**
 * Names of places, dive spots and depth marks as HTML over the canvas: always the same size on screen and never
 * hidden behind terrain, so they can be read from any distance.
 */
export class Labels {
  private items: Label[] = [];
  private visible: Record<LabelKind, boolean> = { place: false, dive: true, depth: false };
  readonly diveSpots: { x: number; y: number }[];

  constructor(
    private host: HTMLElement,
    lake: Lake,
    ground: Ground,
  ) {
    const add = (kind: LabelKind, x: number, n: number, h: number, lift: number, html: (el: HTMLDivElement) => void) => {
      const el = document.createElement("div");
      el.className = kind === "depth" ? "dep" : "poi";
      el.style.display = "none";
      html(el);
      host.append(el);
      this.items.push({ el, kind, x, n, h, lift, shown: false });
    };
    for (const p of lake.pois)
      add(p.icon === "scuba-mask" ? "dive" : "place", p.x, p.y, ground.height(p.x, p.y) ?? 0, 2, (el) => {
        const img = document.createElement("img"), span = document.createElement("span");
        img.src = `${lake.base}icons/${p.icon}.svg`;
        img.alt = "";
        span.textContent = p.name;
        el.append(img, span);
      });
    this.diveSpots = lake.pois.filter((p) => p.icon === "scuba-mask");

    // depth marks along the contour lines, one every 1500 m of line
    const W = lake.info.water_level_nhn, EVERY = 1500;
    for (const c of lake.mesh.contours) {
      let acc = EVERY / 2, prev: number[] | null = null;
      for (const q of c.xy) {
        if (prev) {
          acc += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
          if (acc >= EVERY) {
            acc = 0;
            add("depth", q[0], q[1], c.h - W, 1, (el) => (el.textContent = `${(W - c.h).toFixed(0)} m`));
          }
        }
        prev = q;
      }
    }
  }

  show(kind: LabelKind, on: boolean) {
    this.visible[kind] = on;
  }

  /** Re-positions the labels for the active camera. exaggeration scales the ground heights. */
  update(scene: Scene, exaggeration: number) {
    const cam = scene.activeCamera!, w = this.host.clientWidth, h = this.host.clientHeight;
    const viewport = cam.viewport.toGlobal(w, h), transform = scene.getTransformMatrix(), id = Matrix.IdentityReadOnly;
    const eye = cam.globalPosition, fwd = cam.getDirection(Vector3.Forward()), p = new Vector3(), s = new Vector3();
    for (const l of this.items) {
      let on = this.visible[l.kind];
      if (on) {
        p.set(l.x, l.h * exaggeration + l.lift, l.n);
        on = (p.x - eye.x) * fwd.x + (p.y - eye.y) * fwd.y + (p.z - eye.z) * fwd.z > cam.minZ;
        if (on) {
          Vector3.ProjectToRef(p, id, transform, viewport, s);
          on = s.x > -200 && s.x < w + 50 && s.y > -20 && s.y < h + 20;
          if (on) l.el.style.transform = l.kind === "depth" ? `translate(${s.x}px,${s.y}px) translate(-50%,-50%)` : `translate(${s.x - 9}px,${s.y}px) translateY(-50%)`;
        }
      }
      if (on !== l.shown) {
        l.shown = on;
        l.el.style.display = on ? "" : "none";
      }
    }
  }
}
