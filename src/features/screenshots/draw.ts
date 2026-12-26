// The screenshot editor's marks and how they're drawn. Everything is kept in the picture's own
// pixels, so what's saved has the full size whatever the size on screen.

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Tool = "crop" | "pen" | "arrow" | "box" | "hide";
export type Mark =
  | { tool: "crop"; rect: Rect }
  | { tool: "hide"; rect: Rect }
  | { tool: "box"; rect: Rect; color: string; width: number }
  | { tool: "arrow"; from: Point; to: Point; color: string; width: number }
  | { tool: "pen"; points: Point[]; color: string; width: number };

export const rectOf = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

/** The part of the picture that's left: the last crop, or all of it. */
export function viewOf(marks: Mark[], width: number, height: number): Rect {
  return marks.reduce((view, m) => (m.tool === "crop" ? m.rect : view), { x: 0, y: 0, w: width, h: height });
}

/** A crop on whole pixels, so its edges aren't blurred. */
export const whole = (r: Rect): Rect => {
  const x = Math.round(r.x), y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
};

/** Covers a part with blocks in shades of its average colour. Ordinary pixelation can be worked back
    to the text under it; here nothing but that one colour is left of what was there. */
function hide(ctx: CanvasRenderingContext2D, img: HTMLImageElement, rect: Rect) {
  const r = whole(rect);
  const dot = document.createElement("canvas");
  dot.width = dot.height = 1;
  const d = dot.getContext("2d")!;
  d.imageSmoothingQuality = "high";
  d.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, 1, 1);
  const color = d.getImageData(0, 0, 1, 1).data;
  const block = Math.max(10, Math.round(Math.max(img.naturalWidth, img.naturalHeight) / 90));
  for (let y = 0; y * block < r.h; y++)
    for (let x = 0; x * block < r.w; x++) {
      // The same shade every time it's drawn.
      const noise = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      const shade = (noise - Math.floor(noise) - 0.5) * 44;
      ctx.fillStyle = `rgb(${[color[0], color[1], color[2]].map((c) => Math.round(Math.min(255, Math.max(0, c + shade)))).join(" ")})`;
      ctx.fillRect(r.x + x * block, r.y + y * block, Math.min(block, r.w - x * block), Math.min(block, r.h - y * block));
    }
}

function draw(ctx: CanvasRenderingContext2D, img: HTMLImageElement, m: Mark) {
  if (m.tool === "crop") return;
  if (m.tool === "hide") return hide(ctx, img, m.rect);
  ctx.strokeStyle = ctx.fillStyle = m.color;
  ctx.lineWidth = m.width;
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  if (m.tool === "box") {
    ctx.roundRect(m.rect.x, m.rect.y, m.rect.w, m.rect.h, m.width * 1.5);
    ctx.stroke();
  } else if (m.tool === "pen") {
    const [first, ...rest] = m.points;
    ctx.moveTo(first.x, first.y);
    // A dot for a single click.
    if (!rest.length) ctx.lineTo(first.x + 0.01, first.y);
    rest.forEach((p, i) => {
      const next = rest[i + 1];
      if (next) ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
  } else {
    const angle = Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x);
    const long = Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y);
    const head = Math.min(m.width * 4.5, long * 0.6);
    const back = { x: m.to.x - Math.cos(angle) * head * 0.8, y: m.to.y - Math.sin(angle) * head * 0.8 };
    ctx.moveTo(m.from.x, m.from.y);
    ctx.lineTo(back.x, back.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(m.to.x, m.to.y);
    for (const side of [-0.45, 0.45]) ctx.lineTo(m.to.x - Math.cos(angle + side) * head, m.to.y - Math.sin(angle + side) * head);
    ctx.closePath();
    ctx.fill();
  }
}

/** Draws the picture with its marks, showing `view` over the whole canvas. */
export function render(canvas: HTMLCanvasElement, img: HTMLImageElement, marks: Mark[], view: Rect) {
  const ctx = canvas.getContext("2d")!;
  const scale = canvas.width / view.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, canvas.height / view.h, -view.x * scale, -view.y * (canvas.height / view.h));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0);
  marks.forEach((m) => draw(ctx, img, m));
}

/** The finished picture as a PNG, at full size. */
export function toPng(img: HTMLImageElement, marks: Mark[]) {
  const view = viewOf(marks, img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = view.w;
  canvas.height = view.h;
  render(canvas, img, marks, view);
  return new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error("The picture is too big to edit."))), "image/png"));
}
