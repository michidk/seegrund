import type { LakeMesh } from "./data";
import type { Ground } from "./ground";

/** North-up map of the whole lake with shoreline, contour lines, the track swum so far and the heading.
 * A click calls teleport with the point clicked. */
export class MiniMap {
  /** Points as [east, north]; null marks a jump, where the line breaks. */
  private track: (number[] | null)[] = [];
  private ctx: CanvasRenderingContext2D;
  private boxes: number[][];
  /** Set when the map should be redrawn at once (after a teleport). */
  dirty = true;
  /** Called with the point clicked, in local metres. */
  teleport: ((x: number, n: number) => void) | null = null;
  private view = [0, 0, 1];

  constructor(
    private canvas: HTMLCanvasElement,
    private label: HTMLElement,
    private lake: LakeMesh,
    private ground: Ground,
  ) {
    this.ctx = canvas.getContext("2d")!;
    canvas.onclick = (e) => {
      const r = canvas.getBoundingClientRect(), [cx, cn, k] = this.view, S = canvas.width;
      this.teleport?.(cx + (((e.clientX - r.left) / r.width) * S - S / 2) / k, cn - (((e.clientY - r.top) / r.height) * S - S / 2) / k);
      this.dirty = true;
    };
    this.boxes = lake.contours.map((c) => {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const q of c.xy) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }
      return b;
    });
  }

  breakTrack() {
    this.track.push(null);
  }

  /** Adds the position to the track once it has moved 2 m, then redraws. */
  draw(x: number, n: number, headingDeg: number) {
    const last = this.track[this.track.length - 1];
    if (!last || Math.hypot(x - last[0], n - last[1]) > 2) {
      this.track.push([x, n]);
      if (this.track.length > 5000) this.track.shift();
    }
    this.dirty = false;
    const g = this.ctx, S = this.canvas.width, D = this.lake, { min, max } = this.ground;
    const span = Math.max(max[0] - min[0], max[1] - min[1]) * 1.12, k = S / span, half = span / 2;
    const cx = (min[0] + max[0]) / 2, cn = (min[1] + max[1]) / 2;
    this.view = [cx, cn, k];
    const X = (e: number) => (e - cx) * k + S / 2, Y = (nn: number) => (cn - nn) * k + S / 2;
    const path = (pts: number[][], close = false) => {
      pts.forEach((q, i) => (i ? g.lineTo(X(q[0]), Y(q[1])) : g.moveTo(X(q[0]), Y(q[1]))));
      if (close) g.closePath();
    };
    g.fillStyle = "#17301f";
    g.fillRect(0, 0, S, S);
    g.beginPath();
    for (const ring of [D.shore, ...(D.islands || [])]) path(ring, true);
    g.fillStyle = "#13506f";
    g.fill("evenodd");
    g.beginPath();
    D.contours.forEach((c, i) => {
      const b = this.boxes[i];
      if (b[2] > cx - half && b[0] < cx + half && b[3] > cn - half && b[1] < cn + half) path(c.xy);
    });
    g.strokeStyle = "rgba(191,230,255,.4)";
    g.lineWidth = 1;
    g.stroke();
    g.beginPath();
    let pen = false;
    for (const t of this.track) {
      if (!t) { pen = false; continue; }
      if (pen) g.lineTo(X(t[0]), Y(t[1]));
      else g.moveTo(X(t[0]), Y(t[1]));
      pen = true;
    }
    g.strokeStyle = "#ffd166";
    g.lineWidth = 3;
    g.lineJoin = "round";
    g.stroke();
    g.save();
    g.translate(X(x), Y(n));
    g.rotate((headingDeg * Math.PI) / 180);
    g.beginPath();
    g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10);
    g.closePath();
    g.fillStyle = "#fff";
    g.strokeStyle = "#04202c";
    g.lineWidth = 2;
    g.fill();
    g.stroke();
    g.restore();
    this.label.textContent = span >= 1000 ? `${(span / 1000).toFixed(span < 10000 ? 1 : 0)} km wide` : `${span} m wide`;
  }
}
