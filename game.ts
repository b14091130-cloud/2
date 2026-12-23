import * as THREE from "three";
import { buildWorld, EYE, PHOTO, W, slantZ, type Box2 } from "./world";
import { buildForest, CENTER, LIMIT, type Forest } from "./forest";
import { Ambience } from "./audio";
import { Post } from "./post";
import { U, groundH } from "./shading";
import type { Chunks } from "./chunks";

export type Mode = "photo" | "walk";
const HEIGHT = 1.65;
const RAD = 0.28;

/** Рівні якості: роздільність, згладжування, світіння, рельєф, частка трави. */
const TIERS = [
  { px: 0.62, aa: 0, bloom: false, hq: 0, grass: 0.12, lod: 0.45 },
  { px: 0.75, aa: 0, bloom: false, hq: 0, grass: 0.25, lod: 0.6 },
  { px: 0.85, aa: 2, bloom: true, hq: 0, grass: 0.45, lod: 0.8 },
  { px: 1, aa: 4, bloom: true, hq: 1, grass: 0.75, lod: 1 },
  { px: 1.35, aa: 4, bloom: true, hq: 1, grass: 1, lod: 1 },
];
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Game {
  readonly touch = matchMedia("(pointer: coarse)").matches;
  mode: Mode = "photo";
  pos = new THREE.Vector3(0, W.platform, 0);
  yaw = 0.5;
  pitch = -0.15;
  stick = { x: 0, y: 0 };
  tier = this.touch ? 1 : 3;
  auto = true;
  fps = 0;
  onStats: (fps: number, tier: number, auto: boolean) => void = () => {};
  private renderer: THREE.WebGLRenderer;
  private post: Post;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(74, 1, 0.06, 220);
  private photoCam = new THREE.PerspectiveCamera(60, 1, 0.06, 220);
  private mixCam = new THREE.PerspectiveCamera(60, 1, 0.06, 220);
  private colliders: Box2[] = [];
  private forest!: Forest;
  private chunks: Chunks[] = [];
  private shafts: (e: THREE.Vector3) => void = () => {};
  private keys = new Set<string>();
  private vel = new THREE.Vector2();
  private bob = 0;
  private stepAcc = 0;
  private roll = 0;
  private dip = 0;
  private dipV = 0;
  private hop = 0;
  private hopV = 0;
  private sprint = 0;
  private intro = 0;
  private last = 0;
  private time = 0;
  private frame = 0;
  private audio = new Ambience();
  private muted = false;
  private off = new AbortController();
  private dead = false;
  // автопідбір якості
  private samples: number[] = [];
  private settle = 2;
  private probe: { from: number; ms: number } | null = null;
  private cap = 0;
  private ceiling = TIERS.length - 1;

  constructor(private canvas: HTMLCanvasElement, private onMode: (m: Mode) => void) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: false, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.post = new Post(this.renderer);
    this.cam.rotation.order = this.mixCam.rotation.order = "YXZ";
    this.photoCam.position.set(0, EYE, 0);
  }

  async init() {
    const [w, f] = await Promise.all([buildWorld(this.scene, this.touch), buildForest(this.scene, this.touch)]);
    if (this.dead) return;
    this.colliders = w.colliders;
    this.shafts = w.updateShafts;
    this.forest = f;
    this.chunks = [...w.chunks, ...f.chunks];
    // уся сцена статична: матриці, тіні й відбиття рахуємо один раз
    this.scene.updateMatrixWorld(true);
    this.scene.traverse((o) => { o.matrixAutoUpdate = false; });
    this.scene.matrixWorldAutoUpdate = true;
    const r = this.renderer;
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = true;
    const rt = new THREE.WebGLCubeRenderTarget(this.touch ? 256 : 512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cc = new THREE.CubeCamera(0.1, 200, rt);
    cc.position.set(-2, 1.7, -9);
    cc.updateMatrixWorld(true);
    cc.update(r, this.scene);
    U.uEnv.value = rt.texture;

    const o = { signal: this.off.signal };
    addEventListener("resize", () => this.resize(), o);
    addEventListener("keydown", (e) => {
      if (this.mode === "walk" && (e.code === "Space" || e.code.startsWith("Arrow"))) e.preventDefault();
      if (!e.repeat) {
        if (e.code === "KeyM") this.audio.setMuted((this.muted = !this.muted));
        if (e.code === "KeyG") this.nextQuality();
        if (this.mode === "walk") {
          if (e.code === "KeyF") this.toPhotoSpot();
          if (e.code === "Space") this.jump();
        }
      }
      this.keys.add(e.code);
    }, o);
    addEventListener("keyup", (e) => this.keys.delete(e.code), o);
    addEventListener("blur", () => this.keys.clear(), o);
    document.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement === this.canvas) this.look(e.movementX * 0.0021, e.movementY * 0.0021);
    }, o);
    document.addEventListener("pointerlockchange", () => this.setMode(document.pointerLockElement === this.canvas ? "walk" : "photo"), o);
    document.addEventListener("visibilitychange", () => { this.samples = []; this.settle = 1; }, o);
    this.resize();
    r.setAnimationLoop((t) => this.tick(t));
  }

  private setMode(m: Mode) {
    if (m === "walk") this.intro = 1;
    this.mode = m;
    this.keys.clear();
    this.stick = { x: 0, y: 0 };
    this.vel.set(0, 0);
    this.samples = [];
    this.settle = 2;
    this.onMode(m);
  }
  enter() {
    this.audio.start();
    if (this.touch) this.setMode("walk");
    else void Promise.resolve(this.canvas.requestPointerLock()).catch(() => undefined);
  }
  leave() { if (this.touch) this.setMode("photo"); else document.exitPointerLock(); }
  look(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - dy));
  }
  jump() { if (this.hop === 0 && this.hopV === 0) { this.hopV = 3.9; this.dipV = -0.5; } }
  toPhotoSpot() { this.pos.set(0, W.platform, 0); this.yaw = 0.5; this.pitch = -0.15; this.vel.set(0, 0); }
  /** G: авто → 1 → … → 5 → авто. */
  nextQuality() {
    if (this.auto) { this.auto = false; this.setTier(0); }
    else if (this.tier < TIERS.length - 1) this.setTier(this.tier + 1);
    else { this.auto = true; this.cap = 0; this.ceiling = TIERS.length - 1; this.probe = null; this.setTier(3); }
  }
  setTier(t: number) {
    this.tier = Math.max(0, Math.min(TIERS.length - 1, t));
    this.resize();
    this.samples = [];
    this.settle = 0.7;
  }

  private resize() {
    const t = TIERS[this.tier], w = innerWidth, h = innerHeight;
    // понад ~3.7 Мпкс картинка вже не стає кращою, лише повільнішою
    const px = Math.min(t.px * Math.min(devicePixelRatio || 1, 1.5), Math.sqrt(3.7e6 / (w * h)));
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.max(2, Math.round(w * px)), Math.max(2, Math.round(h * px)), false);
    this.post.resize(this.canvas.width, this.canvas.height, t.aa);
    U.uHQ.value = t.hq;
    const g = this.forest.grass.geometry as THREE.InstancedBufferGeometry;
    g.instanceCount = Math.round(this.forest.grassFull * t.grass);
    this.forest.crowns(0.45 + 0.55 * t.lod);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    // проєкція фото, доповнена до повного екрана
    const { u0, v0, f, w: pw, top, bottom } = PHOTO, n = 0.06, F = 220;
    const a = Math.max(w / h, 1.5), hh = Math.max(bottom - top, pw / a), mid = (top + bottom) / 2, vw = Math.min(pw, (hh * w) / h), l = (pw - vw) * 0.55;
    this.photoCam.projectionMatrix.makePerspective(((l - u0) / f) * n, ((l + vw - u0) / f) * n, ((v0 - (mid - hh / 2)) / f) * n, ((v0 - (mid + hh / 2)) / f) * n, n, F);
    this.photoCam.projectionMatrixInverse.copy(this.photoCam.projectionMatrix).invert();
  }

  /** Ціль 120 FPS або максимум монітора, якщо він повільніший. */
  private tune(ms: number) {
    if (document.hidden) return;
    if (this.settle > 0) { this.settle -= ms / 1000; return; }
    this.samples.push(ms);
    const n = this.samples.length;
    if (n < 70 && !(n >= 6 && this.samples.reduce((a, b) => a + b) > 1500)) return;
    const s = this.samples.sort((a, b) => a - b), med = s[n >> 1], slow = s[Math.floor(n * 0.88)];
    this.samples = [];
    this.fps = 1000 / med;
    this.onStats(Math.round(this.fps), this.tier, this.auto);
    if (!this.auto) return;
    if (med > 40 && this.tier > 0) { this.probe = null; this.ceiling = Math.max(1, this.tier - 1); this.setTier(0); return; } // дуже слабкий пристрій
    const goal = this.cap || 1000 / 118;
    if (this.probe) {
      // нижча якість не прискорила — отже, стеля в моніторі, повертаємо красу
      if (med > this.probe.ms * 0.93) { this.cap = this.probe.ms * 1.06; const b = this.probe.from; this.probe = null; this.setTier(b); return; }
      this.probe = null;
    }
    if (med > goal * 1.04 && this.tier > 0) {
      const from = this.tier;
      if (!this.cap) this.probe = { from, ms: med };
      else this.ceiling = from - 1;
      this.setTier(from - (med > goal * 1.8 ? 2 : 1));
    } else if (slow < goal * 1.03 && this.tier < this.ceiling && med < goal * 0.8) this.setTier(this.tier + 1);
  }

  /* ---------- фізика ---------- */
  private floors(x: number, z: number): number[] {
    if (z > 3.4) {
      if (x > 1.6) return x < W.right ? [W.platform] : [0];
      if (x > -5) return [((x + 5) / 6.6) * W.platform];
    }
    if (x < W.left) return [0, W.balcony];
    if (x < W.right && z > -0.05) {
      if (x < -5.2 && z > 0.8 && z < 2.2) return [0, W.platform + ((-5.2 - x) / 1.2) * 0.8];
      return [0, W.platform];
    }
    return [0];
  }
  private isOut(x: number, z: number) {
    const main = x > W.outL - 0.35 - RAD && x < W.outR + 0.35 + RAD && z > W.far - 0.35 - RAD && z < W.back + 0.3 + RAD;
    const annex = x > W.balconyL - 0.3 - RAD && x < W.outL && z > -10.5 - RAD && z < W.back + 0.3 + RAD;
    return !main && !annex;
  }
  private free(x: number, z: number, y: number): number | null {
    if (y < 4 && this.isOut(x, z)) {
      if (Math.hypot(x - CENTER.x, z - CENTER.y) > LIMIT) return null;
      for (const t of this.forest.trees) { const dx = x - t.x, dz = z - t.z, k = t.r + RAD; if (dx * dx + dz * dz < k * k) return null; }
      return groundH(x, z);
    }
    let best: number | null = null;
    for (const f of this.floors(x, z)) if (Math.abs(f - y) <= 0.45 && (best === null || f > best)) best = f;
    if (best === null || z > W.back - RAD) return null;
    if (y > 5 && x < W.left && x > W.left - RAD && z < 0.8) return null; // перила
    if (y > 4 && x < W.left) {
      if (x < W.balconyL + RAD || z < slantZ(x) + RAD + 0.1) return null;
    } else if (y > 4 && x > W.right - RAD) return null;
    else if (y < 4) {
      const exit = x > -3.19 + RAD && x < -1.42 - RAD; // дальні двері в ліс
      if ((z < W.far + RAD && !exit) || x > W.outR - RAD) return null;
      if (x < W.outL + RAD) {
        const door = (z < -6.05 - RAD && z > -7.85 + RAD) || (z < -8.7 && z > -9.2);
        const room = x < W.outL - 0.35 - RAD && x > W.roomL + RAD && z < -4 - RAD && z > -10 + RAD;
        if ((!door && !room) || x < W.roomL + RAD) return null;
      }
    }
    for (const c of this.colliders) {
      if (c.y1 < y + 0.3 || c.y0 > y + 1.7) continue;
      const dx = x - Math.max(c.x0, Math.min(x, c.x1)), dz = z - Math.max(c.z0, Math.min(z, c.z1));
      if (dx * dx + dz * dz < RAD * RAD) return null;
    }
    return best;
  }
  step(dt: number, ix: number, iy: number, run: boolean) {
    const l = Math.max(1, Math.hypot(ix, iy)), sp = run ? 5.2 : 2.7;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = 1 - Math.exp(-9 * dt);
    this.vel.x += (((-s * iy + c * ix) / l) * sp - this.vel.x) * k;
    this.vel.y += (((-c * iy - s * ix) / l) * sp - this.vel.y) * k;
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.y * dt;
    let f = this.free(nx, this.pos.z, this.pos.y);
    if (f !== null) { this.pos.x = nx; this.pos.y = f; } else this.vel.x = 0;
    f = this.free(this.pos.x, nz, this.pos.y);
    if (f !== null) { this.pos.z = nz; this.pos.y = f; } else this.vel.y = 0;
  }

  /** Камера: хода, нахил у повороті, присідання від приземлення, розгін. */
  private animate(dt: number, ix: number, run: boolean) {
    const v = this.vel.length(), near = (k: number) => 1 - Math.exp(-k * dt);
    this.bob += v * dt * (run ? 2.5 : 3.1);
    this.stepAcc += v * dt;
    if (this.stepAcc > (run ? 2 : 1.35) && this.hop === 0) { this.stepAcc = 0; this.audio.step("stone", run ? 1.1 : 0.8); }
    if (this.hopV !== 0 || this.hop > 0) {
      this.hopV -= 11.5 * dt;
      this.hop += this.hopV * dt;
      if (this.hop <= 0) { this.dipV += this.hopV * 0.32; this.hop = this.hopV = 0; this.audio.step("stone", 1.3); }
    }
    this.dipV += (-this.dip * 130 - this.dipV * 15) * dt;
    this.dip += this.dipV * dt;
    this.sprint += ((run && v > 3 ? 1 : 0) - this.sprint) * near(5);
    this.roll += (-ix * 0.014 * Math.min(1, v / 2.5) - this.roll) * near(6);
    const amp = Math.min(1, v / 2.6) * (this.hop > 0 ? 0 : 1), a = 0.022 + 0.02 * this.sprint;
    const ey = this.pos.y + HEIGHT, c = this.cam;
    const base = c.userData.y === undefined || Math.abs(c.userData.y - ey) > 1 ? ey : c.userData.y + (ey - c.userData.y) * near(13);
    c.userData.y = base;
    const side = Math.sin(this.bob) * a * 0.7 * amp;
    c.position.set(this.pos.x + Math.cos(this.yaw) * side, base + this.hop + this.dip - Math.abs(Math.cos(this.bob)) * a * amp + Math.sin(this.time * 1.4) * 0.004, this.pos.z - Math.sin(this.yaw) * side);
    c.rotation.set(this.pitch + this.dip * 0.12 + Math.sin(this.bob * 2) * 0.0016 * amp, this.yaw, this.roll + Math.sin(this.bob) * 0.0028 * amp);
    const fov = 74 + this.sprint * 8;
    if (Math.abs(c.fov - fov) > 0.02) { c.fov = fov; c.updateProjectionMatrix(); }
  }

  private tick(t: number) {
    const raw = t - this.last || 16, dt = Math.min(0.1, raw / 1000);
    this.last = t;
    this.time += dt;
    this.frame++;
    U.uTime.value = this.time;
    this.audio.tick(dt);
    this.tune(raw);
    let cam: THREE.PerspectiveCamera = this.photoCam;
    if (this.mode === "photo") {
      cam.position.set(Math.sin(this.time * 0.25) * 0.05, EYE + Math.sin(this.time * 0.33) * 0.03, 0);
    } else {
      const K = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
      const ix = K("KeyD", "ArrowRight") - K("KeyA", "ArrowLeft") + this.stick.x;
      const iy = K("KeyW", "ArrowUp") - K("KeyS", "ArrowDown") + this.stick.y;
      const run = (!!K("ShiftLeft", "ShiftRight") || this.stick.y > 0.95) && iy > 0.1;
      const n = Math.ceil(dt / 0.017);
      for (let i = 0; i < n; i++) this.step(dt / n, ix, iy, run);
      this.animate(dt, ix, run);
      cam = this.cam;
      if (this.intro > 0) {
        // плавний переліт від кадру фото до очей гравця
        this.intro = Math.max(0, this.intro - dt / 1.6);
        const k = ease(1 - this.intro), m = this.mixCam, A = this.photoCam.projectionMatrix.elements, B = this.cam.projectionMatrix.elements;
        m.position.lerpVectors(this.photoCam.position, this.cam.position, k);
        m.quaternion.slerpQuaternions(this.photoCam.quaternion, this.cam.quaternion, k);
        for (let i = 0; i < 16; i++) m.projectionMatrix.elements[i] = A[i] + (B[i] - A[i]) * k;
        m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
        cam = m;
      }
    }
    const e = cam.position, out = e.z < -19.6 || e.x > 7.4 || e.x < -20.3 || e.z > 5.1;
    U.uPlayer.value.set(e.x, this.pos.y, e.z);
    this.forest.grass.visible = out || (e.z < -9 && e.y < 4);
    this.forest.leavesFx.visible = out || e.z < -9;
    if (this.frame % 12 === 1) for (const c of this.chunks) c.lod(e, TIERS[this.tier].lod);
    this.shafts(e);
    this.exposure += ((out ? 0.8 : 1.3) - this.exposure) * (1 - Math.exp(-2.2 * dt)); // око звикає до світла
    this.post.render(this.scene, cam, TIERS[this.tier].bloom, this.exposure);
  }
  private exposure = 1.18;

  dispose() {
    this.dead = true;
    this.off.abort();
    this.renderer.setAnimationLoop(null);
    this.audio.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}
