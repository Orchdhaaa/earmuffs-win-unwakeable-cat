// World's Worst Alarm Clock: Wake the Cat
// A tiny alarm clock deploys every weapon it owns -- ringing bells, a
// megaphone, a crash cymbal -- against one enormous orange cat who has
// simply put on earmuffs and gone back to sleep.
// Drawn procedurally at 2x and box-downsampled. No assets, no network.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const W = 1024, H = 1024, SS = 2;
const SW = W * SS, SH = H * SS;
const buf = new Uint8Array(SW * SH * 3);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16),
];
const INK = hex("#182740");
const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

function px(x: number, y: number, c: RGB) {
  if (x < 0 || y < 0 || x >= SW || y >= SH) return;
  const i = (y * SW + x) * 3;
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
}

// --- primitives (all coordinates in 1024-space, scaled internally) ---
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const R = Math.max(rx, ry);
  const x0 = Math.floor((cx - R) * SS), x1 = Math.ceil((cx + R) * SS);
  const y0 = Math.floor((cy - R) * SS), y1 = Math.ceil((cy + R) * SS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x / SS - cx, dy = y / SS - cy;
    const u = (dx * cos + dy * sin) / rx, v = (-dx * sin + dy * cos) / ry;
    if (u * u + v * v <= 1) px(x, y, c);
  }
}
function ellipseRing(cx: number, cy: number, rx: number, ry: number, w: number, c: RGB, rot = 0) {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const R = Math.max(rx, ry) + w;
  const x0 = Math.floor((cx - R) * SS), x1 = Math.ceil((cx + R) * SS);
  const y0 = Math.floor((cy - R) * SS), y1 = Math.ceil((cy + R) * SS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x / SS - cx, dy = y / SS - cy;
    const u = (dx * cos + dy * sin), v = (-dx * sin + dy * cos);
    const outer = (u / (rx + w / 2)) ** 2 + (v / (ry + w / 2)) ** 2;
    const inner = (u / Math.max(1, rx - w / 2)) ** 2 + (v / Math.max(1, ry - w / 2)) ** 2;
    if (outer <= 1 && inner >= 1) px(x, y, c);
  }
}
const circle = (cx: number, cy: number, r: number, c: RGB) => ellipse(cx, cy, r, r, c);

function capsule(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB) {
  const r = w / 2;
  const x0 = Math.floor((Math.min(x1, x2) - r) * SS), xa = Math.ceil((Math.max(x1, x2) + r) * SS);
  const y0 = Math.floor((Math.min(y1, y2) - r) * SS), ya = Math.ceil((Math.max(y1, y2) + r) * SS);
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy || 1;
  for (let y = y0; y <= ya; y++) for (let x = x0; x <= xa; x++) {
    const pxv = x / SS, pyv = y / SS;
    let t = ((pxv - x1) * dx + (pyv - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const ex = pxv - (x1 + t * dx), ey = pyv - (y1 + t * dy);
    if (ex * ex + ey * ey <= r * r) px(x, y, c);
  }
}
function poly(pts: [number, number][], c: RGB) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.floor(Math.min(...xs) * SS), x1 = Math.ceil(Math.max(...xs) * SS);
  const y0 = Math.floor(Math.min(...ys) * SS), y1 = Math.ceil(Math.max(...ys) * SS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const pxv = x / SS, pyv = y / SS;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > pyv) !== (yj > pyv) && pxv < ((xj - xi) * (pyv - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    if (inside) px(x, y, c);
  }
}
function polyOutline(pts: [number, number][], w: number, c: RGB) {
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    capsule(a[0], a[1], b[0], b[1], w, c);
  }
}
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, w: number, c: RGB) {
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * Math.max(rx, ry) / 3));
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * (i / steps);
    const p: [number, number] = [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
    if (prev) capsule(prev[0], prev[1], p[0], p[1], w, c);
    prev = p;
  }
}
function bez(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], w: number, c: RGB) {
  let prev = p0;
  for (let i = 1; i <= 40; i++) {
    const t = i / 40, u = 1 - t;
    const p: [number, number] = [
      u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
      u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1],
    ];
    capsule(prev[0], prev[1], p[0], p[1], w, c);
    prev = p;
  }
}
function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB) {
  for (let yy = Math.floor(y * SS); yy <= Math.ceil((y + h) * SS); yy++)
    for (let xx = Math.floor(x * SS); xx <= Math.ceil((x + w) * SS); xx++) {
      const pxv = xx / SS, pyv = yy / SS;
      const qx = Math.max(x + r, Math.min(x + w - r, pxv));
      const qy = Math.max(y + r, Math.min(y + h - r, pyv));
      if ((pxv - qx) ** 2 + (pyv - qy) ** 2 <= r * r) px(xx, yy, c);
    }
}
// outlined ellipse: ink shell, then fill, optional top-light
function oEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0, lw = 7) {
  ellipse(cx, cy, rx + lw / 2, ry + lw / 2, INK, rot);
  ellipse(cx, cy, rx, ry, c, rot);
}
function drop(x: number, y: number, s: number, c: RGB, rot = 0) {
  // teardrop: circle + tapered tip
  const tip: [number, number] = [x + Math.sin(rot) * s * 1.7, y - Math.cos(rot) * s * 1.7];
  poly([[x - s * 0.72, y], [x + s * 0.72, y], tip], c);
  circle(x, y, s * 0.78, c);
}

// ============================ scene ============================
const ORANGE = hex("#f59a3c"), ORANGE_D = hex("#dd7a24"), CREAM = hex("#ffe9c9");
const RED = hex("#e8443a"), RED_D = hex("#c22e28"), GOLD = hex("#ffc94d");
const TEAL = hex("#2ec4b6"), PINK = hex("#ff8fab");

// night wall gradient + floor
for (let y = 0; y < SH; y++) {
  const t = y / SH;
  const c = t < 0.78
    ? mix(hex("#16294a"), hex("#2b4a73"), t / 0.78)
    : mix(hex("#3d2c4e"), hex("#2a1e38"), (t - 0.78) / 0.22);
  for (let x = 0; x < SW; x++) px(x, y, c);
}
// stars (deterministic scatter)
let seed = 1234567;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let i = 0; i < 90; i++) {
  const x = rnd() * 1024, y = rnd() * 620, r = 1.5 + rnd() * 2.6;
  circle(x, y, r, mix(hex("#2b4a73"), hex("#ffe9a8"), 0.35 + rnd() * 0.6));
}
// crescent moon, top-left corner
circle(96, 104, 52, hex("#ffe9a8"));
circle(122, 88, 46, hex("#1b3054"));
// warm pool of light behind the pair
ellipse(520, 590, 480, 360, hex("#35557e"));
ellipse(520, 590, 400, 300, hex("#3d6191"));
// rug
oEllipse(540, 888, 468, 104, hex("#b84a5e"), 0, 8);
ellipse(540, 888, 392, 78, hex("#cf5f72"));
ellipse(540, 888, 300, 54, hex("#e07a87"));

// ---------- the cat (drawn first, clock in front-left) ----------
// tail curling along the rug toward the clock, striped
bez([905, 800], [860, 905], [640, 930], [470, 905], 56, INK);
bez([905, 800], [860, 905], [640, 930], [470, 905], 44, ORANGE);
for (const [tx, ty, a] of [[800, 878, 0.5], [712, 902, 0.25], [618, 912, 0.05], [528, 908, -0.15]] as const)
  capsule(tx, ty - 20, tx + Math.sin(a) * 8, ty + 20, 13, ORANGE_D);
oEllipse(468, 904, 30, 24, CREAM, -0.15); // tail tip

// pillow under the head
rrect(648, 528, 348, 150, 62, INK);
rrect(656, 536, 332, 134, 56, hex("#8d7fc9"));
rrect(656, 536, 332, 60, 56, hex("#a394dd"));

// body: one huge loaf
oEllipse(652, 668, 322, 202, ORANGE, 0, 9);
ellipse(652, 600, 300, 150, hex("#f7a94f")); // top light
// back stripes
for (const [sx, sy, len] of [[470, 540, 64], [560, 505, 78], [660, 492, 84], [762, 505, 74], [852, 545, 60]] as const)
  arc(sx, sy + len, 34, len, Math.PI * 1.15, Math.PI * 1.85, 15, ORANGE_D);
// belly
ellipse(618, 736, 214, 126, CREAM);
ellipse(618, 712, 190, 104, hex("#fff3dc"));
// hind paw stretched out in front, toes up
oEllipse(856, 824, 104, 52, ORANGE, -0.12, 8);
ellipse(890, 818, 62, 38, CREAM, -0.12);
for (const tx of [852, 884, 916]) capsule(tx, 792, tx + 4, 818, 6, INK);
// front paw draped over the belly, utterly relaxed
bez([520, 640], [500, 740], [560, 800], [650, 806], 66, INK);
bez([520, 640], [500, 740], [560, 800], [650, 806], 54, ORANGE);
oEllipse(668, 804, 52, 40, CREAM, 0.1);
for (const tx of [646, 674, 702]) capsule(tx, 778, tx + 2, 802, 6, INK);

// ears (behind earmuff band)
for (const s of [-1, 1]) {
  const ex = 768 + s * 118;
  const ear: [number, number][] = [[ex - 58, 356], [ex + s * 30, 196], [ex + 74, 330]];
  poly(ear, INK);
  poly([[ex - 44, 344], [ex + s * 26, 222], [ex + 58, 326]], ORANGE);
  poly([[ex - 22, 330], [ex + s * 22, 252], [ex + 38, 318]], PINK);
}
// head
oEllipse(768, 448, 186, 168, ORANGE, 0, 9);
ellipse(768, 392, 160, 116, hex("#f7a94f"));
// forehead stripes
for (const dx of [-52, 0, 52])
  arc(768 + dx, 356, 20, 44, Math.PI * 1.12, Math.PI * 1.88, 12, ORANGE_D);
// muzzle + cheeks
ellipse(768, 528, 108, 72, CREAM);
ellipse(648, 512, 40, 26, hex("#ffb3a0"));
ellipse(888, 512, 40, 26, hex("#ffb3a0"));
// closed, blissful eyes (happy downward curves) + lashes
for (const s of [-1, 1]) {
  const ex = 768 + s * 84;
  bez([ex - 42, 448], [ex - 16, 482], [ex + 16, 482], [ex + 42, 448], 13, INK);
  capsule(ex + s * 40, 450, ex + s * 58, 438, 8, INK);
}
// nose + tiny contented mouth
poly([[748, 502], [788, 502], [768, 526]], INK);
poly([[754, 505], [782, 505], [768, 521]], hex("#e85d75"));
bez([768, 526], [752, 544], [734, 544], [726, 532], 8, INK);
bez([768, 526], [784, 544], [802, 544], [810, 532], 8, INK);
// whiskers, drooping with sleep
for (const s of [-1, 1]) for (const dy of [-16, 4, 24]) {
  const reach = s < 0 ? 0.52 : 1;
  bez([768 + s * 74, 516 + dy], [768 + s * 140 * reach, 512 + dy * 1.5],
      [768 + s * 186 * reach, 528 + dy * 1.7], [768 + s * 214 * reach, 556 + dy * 1.9], 6, hex("#fff6e6"));
}
// sleep bubbles drifting from the nose
for (const [bx, by, br] of [[738, 458, 11], [714, 412, 16], [682, 356, 23]] as const) {
  ellipseRing(bx, by, br, br, 5, hex("#bfe3ff"));
  circle(bx - br * 0.35, by - br * 0.35, br * 0.22, hex("#eaf7ff"));
}

// earmuffs: the whole joke. Band over the head, fat pads on both ears.
arc(768, 448, 196, 196, Math.PI * 1.06, Math.PI * 1.94, 30, INK);
arc(768, 448, 196, 196, Math.PI * 1.06, Math.PI * 1.94, 20, TEAL);
for (const s of [-1, 1]) {
  const ex = 768 + s * 192;
  oEllipse(ex, 452, 52, 84, TEAL, s * 0.06, 9);
  ellipse(ex, 452, 34, 62, hex("#5fd8cb"), s * 0.06);
  ellipse(ex, 452, 18, 40, PINK, s * 0.06);
}

// ---------- the clock, mid-meltdown ----------
const CX = 252, CY = 574, CR = 148;
// skidding dust puffs
for (const [dx, dy, dr] of [[120, 838, 30], [176, 856, 38], [318, 858, 34], [372, 840, 26]] as const) {
  circle(dx, dy, dr, hex("#d9c7e8"));
  circle(dx - dr * 0.3, dy - dr * 0.35, dr * 0.55, hex("#efe6f7"));
}
// legs: one braced back, one lunging forward, shoes squeaking
capsule(CX - 58, CY + 118, CX - 118, CY + 238, 30, INK);
capsule(CX - 58, CY + 118, CX - 118, CY + 238, 19, RED_D);
capsule(CX + 56, CY + 118, CX + 96, CY + 232, 30, INK);
capsule(CX + 56, CY + 118, CX + 96, CY + 232, 19, RED_D);
oEllipse(CX - 132, CY + 252, 52, 26, INK, -0.15);
oEllipse(CX - 132, CY + 246, 46, 20, hex("#2b3a55"), -0.15);
oEllipse(CX + 116, CY + 246, 54, 26, INK, 0.1);
oEllipse(CX + 116, CY + 240, 48, 20, hex("#2b3a55"), 0.1);

// raised left arm crashing a cymbal
capsule(CX - 118, CY - 30, CX - 146, CY - 206, 34, INK);
capsule(CX - 118, CY - 30, CX - 146, CY - 206, 22, RED);
circle(CX - 150, CY - 214, 23, INK);
circle(CX - 150, CY - 214, 16, CREAM);
// cymbal + crash lines
oEllipse(CX - 156, CY - 262, 64, 24, GOLD, -0.42, 8);
ellipse(CX - 156, CY - 268, 42, 14, hex("#ffd97a"), -0.42);
circle(CX - 164, CY - 276, 13, hex("#e8a93c"));
for (const [lx, ly, a] of [[-318, -300, -2.5], [-268, -336, -1.9], [-196, -348, -1.45], [-126, -330, -1.0]] as const)
  capsule(CX + lx * 0.72, CY + ly * 0.78, CX + lx * 0.72 + Math.cos(a) * 34, CY + ly * 0.78 + Math.sin(a) * 34, 9, GOLD);

// bells, shaking: motion arcs first
for (const s of [-1, 1]) {
  const bx = CX + s * 104, by = CY - 158;
  arc(bx, by, 92, 92, s < 0 ? Math.PI * 0.95 : Math.PI * 1.55, s < 0 ? Math.PI * 1.45 : Math.PI * 2.05, 10, hex("#ffe9a8"));
  arc(bx, by, 116, 116, s < 0 ? Math.PI * 1.02 : Math.PI * 1.62, s < 0 ? Math.PI * 1.38 : Math.PI * 1.98, 8, hex("#ffe9a8"));
}
// bell stalks + hammer
capsule(CX - 66, CY - 116, CX - 104, CY - 166, 17, INK);
capsule(CX + 66, CY - 116, CX + 104, CY - 166, 17, INK);
capsule(CX, CY - 138, CX + 14, CY - 196, 13, INK);
circle(CX + 18, CY - 202, 19, INK);
circle(CX + 18, CY - 202, 13, RED);
// the bells themselves
for (const s of [-1, 1]) {
  const bx = CX + s * 112, by = CY - 178;
  oEllipse(bx, by, 64, 46, GOLD, s * 0.55, 8);
  ellipse(bx - s * 12, by - 14, 38, 22, hex("#ffd97a"), s * 0.55);
  arc(bx, by, 64, 46, 0, Math.PI * 2, 0.1, GOLD); // keep shape warm
}

// body + face
circle(CX, CY, CR + 6, INK);
circle(CX, CY, CR, RED);
arc(CX, CY, CR - 16, CR - 16, Math.PI * 1.05, Math.PI * 1.55, 16, hex("#ff7a6e")); // rim light
circle(CX, CY, CR - 34, INK);
circle(CX, CY, CR - 40, hex("#fff6e0"));
// tick marks only -- no numerals, no text anywhere
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  const big = i % 3 === 0;
  capsule(CX + Math.cos(a) * (CR - 58), CY + Math.sin(a) * (CR - 58),
          CX + Math.cos(a) * (CR - (big ? 76 : 68)), CY + Math.sin(a) * (CR - (big ? 76 : 68)),
          big ? 10 : 6, INK);
}
// hands frozen at the dramatic hour, trembling double-image
for (const off of [5, 0]) {
  const c = off ? hex("#c9bda6") : INK;
  capsule(CX + off, CY, CX + 58 + off, CY - 66, 13, c);
  capsule(CX + off, CY, CX - 76 + off, CY + 30, 11, c);
}
circle(CX, CY, 14, INK);
circle(CX, CY, 8, RED);
// bulging eyes, locked on the cat, veins of effort
for (const s of [-1, 1]) {
  const ex = CX + s * 46, ey = CY - 34;
  oEllipse(ex, ey, 30, 36, hex("#ffffff"), 0, 7);
  circle(ex + 13, ey + 2, 13, INK);
  circle(ex + 17, ey - 3, 4.5, hex("#ffffff"));
  // furious brow
  capsule(ex - 30, ey - 52 + (s < 0 ? 10 : 0), ex + 30, ey - 52 + (s < 0 ? 0 : 10), 12, INK);
}
// screaming mouth, wide open toward the megaphone
oEllipse(CX + 30, CY + 62, 44, 52, hex("#7a1f2b"), 0.25, 8);
ellipse(CX + 34, CY + 92, 26, 20, hex("#e85d75"), 0.25);
rrect(CX - 2, CY + 18, 58, 20, 8, hex("#ffffff")); // top teeth
// sweat flying off
drop(CX - 158, CY - 66, 15, hex("#9fdcff"), -0.9);
drop(CX - 176, CY + 8, 12, hex("#9fdcff"), -1.3);
drop(CX + 128, CY - 128, 13, hex("#9fdcff"), 0.8);
drop(CX - 120, CY - 140, 11, hex("#9fdcff"), -0.5);

// right arm gripping the megaphone handle
capsule(CX + 116, CY + 52, CX + 196, CY + 96, 34, INK);
capsule(CX + 116, CY + 52, CX + 196, CY + 96, 22, RED);
circle(CX + 204, CY + 100, 23, INK);
circle(CX + 204, CY + 100, 16, CREAM);

// ---------- megaphone, aimed straight at the earmuff ----------
// cone from the clock's mouth up-right to the cat's left earmuff (576,452)
const mouth: [number, number] = [CX + 108, CY + 34];
const bellC: [number, number] = [468, 478];
const dirx = bellC[0] - mouth[0], diry = bellC[1] - mouth[1];
const dlen = Math.hypot(dirx, diry);
const ux = dirx / dlen, uy = diry / dlen, vx = -uy, vy = ux;
const cone = (t: number, half: number): [number, number][] => {
  const cxp = mouth[0] + dirx * t, cyp = mouth[1] + diry * t;
  return [[cxp + vx * half, cyp + vy * half], [cxp - vx * half, cyp - vy * half]];
};
const [a1, a2] = cone(0, 26), [b1, b2] = cone(1, 118);
poly([a1, b1, b2, a2], INK);
const [c1, c2] = cone(0.02, 19), [d1, d2] = cone(0.99, 108);
poly([c1, d1, d2, c2], hex("#ffb703"));
// red stripes across the cone
for (const t of [0.34, 0.58, 0.82]) {
  const [s1, s2] = cone(t, 19 + (108 - 19) * t);
  const [e1, e2] = cone(t + 0.09, 19 + (108 - 19) * (t + 0.09));
  poly([s1, e1, e2, s2], RED);
}
// megaphone mouth rim + dark throat
const rimAng = Math.atan2(vy, vx);
oEllipse(bellC[0], bellC[1], 118, 34, RED, rimAng + Math.PI / 2, 8);
ellipse(bellC[0], bellC[1], 96, 24, hex("#8a5a12"), rimAng + Math.PI / 2);
ellipse(bellC[0], bellC[1], 62, 15, hex("#5e3d0a"), rimAng + Math.PI / 2);
// handle under the cone, in the clock's fist
capsule(CX + 196, CY + 92, CX + 232, CY + 138, 17, INK);

// sound waves slamming into the earmuff -- and bouncing off
for (const [r, w, c] of [[30, 12, GOLD], [54, 10, hex("#ffd97a")], [78, 9, hex("#ffe9a8")]] as const)
  arc(486, 468, r, r, -0.7, 0.7, w, c);
// deflected sparkles where the noise dies on the pad
for (const [sx, sy, a] of [[566, 352, -1.2], [540, 392, -2.2], [548, 528, 2.4], [578, 560, 1.2]] as const) {
  capsule(sx, sy, sx + Math.cos(a) * 30, sy + Math.sin(a) * 30, 9, TEAL);
  capsule(sx, sy, sx + Math.cos(a + 2.2) * 20, sy + Math.sin(a + 2.2) * 20, 8, TEAL);
}

// ============================ PNG out ============================
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
// box downsample 2x -> 1024x1024, filter byte per row
const raw = new Uint8Array(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  const row = y * (1 + W * 3);
  raw[row] = 0;
  for (let x = 0; x < W; x++) {
    for (let ch = 0; ch < 3; ch++) {
      const i00 = ((2 * y) * SW + 2 * x) * 3 + ch;
      raw[row + 1 + x * 3 + ch] =
        (buf[i00] + buf[i00 + 3] + buf[i00 + SW * 3] + buf[i00 + SW * 3 + 3] + 2) >> 2;
    }
  }
}
const ihdr = new Uint8Array(13);
{
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, H);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote ${join(outDir, "entry.png")} (${png.length} bytes, ${W}x${H})`);
