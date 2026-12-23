import * as THREE from "three";
import { BoxBatch, CylBatch } from "./batches";
import upperUrl from "../assets/wall_upper.jpg";
import blueUrl from "../assets/wall_blue.jpg";
import beamUrl from "../assets/beam.jpg";
import rubbleUrl from "../assets/rubble.jpg";
import { Chunks } from "./chunks";
import { bakeLight, lit, surface, U, type Emitter } from "./shading";

/*
 * Усі координати зняті з фото. Камера фото стоїть у (0, EYE, 0) і дивиться вздовж -Z.
 * Піксель (u, v) на глибині d:  x = (u - 877) * d / 440,  y = EYE - (v - 173) * d / 440.
 */
export const PHOTO = { u0: 877, v0: 173, f: 440, w: 1270, top: 40, bottom: 450 };
export const EYE = 6.1;
export const W = {
  left: -6.4, right: 2.75, far: -19.5, back: 4.8,
  outL: -12.2, outR: 7.1, ledge: 5.25, under: 4.75,
  eave: 10.2, ridge: 12.2, ridgeX: -1.8,
  balcony: 5.25, balconyL: -20, platform: 4.45, roomL: -16,
};
/** Глибина скошеної стіни балконної кімнати. */
export const slantZ = (x: number) => -(4.95 + 0.25 * Math.abs(x));
export const SUN = new THREE.Vector3(-0.15, -0.8, 0.36).normalize();
export interface Box2 { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number }

let seed = 4711;
const R = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rr = (a: number, b: number) => a + (b - a) * R();

interface Hole { u: number; w: number; y0: number; y1: number; arch?: boolean }

export async function buildWorld(scene: THREE.Scene, low: boolean) {
  const L = new THREE.TextureLoader();
  const [upper, blue, beamT, rubble] = await Promise.all(
    [upperUrl, blueUrl, beamUrl, rubbleUrl].map((u) => L.loadAsync(u)),
  );
  for (const t of [upper, blue, beamT, rubble]) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }

  const M = {
    wall: surface(upper, 0.36, { blue, relief: 0.45 }),
    beam: surface(beamT, 0.5, { relief: 0.35, tint: 0xb5b0a4 }),
    floor: surface(rubble, 0.33, { relief: 0.4, moss: true, tint: 0xfff4e6 }),
    rust: surface(beamT, 0.8, { tint: 0x86665a }),
    dark: surface(rubble, 0.5, { tint: 0x6b6258 }),
    wood: surface(rubble, 0.9, { tint: 0xc9ab88 }),
    frame: lit({ color: 0x2b2723 }, { key: "plain" }),
  };

  const boxes: Record<keyof typeof M, BoxBatch> = {
    wall: new BoxBatch(), beam: new BoxBatch(), floor: new BoxBatch(), rust: new BoxBatch(),
    dark: new BoxBatch(), wood: new BoxBatch(), frame: new BoxBatch(),
  };
  const pipes = new CylBatch();
  const colliders: Box2[] = [];
  const chunks: Chunks[] = [];
  const box = (k: keyof typeof M, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, solid = false) => {
    boxes[k].add([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], [x1 - x0, y1 - y0, Math.abs(z1 - z0)]);
    if (solid) colliders.push({ x0, x1, y0, y1, z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
  };

  /* ---------- стіни з прорізами ---------- */
  const wall = (origin: THREE.Vector3, dir: THREE.Vector3, outline: [number, number][], holes: Hole[], t = 0.35) => {
    const s = new THREE.Shape(outline.map(([a, b]) => new THREE.Vector2(a, b)));
    for (const h of holes) {
      const p = new THREE.Path();
      const r = h.w / 2, sp = h.y1 - r;
      p.moveTo(h.u - r, h.y0);
      p.lineTo(h.u + r, h.y0);
      if (h.arch) p.lineTo(h.u + r, sp).absarc(h.u, sp, r, 0, Math.PI, false);
      else p.lineTo(h.u + r, h.y1).lineTo(h.u - r, h.y1);
      p.closePath();
      s.holes.push(p);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 20 });
    // локальна Z іде назовні від зали
    const z = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
    const f = new THREE.Matrix4().makeBasis(dir, new THREE.Vector3(0, 1, 0), z).setPosition(origin);
    const m = new THREE.Mesh(g, M.wall);
    m.applyMatrix4(f);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return f;
  };

  const glassMat = new THREE.MeshBasicMaterial({ color: 0xdfe6da, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false });
  const panes: THREE.Matrix4[] = [];
  const glaze = (f: THREE.Matrix4, h: Hole, cols: number, rows: number, zz = 0.2) => {
    const B = boxes.frame, r = h.w / 2, sp = h.arch ? h.y1 - r : h.y1;
    const T = 0.034;
    for (const sg of [-1, 1]) B.addM(f, [h.u + sg * (r - 0.04), (h.y0 + sp) / 2, zz], [0.09, sp - h.y0, 0.1]);
    B.addM(f, [h.u, h.y0 + 0.04, zz], [h.w, 0.09, 0.12]);
    if (!h.arch) B.addM(f, [h.u, h.y1 - 0.04, zz], [h.w, 0.09, 0.1]);
    for (let i = 1; i < cols; i++) {
      const x = -r + (h.w * i) / cols;
      B.addM(f, [h.u + x, (h.y0 + sp) / 2, zz], [T, sp - h.y0, 0.05]);
    }
    for (let j = 1; j <= rows; j++) {
      const y = h.y0 + ((sp - h.y0) * j) / rows;
      if (j < rows || h.arch) B.addM(f, [h.u, y, zz], [h.w, j === rows ? 0.08 : T, 0.05]);
    }
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      if (R() < 0.36) continue; // вибита шибка
      const pw = h.w / cols, ph = (sp - h.y0) / rows;
      panes.push(f.clone().multiply(new THREE.Matrix4().compose(
        new THREE.Vector3(h.u - r + pw * (i + 0.5), h.y0 + ph * (j + 0.5), zz),
        new THREE.Quaternion(), new THREE.Vector3(pw, ph, 1))));
    }
    if (h.arch) {
      for (const [rad, n] of [[r - 0.04, 18], [r * 0.5, 10]] as const) for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * Math.PI;
        B.addM(f, [h.u + Math.cos(a) * rad, sp + Math.sin(a) * rad, zz], [(Math.PI * rad) / n + 0.02, rad > r * 0.6 ? 0.09 : T, 0.07], [0, 0, a + Math.PI / 2]);
      }
      for (const a of [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4])
        B.addM(f, [h.u + Math.cos(a) * r * 0.75, sp + Math.sin(a) * r * 0.75, zz], [r * 0.5, T, 0.05], [0, 0, a]);
    }
    boxes.beam.addM(f, [h.u, h.y0 - 0.04, 0.05], [h.w + 0.24, 0.09, 0.36]);
  };

  const X = new THREE.Vector3(1, 0, 0);
  const Z = new THREE.Vector3(0, 0, 1);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // Ліва верхня стіна: три арки + пілястри (u=475–558, 630–664, 698–715)
  const LZ = Z.clone().negate(); // локальна X = глибина d
  {
    const holes: Hole[] = [[7.92, 1.83], [12.3, 1.8], [16.55, 1.7]].map(([u, w]) => ({ u, w, y0: 5.94, y1: 9.05, arch: true }));
    const f = wall(V(W.left - 0.35, 0, 0), LZ, [[5.75, W.ledge], [19.5, W.ledge], [19.5, W.eave], [5.75, W.eave]], holes);
    holes.forEach((h) => glaze(f, h, 4, 4));
    for (const d of [10.1, 14.6, 19.2]) box("wall", W.left - 0.05, W.left + 0.2, W.ledge, W.eave, -d - 0.22, -d + 0.22);
    box("wall", W.left - 0.75, W.left + 0.12, W.ledge, W.eave, -5.7, -6.5, true); // кутовий пілон
  }
  // Права верхня стіна (u=1132–1270, 1015–1055, 968–988)
  {
    const holes: Hole[] = [[3.7, 1.75], [7.7, 1.85], [12.1, 1.9]].map(([u, w]) => ({ u: -u, w, y0: 5.93, y1: 9.05, arch: true }));
    const f = wall(V(W.right + 0.35, 0, 0), Z, [[-19.5, W.ledge], [4.8, W.ledge], [4.8, W.eave], [-19.5, W.eave]], holes);
    holes.forEach((h) => glaze(f, h, 4, 4));
    for (const d of [1.2, 5.9, 9.9, 14.6, 19.2]) box("wall", W.right - 0.2, W.right + 0.05, W.ledge, W.eave, -d - 0.2, -d + 0.2);
  }
  // Дальній торець: верх із трьома арками, низ із дверима та вікнами
  {
    const s = 19.5 / 440;
    const px = (a: number, b: number, t: number, bt: number, arch = false): Hole => ({
      u: ((a + b) / 2 - 877) * s, w: (b - a) * s, y0: Math.max(0, EYE - (bt - 173) * s), y1: EYE - (t - 173) * s, arch,
    });
    const up = [px(759, 792, 99, 184, true), px(815, 855, 96, 184, true), px(880, 925, 93, 184, true)];
    const lo = [px(645, 665, 253, 283), px(753, 778, 262, 293), px(805, 845, 262, 400), px(877, 908, 272, 306), px(998, 1012, 283, 318)];
    const o = V(0, 0, W.far - 0.35);
    const f = wall(o, X, [[W.outL, 0], [W.outR, 0], [W.outR, W.ledge], [W.right + 0.3, W.ledge], [W.right + 0.3, W.eave], [W.ridgeX, W.ridge], [W.left - 0.3, W.eave], [W.left - 0.3, W.ledge], [W.outL, W.ledge]], [...up, ...lo]);
    up.forEach((h) => glaze(f, h, 4, 5));
    lo.forEach((h, i) => { if (i !== 2) glaze(f, h, 3, 3); });
    // масивна темна рама дверей
    const d = lo[2];
    for (const sg of [-1, 1]) box("wood", d.u + sg * (d.w / 2 + 0.06) - 0.12, d.u + sg * (d.w / 2 + 0.06) + 0.12, 0, d.y1 + 0.1, W.far - 0.05, W.far + 0.12);
    box("wood", d.u - d.w / 2 - 0.2, d.u + d.w / 2 + 0.2, d.y1 - 0.02, d.y1 + 0.2, W.far - 0.05, W.far + 0.14);
    // карниз і труба на торці (v≈195 та 240)
    box("beam", W.left, W.right, 5.08, 5.24, W.far, W.far + 0.16);
    box("frame", W.left, W.right, 3.18, 3.25, W.far, W.far + 0.07);
    pipes.addBeam([W.outL, 3.0, W.far + 0.08], [W.outR, 3.0, W.far + 0.08], 0.035);
  }
  // Скошена стіна балконної кімнати: вікна u=293–330, 225–255, проріз 103–160, двері 0–35
  {
    const at = (u: number) => { const k = (877 - u) / 440; const d = 4.95 / (1 - 0.25 * k); return { d, x: -k * d }; };
    const a = V(-6.9, 0, slantZ(-6.9)), b = V(-20, 0, slantZ(-20));
    const dir = b.clone().sub(a).normalize();
    const mk = (u0: number, u1: number, t: number, bt: number): Hole => {
      const p = at(u0), q = at(u1), c = at((u0 + u1) / 2), s = c.d / 440;
      const l = (e: { d: number; x: number }) => Math.hypot(e.x - a.x, -e.d - a.z);
      return { u: (l(p) + l(q)) / 2, w: Math.abs(l(p) - l(q)), y0: Math.max(W.balcony, EYE - (bt - 173) * s), y1: EYE - (t - 173) * s };
    };
    const hs = [mk(293, 330, 68, 170), mk(225, 255, 82, 170), mk(103, 160, 99, 173), mk(0, 35, 122, 260)];
    const len = a.distanceTo(b);
    const f = wall(a, dir, [[0, W.balcony - 0.3], [len, W.balcony - 0.3], [len, 9.2], [0, 9.2]], hs, 0.12);
    glaze(f, hs[0], 3, 5, 0.06); glaze(f, hs[1], 3, 5, 0.06);
    // цегла в третьому прорізі та темне полотно дверей
    const m = hs[2];
    boxes.rust.addM(f, [m.u + m.w * 0.22, (m.y0 + m.y1) / 2, 0.25], [m.w * 0.5, m.y1 - m.y0, 0.12]);
    boxes.frame.addM(f, [m.u - m.w * 0.05, (m.y0 + m.y1) / 2, 0.12], [0.1, m.y1 - m.y0, 0.14]);
    boxes.frame.addM(f, [hs[3].u, (hs[3].y0 + hs[3].y1) / 2, 0.25], [hs[3].w, hs[3].y1 - hs[3].y0, 0.08]);
    pipes.add([-7.35, 7.2, -6.25], 0.07, 4.0);
    pipes.add([-7.7, 7.2, -6.6], 0.045, 4.0);
  }
  // Зовнішня ліва нижня стіна x=-12.2
  {
    const hs: Hole[] = [
      { u: 6.95, w: 1.8, y0: 0, y1: 2.9 }, { u: 8.95, w: 0.68, y0: 0, y1: 2.05 },
      { u: 13.35, w: 1.35, y0: 0, y1: 2.35 }, { u: 16.2, w: 0.8, y0: 0, y1: 2.1 },
    ];
    const f = wall(V(W.outL - 0.35, 0, 0), LZ, [[-4.8, 0], [19.5, 0], [19.5, W.under], [-4.8, W.under]], hs);
    // ґратчасті двері (u=455–495)
    const g = hs[2];
    for (let i = 0; i <= 5; i++) boxes.frame.addM(f, [g.u - g.w / 2 + (g.w * i) / 5, g.y1 / 2, 0.1], [i % 5 ? 0.05 : 0.12, g.y1, 0.08]);
    for (const y of [0.08, 0.85, 1.7, 2.28]) boxes.frame.addM(f, [g.u, y, 0.1], [g.w, 0.08, 0.08]);
    boxes.frame.addM(f, [hs[3].u, hs[3].y1 / 2, 0.2], [hs[3].w, hs[3].y1, 0.06]);
    for (const d of [8.2, 11.2, 15.0]) box("wall", W.outL, W.outL + 0.25, 0, W.under, -d - 0.25, -d + 0.25);
    for (const y of [3.35, 3.6]) pipes.addBeam([W.outL + 0.12, y, 4], [W.outL + 0.12, y, -19.4], 0.035);
    // темна кімната за прорізами
    box("dark", W.roomL - 0.2, W.roomL, 0, 3.4, -10, -4);
    box("dark", W.roomL, W.outL - 0.36, 0, 3.4, -10.2, -10);
    // нижній поверх прибудови зовні
    box("wall", W.balconyL - 0.3, W.outL - 0.3, -0.5, 4.9, -10.5, -10.22);
    box("wall", W.balconyL - 0.3, W.balconyL, -0.5, 4.9, -10.5, W.back);
    box("dark", W.balconyL - 0.4, W.outL - 0.2, 4.8, 4.9, -10.6, -6.6);
    box("wall", W.balconyL - 0.3, W.balconyL, 4.6, 9.2, -10.2, W.back);
    box("dark", W.roomL, W.outL - 0.36, 0, 3.4, -4, -3.8);
    box("dark", W.roomL, W.outL - 0.36, 3.3, 3.5, -10, -4);
    box("floor", W.roomL, W.outL, -0.2, 0, -10, -4);
  }
  // Зовнішня права нижня стіна x=7.1, вікно u=1145–1167
  {
    const h: Hole = { u: -11.2, w: 1.0, y0: 0.85, y1: 2.35 };
    const h2: Hole = { u: -5.2, w: 1.0, y0: 0.85, y1: 2.35 };
    const f = wall(V(W.outR + 0.35, 0, 0), Z, [[-19.5, 0], [4.8, 0], [4.8, W.under], [-19.5, W.under]], [h, h2]);
    glaze(f, h, 2, 4); glaze(f, h2, 2, 4);
    for (const d of [3, 8.4, 14]) box("wall", W.outR - 0.22, W.outR, 0, W.under, -d - 0.22, -d + 0.22);
  }
  // Задня стіна (за спиною камери, на фото її не видно) і ліва стіна балкона
  box("wall", W.balconyL, W.outR, 0, 12.3, W.back, W.back + 0.3);
  box("wall", W.balconyL - 0.3, W.balconyL, 4.6, 9.2, -10, W.back);

  /* ---------- підлоги, балки, перекриття ---------- */
  box("floor", W.outL, W.outR, -0.2, 0, W.far, W.back);
  // балкон ліворуч: плита йде під скошену стіну
  {
    const s = new THREE.Shape([[-6.2, -4.8], [W.balconyL, -4.8], [W.balconyL, 10], [-6.9, 6.75], [-6.2, 6.5]].map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, M.floor);
    m.position.y = W.balcony - 0.4;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }
  box("dark", W.outL, -6.3, W.under, W.under + 0.12, W.far, W.back); // стеля лівого нефа
  box("dark", W.outL, W.left - 0.3, W.under + 0.12, W.ledge - 0.05, W.far, -9);
  box("dark", W.right + 0.1, W.outR + 0.35, W.under, W.under + 0.3, W.far, W.back);
  box("dark", W.balconyL, W.left - 0.1, 9.05, 9.25, -10.2, W.back); // стеля балконної кімнати
  for (let x = -19; x < -7; x += 1.9) box("frame", x, x + 0.18, 8.82, 9.05, slantZ(x), W.back);
  box("wall", W.left - 0.35, W.left, 9.05, W.eave, -5.75, W.back);
  // головні балки: бетон + іржавий двотавр
  box("beam", -6.95, -6.18, W.under, W.ledge, W.far, W.back);
  box("rust", -6.2, -6.12, 4.9, 5.14, -5.8, W.back);
  box("rust", -6.3, -6.02, 5.17, 5.25, W.far, -5.8);
  box("rust", -6.2, -6.12, 4.98, 5.17, W.far, -5.8);
  box("beam", 2.32, 3.1, W.under, W.ledge, W.far, W.back);
  box("rust", 2.16, 2.5, 5.17, 5.26, W.far, W.back);
  box("rust", 2.24, 2.33, 4.98, 5.17, W.far, W.back);
  for (let z = -18; z < 4; z += 2.2) {
    box("dark", W.outL, -6.9, W.under - 0.25, W.under, z, z + 0.22);
    box("dark", 3.0, W.outR, W.under - 0.25, W.under, z, z + 0.22);
  }

  /* ---------- колони з розширеними капітелями ---------- */
  const cols: [number, number][] = [[-6.58, -6.05], [-6.9, -11], [-6.9, -15.4], [-6.6, 0.6], [2.75, -11.8], [2.9, -7.2], [2.75, -1.2]];
  for (const [x, z] of cols) {
    box("wall", x - 0.34, x + 0.34, 0, W.under, z - 0.34, z + 0.34, true);
    const g = new THREE.CylinderGeometry(0.74, 0.48, 0.6, 4, 1);
    g.rotateY(Math.PI / 4);
    const c = new THREE.Mesh(g, M.beam);
    c.position.set(x, W.under - 0.3, z);
    c.castShadow = c.receiveShadow = true;
    scene.add(c);
  }
  for (const x of [W.left, W.right]) box("wall", x - 0.3, x + 0.3, 0, W.under, W.far, W.far + 0.3, true);

  /* ---------- перила балкона (точно на лінії горизонту фото) ---------- */
  const railX = -6.42;
  pipes.addBeam([railX, 6.07, -5.7], [railX, 6.07, 0.5], 0.034);
  pipes.addBeam([railX, 5.4, -5.7], [railX, 5.4, 0.5], 0.025);
  for (let z = -5.62; z < 0.5; z += 0.135) pipes.addBeam([railX, 5.25, z], [railX + rr(-0.015, 0.015), 6.06, z + rr(-0.012, 0.012)], 0.013);
  for (const z of [-4.04, -0.6]) {
    pipes.add([railX, 5.68, z], 0.05, 0.9);
    pipes.add([railX, 6.14, z], 0.085, 0.06);
  }

  /* ---------- оглядовий майданчик камери та сходи (поза кадром фото) ---------- */
  box("floor", W.left, W.right, W.platform - 0.3, W.platform, -0.3, 3.4);
  box("floor", 1.6, W.right, W.platform - 0.3, W.platform, 3.4, W.back);
  for (let i = 0; i < 4; i++) box("beam", -6.4, -5.2 - i * 0.3, W.platform + i * 0.2, W.platform + (i + 1) * 0.2, 0.8, 2.2);
  const N = 24;
  for (let i = 0; i < N; i++) {
    const x = -5 + (6.6 * i) / N, y = (W.platform * (i + 1)) / N;
    box("beam", x, x + 6.6 / N + 0.02, Math.max(0, y - 0.4), y, 3.4, W.back);
  }
  pipes.addBeam([W.left, 5.4, -0.3], [W.right, 5.4, -0.3], 0.035);
  for (let x = W.left; x < W.right; x += 0.6) pipes.addBeam([x, W.platform, -0.3], [x, 5.4, -0.3], 0.014);
  pipes.addBeam([-5, 1, 3.4], [1.6, 5.45, 3.4], 0.035);
  for (let i = 0; i <= 12; i++) pipes.addBeam([-5 + i * 0.55, i * 0.37, 3.4], [-5 + i * 0.55, i * 0.37 + 1, 3.4], 0.014);

  /* ---------- дах із проломом, крізь який б'є світло ---------- */
  for (const sg of [-1, 1]) {
    const ex = sg < 0 ? W.left - 0.4 : W.right + 0.4;
    const dx = ex - W.ridgeX, dy = W.eave - W.ridge, n = 5, ln = Math.hypot(dx, dy);
    for (let z = -20; z < 5; z += 1) for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = W.ridgeX + dx * t;
      if (z >= -17.5 && z <= -15 && x > -3.2 && x < 0.2) continue;
      if (z === -12 && i === 2 && sg > 0) continue;
      boxes.dark.add([x, W.ridge + dy * t + 0.1, z + 0.5], [ln / n + 0.02, 0.07, 1.01], [0, 0, Math.atan2(dy, dx) + (dx < 0 ? Math.PI : 0)]);
    }
    for (const t of [0.25, 0.55, 0.85]) box("frame", W.ridgeX + dx * t - 0.06, W.ridgeX + dx * t + 0.06, W.ridge + dy * t - 0.16, W.ridge + dy * t + 0.04, W.far, W.back);
    for (const z of [-18, -14.6, -10.1, -5.9, -1.2, 3])
      boxes.frame.addBeam([W.ridgeX, W.ridge - 0.2, z], [ex, W.eave - 0.2, z], 0.14, 0.2);
  }
  for (const z of [-18, -14.6, -10.1, -5.9, -1.2, 3]) {
    box("frame", W.left, W.right, 10.1, 10.22, z - 0.05, z + 0.05);
    for (const x of [-4.1, -1.8, 0.5]) boxes.frame.addBeam([x, 10.15, z], [x < -2 ? -3 : x > 0 ? -0.6 : x, x === -1.8 ? 12 : 11.6, z], 0.07, 0.07);
  }

  /* ---------- великі предмети з фото ---------- */
  boxes.beam.add([-2.3, 0.13, -12.7], [1.65, 0.08, 1.2], [0.05, 0.25, 0.04]); // плита u=770–825
  boxes.wood.add([-5.1, 0.24, -17.3], [0.95, 0.42, 0.7], [0.06, 0.3, 0.05]); // ящик u=745
  boxes.dark.add([0.45, 0.3, -16.2], [1.1, 0.55, 0.8], [0, 0.25, 0.06]); // розбита тумба u=895
  boxes.wood.add([1.35, 0.24, -15.7], [0.8, 0.42, 0.65], [0.1, -0.3, -0.12]);
  boxes.wood.add([0.5, 0.62, -16.1], [1.25, 0.05, 0.9], [0.08, 0.35, 0.1]);
  colliders.push({ x0: -0.2, x1: 1.8, y0: 0, y1: 0.7, z0: -16.7, z1: -15.3 }, { x0: -5.6, x1: -4.6, y0: 0, y1: 0.6, z0: -17.7, z1: -16.9 });
  boxes.wood.add([-11.6, 0.9, -10.2], [0.16, 2.1, 0.05], [0, 0.4, 0.5]); // дошка біля стіни u=360
  boxes.wood.add([-0.6, 0.12, -10.8], [0.14, 0.06, 2.3], [0.04, 0.4, 0]);
  boxes.wood.add([-3.4, 0.08, -13.8], [0.16, 0.05, 1.7], [0, -0.25, 0]);
  for (let i = 0; i < 14; i++) boxes.wood.add([0.6 + rr(-0.8, 0.8), 0.08 + R() * 0.25, -10.6 + rr(-0.6, 0.6)], [rr(0.08, 0.22), 0.04, rr(0.5, 1.4)], [rr(-0.25, 0.25), R() * 6, rr(-0.2, 0.2)]);
  for (let i = 0; i < 460; i++) {
    const wd = R() < 0.6;
    boxes[wd ? "wood" : "beam"].add([rr(W.outL + 0.4, W.outR - 0.4), rr(0.01, 0.08), rr(W.far + 0.4, 3)], wd ? [rr(0.05, 0.17), 0.03, rr(0.3, 1.6)] : [rr(0.15, 0.6), 0.04, rr(0.15, 0.5)], [rr(-0.12, 0.12), R() * 6.3, rr(-0.12, 0.12)]);
  }
  // уламки на карнизах і балконі
  for (let i = 0; i < 260; i++) boxes.beam.add([rr(2.25, 2.75), 5.27 + R() * 0.05, rr(W.far, 0)], [rr(0.08, 0.4), rr(0.015, 0.05), rr(0.08, 0.4)], [rr(-0.2, 0.2), R() * 6, rr(-0.2, 0.2)]);
  for (let i = 0; i < 90; i++) boxes.beam.add([rr(-6.35, -6.1), 5.24 + R() * 0.04, rr(-5.7, 0)], [rr(0.06, 0.28), rr(0.03, 0.12), rr(0.08, 0.35)], [rr(-0.3, 0.3), R() * 6, rr(-0.3, 0.3)]);
  for (let i = 0; i < 160; i++) { const x = rr(-18, -6.8); boxes[R() < 0.5 ? "beam" : "wood"].add([x, 5.27 + R() * 0.06, rr(slantZ(x) + 0.3, 4)], [rr(0.06, 0.35), 0.03, rr(0.1, 0.7)], [rr(-0.1, 0.1), R() * 6, rr(-0.1, 0.1)]); }

  for (const k of Object.keys(boxes) as (keyof typeof M)[]) {
    const m = boxes[k].build(M[k]);
    if (m) scene.add(m);
  }
  const pm = pipes.build(M.rust, true, true, 8);
  if (pm) scene.add(pm);
  const pMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glassMat, panes.length);
  panes.forEach((m, i) => { pMesh.setMatrixAt(i, m); pMesh.setColorAt(i, new THREE.Color().setScalar(rr(0.45, 1.15))); });
  pMesh.frustumCulled = false;
  scene.add(pMesh);

  /* ---------- дрібне каміння + відлущена фарба ---------- */
  const D = new THREE.Object3D(), C = new THREE.Color();
  {
    const n = low ? 400 : 900;
    const m = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), lit({ flatShading: true }, { key: "stone" }), n);
    for (let i = 0; i < n; i++) {
      const up = i % 7 === 0;
      let x = rr(W.outL + 0.2, W.outR - 0.2), z = rr(W.far + 0.2, 4);
      if (R() < 0.4) { const e = R(); if (e < 0.4) x = W.outL + 0.2 + R() * R() * 1.6; else if (e < 0.7) x = W.outR - 0.2 - R() * R() * 1.6; else z = W.far + 0.2 + R() * R() * 1.8; }
      if (up) { x = rr(-18, -6.7); z = rr(slantZ(x) + 0.2, 4); }
      const s = 0.045 + Math.pow(R(), 4) * 0.1;
      D.position.set(x, (up ? W.balcony : 0) + s * 0.3, z);
      D.rotation.set(R() * 6, R() * 6, R() * 6);
      D.scale.set(s * rr(0.7, 1.8), s * rr(0.4, 0.8), s * rr(0.7, 1.6));
      D.updateMatrix();
      m.setMatrixAt(i, D.matrix);
      m.setColorAt(i, C.setHSL(rr(0.07, 0.12), rr(0.05, 0.2), rr(0.03, 0.1)));
    }
    m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m);
  }
  /* ---------- плющ: лише там, де він є на фото ---------- */
  {
    const ivy = new Chunks(3, 26, 0.4);
    const q = low ? 0.5 : 1;
    const leaf = (x: number, y: number, z: number, nx: number, nz: number, lum = 1) => {
      const s = rr(0.09, 0.19);
      D.position.set(x, y, z);
      D.rotation.set(rr(-0.7, 0.35), Math.atan2(nx, nz) + rr(-0.9, 0.9), Math.PI + rr(-0.8, 0.8), "YXZ");
      D.scale.set(s, s, s);
      D.updateMatrix();
      ivy.add(D.matrix, new THREE.Color().setHSL(rr(0.2, 0.28), rr(0.28, 0.48), rr(0.03, 0.105) * lum));
    };
    const column = (cx: number, cz: number, y0: number, y1: number, n: number, r = 0.42) => {
      for (let i = 0; i < n * q; i++) {
        const a = R() * 6.283, y = rr(y0, y1), k = r * (1 + 0.25 * Math.sin(y * 3 + a * 2) + (y < 0.7 ? 0.5 : 0)) + R() * 0.1;
        const e = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
        leaf(cx + Math.cos(a) * k * Math.min(e, 1.25), y, cz + Math.sin(a) * k * Math.min(e, 1.25), Math.cos(a), Math.sin(a), 0.9);
      }
    };
    const strand = (x: number, z: number, y1: number, y0: number, wid: number, n: number, lum = 1) => {
      const ph = R() * 6;
      for (let i = 0; i < n * q; i++) {
        const t = R(), a = R() * 6.3, w = wid * (1 - 0.55 * t) * Math.sqrt(R());
        leaf(x + Math.sin(t * 5 + ph) * 0.1 + Math.cos(a) * w, y1 + (y0 - y1) * t, z + Math.sin(a) * w, Math.cos(a), Math.sin(a) + 0.4, lum);
      }
    };
    const onWall = (d0: number, d1: number, y0: number, y1: number, n: number, x: number, side: number) => {
      const c: [number, number][] = Array.from({ length: 9 }, () => [rr(d0, d1), rr(-0.18, 0.18)]);
      for (let i = 0; i < n * q; i++) {
        const [cd, sl] = c[(R() * 9) | 0], y = y1 - (y1 - y0) * Math.pow(R(), 0.9);
        leaf(x + side * rr(0.03, 0.16), y, -(cd + sl * (y1 - y) + Math.sin(y * 2.3 + cd) * 0.15 + rr(-0.14, 0.14)), side, 0.25, 1.15);
      }
    };
    column(-6.9, -11, 0, 5.0, 6500, 0.44);           // суцільно обвита колона u=600
    column(2.9, -7.2, 0, 4.6, 4200, 0.46);           // права ближня u=1055
    strand(2.42, -11.6, 4.8, 0.2, 0.2, 900);         // ліва грань правої дальньої колони
    strand(-6.15, -6.25, 4.7, 0, 0.24, 1500, 1.2);    // ближня ліва колона, правий край
    onWall(5.75, 7.1, 5.3, 10.1, 2900, W.left + 0.14, 1); // пілон і край вікна u=380–500
    for (let i = 0; i < 500 * q; i++) leaf(rr(-7.1, -6.2), 5.3 + 4.8 * R(), -5.66 + R() * 0.08, 0, 1, 1.1);
    strand(-3.85, -14, 11.3, 2.7, 0.36, 2800, 1.5);  // довга ліана по центру u=742–770
    strand(-4.0, -14.1, 11.3, 6, 0.3, 500, 1.6);
    for (let i = 0; i < 600 * q; i++) leaf(rr(1.7, 2.7) + 0.0, 5.1 - 4.3 * Math.pow(R(), 1.2), W.far + rr(0.05, 0.25), 0, 1, 0.75); // кут u=940
    for (let i = 0; i < 9; i++) strand(-6.05, -rr(6.5, 12), 5.3, rr(3.6, 4.6), 0.1, 70); // пагони через карниз
    strand(-6.4, -15.2, 1.4, 0, 0.35, 260);
    for (const [x, z, r, n] of [[-6.2, -10.7, 1.4, 1700], [2, -11.3, 1.0, 420], [2.2, -7, 0.9, 400], [6.2, -5.4, 0.9, 500]])
      for (let i = 0; i < n * q; i++) { const a = R() * 6.3, k = r * Math.sqrt(R()); leaf(x + Math.cos(a) * k, 0.04 + R() * 0.2 * (1 - k / r) + 0.03, z + Math.sin(a) * k, Math.cos(a), Math.sin(a), 0.9); }
    // плющ на зовнішньому фасаді довкола дверей
    for (let i = 0; i < 2600 * q; i++) { const x = rr(-12, 7), y = 5 * Math.pow(R(), 1.3) * (0.55 + 0.45 * Math.sin(x * 1.3)); if (x > -3.5 && x < -1.1 && y < 2.6) continue; leaf(x, y, W.far - 0.4 - R() * 0.12, 0, -1, 1.3); }
    for (let i = 0; i < 1200 * q; i++) { const x = rr(-6.5, 2.8); leaf(x, 10.4 - R() * R() * 3.2 * (0.5 + 0.5 * Math.sin(x * 2.1)), W.far - 0.4 - R() * 0.12, 0, -1, 1.3); }
    // справжній п'ятикутний лист замість прозорої картинки: чіткі краї без зерна
    const pts = [[0, -0.47], [0.13, -0.19], [0.44, -0.16], [0.28, 0.09], [0.34, 0.37], [0, 0.28], [-0.34, 0.37], [-0.28, 0.09], [-0.44, -0.16], [-0.13, -0.19]];
    const g = new THREE.BufferGeometry(), vp = [0, 0.02, 0.07], ix: number[] = [];
    pts.forEach(([x, y], i) => { vp.push(x, y, -Math.abs(x) * 0.25 - y * y * 0.2); ix.push(0, 1 + ((i + 1) % 10), 1 + i); });
    g.setAttribute("position", new THREE.Float32BufferAttribute(vp, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    chunks.push(ivy);
    ivy.build(scene, g, lit({ side: THREE.DoubleSide }, {
      key: "ivy", vDecl: "varying float vV;", fDecl: "varying float vV;",
      move: "vV=length(position.xy); { float p=wp.x*2.+wp.y*1.3+wp.z*1.7; wp.xyz+=vec3(sin(uTime*1.6+p),.5*sin(uTime*2.3+p*1.7),cos(uTime*1.4+p))*.013*(.4+position.y*position.y*4.)+vec3(sin(uTime*.7+wp.y*.6),0.,cos(uTime*.6+wp.y*.5))*.03*smoothstep(-3.7,-3.9,wp.x)*smoothstep(-4.4,-4.2,wp.x)*smoothstep(11.5,3.,wp.y); }",
      albedo: "diffuseColor.rgb*=.75+vV*1.3;",
      extra: "{ float t=pow(max(dot(normalize(vWP-cameraPosition),normalize(vec3(.15,.8,-.36))),0.),2.); outgoingLight+=diffuseColor.rgb*vec3(.7,.8,.2)*t*.5; }",
    }), true);
    const stems = new CylBatch();
    stems.addBeam([-3.85, 11.6, -14], [-3.9, 2.8, -14], 0.02);
    for (let i = 0; i < 9; i++) { const z = -rr(5.8, 7.1); stems.addBeam([W.left + 0.15, 5.3, z], [W.left + 0.15, 10, z + rr(-0.5, 0.5)], 0.014); }
    const sm = stems.build(M.wood);
    if (sm) scene.add(sm);
  }

  /* ---------- світло ---------- */
  scene.fog = new THREE.FogExp2(0xb9c7a6, 0.0105);
  const sun = new THREE.DirectionalLight(0xffdfae, 11);
  const tgt = V(-4, 0, -20);
  sun.target.position.copy(tgt);
  sun.position.copy(tgt).addScaledVector(SUN, -70);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(low ? 2048 : 4096);
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 46, bottom: -46, near: 1, far: 140 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  {
    const sky: [number, number, number] = [2.9, 3.2, 3.1], warm: [number, number, number] = [5.2, 3.7, 2.0], green: [number, number, number] = [1.9, 2.4, 1.6];
    const e = (x: number, y: number, z: number, nx: number, ny: number, nz: number, area: number, c = sky): Emitter => ({ p: V(x, y, z), n: V(nx, ny, nz), area, c });
    bakeLight([
      ...[7.92, 12.3, 16.55].map((d) => e(-6.35, 7.5, -d, 1, 0, 0, 5)),
      ...[3.7, 7.7, 12.1].map((d) => e(2.7, 7.5, -d, -1, 0, 0, 5)),
      ...[-4.5, -1.9, 1.1].map((x) => e(x, 7.4, -19.4, 0, 0, 1, 6)),
      e(-2.3, 1.2, -19.4, 0, 0, 1, 4.5), e(-5, 1.4, -19.4, 0, 0, 1, 1.5, green), e(0.7, 1, -19.4, 0, 0, 1, 2, green),
      e(-9.8, 1.9, -19.4, 0, 0, 1, 1.4, green), e(5.7, 1, -19.4, 0, 0, 1, 1, green),
      e(-11.7, 1.2, -13.35, 1, 0, 0, 3, green), e(7, 1.6, -11.2, -1, 0, 0, 1.8, green), e(7, 1.6, -5.2, -1, 0, 0, 1.8, green),
      e(-1.5, 11, -16.2, 0, -1, 0, 7),
      e(-2.9, 0.05, -10.6, 0, 1, 0, 5, warm), e(-2.3, 0.05, -15.5, 0, 1, 0, 4, warm),
      e(-9.3, 7.1, -7.2, 0.25, 0, 0.97, 2.4), e(-12.2, 7.1, -7.9, 0.25, 0, 0.97, 2), e(-16.5, 7, -8.9, 0.25, 0, 0.97, 3), e(-19.3, 6.4, -9.5, 0.25, 0, 0.97, 2.4),
    ], [
      [-20, 4.8, -10, -6.2, 5.2, 4.8], [-12.2, 4.75, -19.5, -6.2, 5.2, -5], [2.4, 4.75, -19.5, 7.1, 5.2, 4.8],
      [-6.75, 5.25, -19.5, -6.42, 10.2, -5.75], [-6.75, 9.05, -5.75, -6.42, 10.2, 4.8], [2.78, 5.25, -19.5, 3.1, 10.2, 4.8],
      [-6.4, 4.15, -0.3, 2.75, 4.4, 3.4], ...cols.map(([x, z]) => [x - 0.34, 0, z - 0.34, x + 0.34, 4.75, z + 0.34] as [number, number, number, number, number, number]),
      [-12.5, 0, -19.5, -12.25, 4.7, -9.4], [-12.5, 0, -6, -12.25, 4.7, 4.8],
    ]);
  }

  /* ---------- промені з пролому ---------- */
  const shafts: THREE.Mesh[] = [];
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { k: { value: rr(0.10, 0.24) }, uTime: U.uTime, sd: { value: R() * 9 } },
      vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
      fragmentShader: "varying vec2 vUv; uniform float k,uTime,sd; void main(){ float e=smoothstep(0.,.5,vUv.x)*smoothstep(1.,.5,vUv.x); float a=e*pow(1.-vUv.y,.8)*smoothstep(0.,.04,vUv.y); a*=.8+.2*sin(uTime*.5+sd)+.12*sin(vUv.y*9.-uTime*.35+sd); gl_FragColor=vec4(vec3(1.,.87,.62)*k*a,1.); }",
    }));
    m.userData = { o: V(rr(-3, 0), 11.7, rr(-17.3, -15.2)), w: rr(0.35, 1.3), dir: SUN.clone().add(V(rr(-0.22, 0.22), 0, rr(-0.08, 0.08))).normalize() };
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    scene.add(m);
    shafts.push(m);
  }
  const updateShafts = (eye: THREE.Vector3) => {
    for (const m of shafts) {
      const { o, w, dir } = m.userData as { o: THREE.Vector3; w: number; dir: THREE.Vector3 };
      const x = new THREE.Vector3().crossVectors(dir, eye.clone().sub(o)).normalize();
      const z = new THREE.Vector3().crossVectors(x, dir);
      m.matrix.makeBasis(x.multiplyScalar(w), dir.clone().multiplyScalar(13), z).setPosition(o);
      m.matrixWorldNeedsUpdate = true;
    }
  };

  return { colliders, updateShafts, chunks };
}
