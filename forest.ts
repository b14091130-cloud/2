import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Chunks } from "./chunks";
import { GLSL_GROUND, U, groundH, lit, pathX } from "./shading";
import forestUrl from "../assets/forest.jpg";
import barkUrl from "../assets/bark.jpg";
import foliageUrl from "../assets/foliage.webp";

let seed = 90210;
const R = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rr = (a: number, b: number) => a + (b - a) * R();
export const LIMIT = 58;
export const CENTER = new THREE.Vector2(-5, -14);

/** Крона/кущ з карток листя; нормалі йдуть від центра, тому об'єм виглядає м'яким. */
function clumps(list: { p: THREE.Vector3; s: number; c: THREE.Vector3 }[]) {
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  const parts = list.map(({ p, s, c }) => {
    const g = new THREE.PlaneGeometry(s, s);
    g.rotateZ(R() * 6.3); g.rotateX(rr(-0.7, 0.7)); g.rotateY(R() * 6.3);
    g.translate(p.x, p.y, p.z);
    const P = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      v.set(P.getX(i), P.getY(i), P.getZ(i)).sub(c).normalize();
      n.setXYZ(i, v.x, v.y * 0.8 + 0.35, v.z);
    }
    return g;
  });
  return mergeGeometries(parts)!;
}

function makeTree(h: number, crown: number, cards: number) {
  const wood: THREE.BufferGeometry[] = [];
  const bend = new THREE.Vector3(rr(-0.6, 0.6), 0, rr(-0.6, 0.6));
  const at = (t: number) => new THREE.Vector3(bend.x * t * t, h * t - 0.3, bend.z * t * t);
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number) => {
    const l = a.distanceTo(b), g = new THREE.CylinderGeometry(r1, r0, l, seg, 1, true);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(r0 * 6)), (uv.getY(i) * l) / 1.6);
    g.translate(0, l / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    g.translate(a.x, a.y, a.z);
    wood.push(g);
  };
  const r = h * 0.022;
  limb(at(0), at(0.06), r * 1.7, r * 1.05, 9);
  for (let i = 0; i < 4; i++) limb(at(0.06 + i * 0.21), at(0.06 + (i + 1) * 0.21), r * (1.05 - i * 0.22), r * (0.83 - i * 0.22), 8);
  const list: { p: THREE.Vector3; s: number; c: THREE.Vector3 }[] = [];
  const mid = at(0.72);
  for (let i = 0; i < 9; i++) {
    const t = rr(0.38, 0.86), a = i * 2.4 + rr(-0.3, 0.3), o = at(t);
    const e = o.clone().add(new THREE.Vector3(Math.cos(a), rr(0.35, 0.8), Math.sin(a)).multiplyScalar(crown * rr(0.6, 0.95) * (1.2 - t * 0.5)));
    limb(o, e, r * 0.42, r * 0.1, 5);
    for (let k = 0; k < cards / 9; k++) list.push({ p: e.clone().lerp(o, R() * 0.45).add(new THREE.Vector3(rr(-1, 1), rr(-0.6, 0.9), rr(-1, 1)).multiplyScalar(crown * 0.3)), s: rr(1.7, 3.0), c: mid });
  }
  for (let k = 0; k < cards / 5; k++) list.push({ p: at(rr(0.8, 1.02)).add(new THREE.Vector3(rr(-1, 1), 0, rr(-1, 1)).multiplyScalar(crown * 0.4)), s: rr(1.6, 2.6), c: mid });
  return { wood: mergeGeometries(wood)!, leaves: clumps(list) };
}

export interface Forest {
  trees: { x: number; z: number; r: number }[];
  chunks: Chunks[];
  /** Частка карток листя в кронах (0..1): дерева завжди цілі, лише рідші. */
  crowns(k: number): void;
  grass: THREE.Mesh;
  grassFull: number;
  leavesFx: THREE.Object3D;
}

export async function buildForest(scene: THREE.Scene, low: boolean): Promise<Forest> {
  const L = new THREE.TextureLoader();
  const [ground, bark, foliage] = await Promise.all([forestUrl, barkUrl, foliageUrl].map((u) => L.loadAsync(u)));
  for (const t of [ground, bark, foliage]) { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; }
  ground.wrapS = ground.wrapT = bark.wrapS = bark.wrapT = THREE.RepeatWrapping;

  /* ---------- небо ---------- */
  const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uTime: U.uTime },
    vertexShader: "varying vec3 d; void main(){ d=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position=p.xyww; }",
    fragmentShader: /* glsl */ `
      varying vec3 d; uniform float uTime;
      float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        vec3 v=normalize(d); float y=max(v.y,0.);
        vec3 c=mix(vec3(1.25,1.18,.98),vec3(.24,.48,.92),pow(y,.55));
        vec3 s=normalize(vec3(.15,.8,-.36)); float k=max(dot(v,s),0.);
        c+=vec3(1.,.8,.5)*(pow(k,8.)*.5+pow(k,900.)*30.);
        vec2 q=v.xz/(y+.18)*1.4+uTime*.008;
        float f=n(q)*.5+n(q*2.1)*.27+n(q*4.3)*.15+n(q*8.7)*.08;
        c=mix(c,vec3(1.45,1.4,1.32),smoothstep(.5,.78,f)*smoothstep(.02,.25,v.y)*.85);
        gl_FragColor=vec4(c,1.);
      }`,
  }));
  sky.renderOrder = 5;
  sky.frustumCulled = false;
  scene.add(sky);

  /* ---------- земля ---------- */
  {
    const g = new THREE.PlaneGeometry(190, 190, low ? 90 : 130, low ? 90 : 130).rotateX(-Math.PI / 2).translate(CENTER.x, 0, CENTER.y);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, groundH(p.getX(i), p.getZ(i)) - 0.03);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, lit({}, {
      key: "ground", uniforms: { tG: { value: ground } }, fDecl: `uniform sampler2D tG; ${GLSL_GROUND}`,
      albedo: /* glsl */ `
        vec3 a=texture2D(tG,vWP.xz*.27).rgb, b=texture2D(tG,vWP.zx*.071+.3).rgb;
        vec3 c=a*mix(.7,1.5,b.g);
        float pd=pathD(vWP.xz)+(vn(vWP.xz*1.7)-.5)*.9;
        c=mix(vec3(.17,.115,.07)*(.6+a.r*1.6), c, smoothstep(.5,1.5,pd));
        c=mix(c*.75,c,smoothstep(0.,1.6,bDist(vWP.xz)));
        diffuseColor.rgb=c;`,
    }));
    m.receiveShadow = true;
    scene.add(m);
  }

  /* ---------- дерева ---------- */
  const wind = (amp: number) => `
    { float ph=wp.x*.35+wp.z*.27, sw=${amp.toFixed(3)}*smoothstep(1.,9.,wp.y);
      wp.x+=sw*(sin(uTime*1.1+ph)+.4*sin(uTime*2.7+ph*2.3)); wp.z+=sw*.7*cos(uTime*.9+ph*1.3); }`;
  const barkM = lit({ map: bark }, { key: "bark", move: wind(0.05), albedo: "diffuseColor.rgb*=.8; diffuseColor.rgb=mix(diffuseColor.rgb*vec3(.7,1.,.45),diffuseColor.rgb,smoothstep(0.,1.6,vWP.y));" });
  const leafM = lit({ map: foliage, side: THREE.DoubleSide, alphaTest: 0.35, alphaToCoverage: true }, {
    key: "foliage",
    move: `${wind(0.12)} wp.xyz+=.035*sin(uTime*vec3(3.1,2.7,3.5)+position.yzx*3.+wp.x);`,
    albedo: "{ float l=dot(diffuseColor.rgb,vec3(.3,.6,.1)); diffuseColor.rgb=mix(vec3(l),diffuseColor.rgb,.62)*vec3(.50,.43,.36)*(.72+.5*vn(vWP.xz*.5+vWP.y*.4)); }",
    // односторонні нормалі від центра крони + просвічування сонця
    normal: "wn = normalize((vec4(vNormal,0.)*viewMatrix).xyz);",
    extra: `{ vec3 V=normalize(vWP-cameraPosition); float t=pow(max(dot(V,normalize(vec3(.15,.8,-.36))),0.),2.5);
      outgoingLight+=diffuseColor.rgb*vec3(1.25,1.05,.35)*(.10+t*1.9); }`,
  });
  const kinds = [makeTree(11, 3.6, 54), makeTree(14, 3.9, 60), makeTree(8.5, 3.2, 45)];
  const trees: Forest["trees"] = [];
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const wc = kinds.map(() => new Chunks(24, 1, 1)), lc = kinds.map(() => new Chunks(24, 70, low ? 0.6 : 0.99));
  const bd = (x: number, z: number) => Math.hypot(Math.max(-20.3 - x, 0, x - 7.5), Math.max(-19.9 - z, 0, z - 5.1));
  const count = low ? 130 : 210;
  for (let i = 0, tries = 0; i < count && tries < 6000; tries++) {
    const a = R() * 6.283, d = Math.sqrt(R()) * 84, x = CENTER.x + Math.cos(a) * d, z = CENTER.y + Math.sin(a) * d;
    if (bd(x, z) < 5 || (z < -19 && z > -62 && Math.abs(x - pathX(z)) < 2.6)) continue;
    if (Math.hypot(x - pathX(-54), z + 54) < 8) continue; // галявина
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 3.6)) continue;
    const k = i % 3, s = rr(0.8, 1.3);
    M.compose(P.set(x, groundH(x, z), z), Q.setFromAxisAngle(UP, R() * 6.3), S.set(s, s * rr(0.9, 1.15), s));
    wc[k].add(M, new THREE.Color().setScalar(rr(0.75, 1.1)));
    lc[k].add(M, new THREE.Color().setHSL(rr(0.14, 0.27), rr(0.1, 0.35), rr(0.5, 0.78)));
    trees.push({ x, z, r: 0.35 * s });
    i++;
  }
  kinds.forEach((k, i) => { wc[i].build(scene, k.wood, barkM, true); lc[i].build(scene, k.leaves, leafM, true); });

  /* ---------- кущі та папороть ---------- */
  const mkBush = (n: number, w: number, h: number) => clumps(Array.from({ length: n }, () => ({ p: new THREE.Vector3(rr(-w, w), rr(0.15, h), rr(-w, w)), s: rr(0.7, 1.3), c: new THREE.Vector3(0, -0.2, 0) })));
  const bush = new Chunks(20, 60, 0.7);
  const nb = low ? 160 : 330;
  for (let i = 0; i < nb; i++) {
    let x: number, z: number;
    if (i % 3 === 0) { // під стінами
      const e = R();
      if (e < 0.45) { x = rr(-20, 8); z = -20.9 - R() * 1.4; } else if (e < 0.7) { x = 8.6 + R(); z = rr(-20, 5); } else if (e < 0.85) { x = -21.4 - R(); z = rr(-10, 5); } else { x = rr(-20, 8); z = 6.3 + R(); }
      if (z < -19 && Math.abs(x - pathX(z)) < 2) continue;
    } else {
      const a = R() * 6.283, d = Math.sqrt(R()) * 70; x = CENTER.x + Math.cos(a) * d; z = CENTER.y + Math.sin(a) * d;
      if (bd(x, z) < 2 || (z < -19 && z > -62 && Math.abs(x - pathX(z)) < 1.8)) continue;
    }
    const s = rr(0.7, 1.7);
    M.compose(P.set(x, groundH(x, z) - 0.1, z), Q.setFromAxisAngle(UP, R() * 6.3), S.set(s, s * rr(0.7, 1.2), s));
    bush.add(M, new THREE.Color().setHSL(rr(0.14, 0.28), rr(0.1, 0.35), rr(0.32, 0.6)));
  }
  bush.build(scene, mkBush(16, 0.7, 1.0), leafM, true);

  /* ---------- далека стіна лісу, щоб обрій не був порожнім ---------- */
  {
    const far = new Chunks(60, 1, 1);
    for (let i = 0; i < 240; i++) {
      const a = (i / 240) * 6.283, d = rr(80, 90), s = rr(9, 14);
      M.compose(P.set(CENTER.x + Math.cos(a) * d, (i % 2) * 6 + rr(1, 4), CENTER.y + Math.sin(a) * d), Q.setFromAxisAngle(UP, -a - Math.PI / 2), S.set(s, s, 1));
      far.add(M, new THREE.Color().setHSL(rr(0.18, 0.28), 0.2, rr(0.25, 0.4)));
    }
    const back = new THREE.Mesh(new THREE.CylinderGeometry(91, 91, 14, 40, 1, true), new THREE.MeshBasicMaterial({ color: 0x141c0c, side: THREE.BackSide }));
    back.position.set(CENTER.x, 3, CENTER.y);
    scene.add(back);
    far.build(scene, new THREE.PlaneGeometry(1, 1), leafM, false, false);
  }

  /* ---------- камені й повалені стовбури ---------- */
  {
    const ico = new THREE.IcosahedronGeometry(1, 4); ico.deleteAttribute("uv"); ico.deleteAttribute("normal");
    const g = mergeVertices(ico), p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 1 + 0.22 * Math.sin(v.x * 4 + 1) * Math.cos(v.y * 3.3) + 0.15 * Math.sin(v.z * 6); p.setXYZ(i, v.x * k, v.y * k * 0.7, v.z * k); }
    g.computeVertexNormals();
    const rocks = new Chunks(40, 60, 1);
    for (let i = 0; i < 60; i++) {
      const z = rr(-66, 14), x = i < 14 ? pathX(-54) + Math.cos(i) * rr(5, 7.5) : rr(-50, 40), zz = i < 14 ? -54 + Math.sin(i) * rr(5, 7.5) : z;
      if (bd(x, zz) < 3 || (Math.abs(x - pathX(zz)) < 2 && zz < -19)) continue;
      const s = Math.pow(R(), 2) * 1.1 + 0.18;
      M.compose(P.set(x, groundH(x, zz), zz), Q.setFromAxisAngle(UP, R() * 6), S.set(s, s * rr(0.7, 1.2), s));
      rocks.add(M, new THREE.Color().setHSL(0.11, 0.1, rr(0.12, 0.24)));
      if (s > 0.55) trees.push({ x, z: zz, r: s * 0.95 });
    }
    rocks.build(scene, g, lit({}, { key: "rock", uniforms: { tG: { value: ground } }, fDecl: "uniform sampler2D tG;", albedo: "{ float n=dot(texture2D(tG,vWP.xz*.55+vWP.y*.3).rgb,vec3(.6))+dot(texture2D(tG,vWP.zy*.8).rgb,vec3(.5)); diffuseColor.rgb*=.35+n*1.9; }", normal: "diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.045,.07,.018),smoothstep(.35,.95,wn.y+(diffuseColor.g-.12)*3.)*.6);" }), true);
    for (const [x, z, a, l] of [[pathX(-54) - 2.5, -56, 0.4, 5], [-9, -30, 1.9, 6], [6, -38, 0.9, 7], [16, -8, 1.3, 6]]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, l, 10).rotateZ(Math.PI / 2), barkM);
      c.position.set(x, groundH(x, z) + 0.2, z); c.rotation.y = a; c.castShadow = c.receiveShadow = true;
      scene.add(c);
      for (let q = -l / 2; q <= l / 2; q += 0.6) trees.push({ x: x + Math.cos(a) * q, z: z - Math.sin(a) * q, r: 0.3 });
    }
  }

  /* ---------- трава: поле навколо гравця, повністю в шейдері ---------- */
  const grassFull = low ? 6000 : 26000;
  const grass = (() => {
    const verts: number[] = [], idx: number[] = [];
    for (let b = 0; b < 3; b++) {
      const a = b * 2.1, ox = Math.cos(a) * 0.07, oz = Math.sin(a) * 0.07, w = 0.0085, c = Math.cos(a + 0.8), s = Math.sin(a + 0.8), o = verts.length / 3;
      for (const [k, y, l] of [[-1, 0, 0], [1, 0, 0], [-0.75, 0.55, 0.06], [0.75, 0.55, 0.06], [0, 1, 0.2]]) verts.push(ox + c * w * k - s * l, y * (1 - b * 0.14), oz + s * w * k + c * l);
      idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(verts.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(idx);
    const o = new Float32Array(grassFull * 4);
    for (let i = 0; i < o.length; i++) o[i] = R();
    g.setAttribute("aO", new THREE.InstancedBufferAttribute(o, 4));
    g.instanceCount = grassFull;
    const m = new THREE.Mesh(g, lit({ side: THREE.DoubleSide }, {
      key: "grass", vDecl: `attribute vec4 aO; varying vec2 vG; ${GLSL_GROUND}`, fDecl: "varying vec2 vG;",
      move: /* glsl */ `
        { float D=26.0; vec2 c=mod(aO.xy*D-uPlayer.xz+D*.5,D)-D*.5+uPlayer.xz;
          float d=distance(c,uPlayer.xz);
          float k=(1.-smoothstep(D*.32,D*.5,d))*smoothstep(.1,.9,bDist(c))*smoothstep(.7,1.6,pathD(c)+aO.z*.5);
          float a=aO.w*6.283, h=(.16+.34*aO.z*aO.z)*k*(.55+.9*sin(c.x*.6)*sin(c.y*.5)*.5+.25);
          vec3 q=position; q.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*q.xz*(1.+aO.z+d*.16)*step(.01,k); q.y*=h;
          float t=position.y*position.y;
          vec2 wnd=vec2(sin(uTime*1.7+c.x*.45+c.y*.3),cos(uTime*1.3+c.y*.5))*.07+sin(uTime*4.+aO.w*20.)*.012;
          vec2 away=c-uPlayer.xz; float ad=length(away)+.01;
          wnd+=away/ad*.30*smoothstep(.9,.1,ad);
          wp=vec4(c.x+q.x+wnd.x*t, groundH(c)+q.y-.03, c.y+q.z+wnd.y*t, 1.);
          vG=vec2(position.y,aO.z); }`,
      albedo: "diffuseColor.rgb=mix(vec3(.02,.032,.009),mix(vec3(.075,.125,.028),vec3(.17,.165,.065),vG.y*vG.y*vG.y),vG.x);",
      normal: "wn=vec3(0.,1.,0.);",
    }));
    m.frustumCulled = false;
    m.receiveShadow = true;
    scene.add(m);
    return m;
  })();

  /* ---------- листопад і птахи ---------- */
  const leavesFx = new THREE.Group();
  {
    const n = low ? 60 : 160, o = new Float32Array(n * 4);
    for (let i = 0; i < o.length; i++) o[i] = R();
    const base = new THREE.PlaneGeometry(0.055, 0.035), g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute("position", base.attributes.position); g.setAttribute("normal", base.attributes.normal);
    g.setAttribute("aO", new THREE.InstancedBufferAttribute(o, 4));
    g.instanceCount = n;
    const m = new THREE.Mesh(g, lit({ side: THREE.DoubleSide }, {
      key: "fall", vDecl: `attribute vec4 aO; varying float vR; ${GLSL_GROUND}`, fDecl: "varying float vR;",
      move: `{ float D=24.; float t=uTime*(.5+aO.w*.4);
        vec3 c=vec3(aO.x*D+sin(t*1.3+aO.w*9.)*.7+uTime*.25, 7.-mod(aO.z*7.+t,7.), aO.y*D+cos(t+aO.x*9.)*.6);
        c.xz=mod(c.xz-uPlayer.xz+D*.5,D)-D*.5+uPlayer.xz;
        float a=t*3.+aO.x*6.,b=t*2.2; vec3 q=position*step(.6,bDist(c.xz));
        q.yz=mat2(cos(a),-sin(a),sin(a),cos(a))*q.yz; q.xz=mat2(cos(b),-sin(b),sin(b),cos(b))*q.xz;
        wp=vec4(c+q+vec3(0.,groundH(c.xz),0.),1.); vR=aO.w; }`,
      albedo: "diffuseColor.rgb=mix(vec3(.13,.14,.03),vec3(.20,.10,.03),vR);", normal: "wn=vec3(0.,1.,0.);",
    }));
    m.frustumCulled = false;
    leavesFx.add(m);
    const bg = new THREE.InstancedBufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, -0.18, -0.55, 0, 0.05, 0, 0, 0.16, 0, 0, -0.18, 0, 0, 0.16, 0.55, 0, 0.05], 3));
    bg.setAttribute("aO", new THREE.InstancedBufferAttribute(Float32Array.from({ length: 56 }, () => R()), 4));
    bg.instanceCount = 14;
    const birds = new THREE.Mesh(bg, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { uTime: U.uTime },
      vertexShader: `attribute vec4 aO; uniform float uTime; void main(){ vec3 p=position;
        p.y+=abs(p.x)*sin(uTime*(8.+aO.w*4.)+aO.x*9.)*.8;
        float a=uTime*.16+aO.x*.9+step(.5,aO.w)*3.1, r=20.+aO.y*9.;
        p.xz=mat2(cos(a),sin(a),-sin(a),cos(a))*p.zx;
        gl_Position=projectionMatrix*viewMatrix*vec4(p+vec3(-3.+cos(a)*r,19.+aO.z*6.,-24.+sin(a)*r),1.); }`,
      fragmentShader: "void main(){ gl_FragColor=vec4(.03,.03,.04,1.); }",
    }));
    birds.frustumCulled = false;
    scene.add(birds);
  }
  scene.add(leavesFx);
  return { trees, chunks: [bush],
    crowns: (k) => kinds.forEach(({ leaves }) => leaves.setDrawRange(0, Math.floor((leaves.index!.count * k) / 6) * 6)),
    grass, grassFull, leavesFx };
}
