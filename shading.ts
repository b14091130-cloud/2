import * as THREE from "three";

/**
 * Освітлення: одне сонце зі статичною тінню + запечений 3D-об'єм відбитого світла.
 * Замість восьми ламп на кожен піксель шейдер робить дві вибірки з об'єму.
 */
const MIN = new THREE.Vector3(-20.6, -0.3, -20.7);
const MAX = new THREE.Vector3(8, 12.9, 5.7);
const N = [48, 22, 44] as const;
const RANGE = 3;

const blank = () => {
  const t = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
  t.needsUpdate = true;
  return t;
};
export const U = {
  uTime: { value: 0 },
  uVol: { value: blank() as THREE.Data3DTexture },
  uDir: { value: blank() as THREE.Data3DTexture },
  uEnv: { value: null as THREE.Texture | null },
  uHQ: { value: 1 },
  uPlayer: { value: new THREE.Vector3() },
};

/** Рельєф надворі: однакова формула для фізики та шейдера. */
export function groundH(x: number, z: number) {
  const dx = Math.max(-20.3 - x, 0, x - 7.5), dz = Math.max(-19.9 - z, 0, z - 5.1);
  const d = Math.min(1, Math.max(0, (Math.hypot(dx, dz) - 3) / 15));
  const k = d * d * (3 - 2 * d);
  return k * (0.9 * Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09) + 0.35 * Math.sin(x * 0.27 + z * 0.21));
}
export const pathX = (z: number) => -2.3 + 5 * Math.sin((z + 20) * 0.07);

export const GLSL_GROUND = /* glsl */ `
  float bDist(vec2 p){ vec2 d=max(max(vec2(-20.3,-19.9)-p, p-vec2(7.5,5.1)), 0.0); return length(d); }
  float groundH(vec2 p){
    float k=smoothstep(3.0,18.0,bDist(p));
    return k*(0.9*sin(p.x*.11+1.3)*cos(p.y*.09)+0.35*sin(p.x*.27+p.y*.21));
  }
  float pathD(vec2 p){ return p.y<-19.0 && p.y>-62.0 ? abs(p.x-(-2.3+5.0*sin((p.y+20.0)*.07))) : 99.0; }
`;

const NOISE = /* glsl */ `
  float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
`;

interface Opt {
  uniforms?: Record<string, THREE.IUniform>;
  vDecl?: string;
  /** Код, що зсуває світову позицію wp (вітер, трава). */
  move?: string;
  fDecl?: string;
  /** Код, що змінює diffuseColor. */
  albedo?: string;
  /** Нормаль у світі (wn) можна підправити перед освітленням. */
  normal?: string;
  /** Додає до outgoingLight. */
  extra?: string;
  key: string;
}

export function lit(params: THREE.MeshLambertMaterialParameters, o: Opt) {
  const m = new THREE.MeshLambertMaterial(params);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, o.uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWP; uniform float uTime; uniform vec3 uPlayer; ${o.vDecl ?? ""}`)
      .replace("#include <project_vertex>", `
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        wp = modelMatrix * wp;
        ${o.move ?? ""}
        vWP = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;`)
      .replace("#include <worldpos_vertex>", "vec4 worldPosition = wp;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        precision highp sampler3D;
        varying vec3 vWP; uniform float uTime; uniform float uHQ;
        uniform sampler3D uVol; uniform sampler3D uDir;
        ${NOISE} ${o.fDecl ?? ""}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${o.albedo ?? ""}`)
      .replace("#include <normal_fragment_maps>", `
        vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        ${o.normal ?? ""}
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        {
          vec3 q = (vWP + wn*0.42 - vec3(${MIN.toArray().map((v) => v.toFixed(2))})) / vec3(${MAX.clone().sub(MIN).toArray().map((v) => v.toFixed(2))});
          vec3 e = texture(uVol, q).rgb; e = e*e*${RANGE.toFixed(1)};
          vec3 dd = texture(uDir, q).xyz*2.0-1.0;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * e * max(0.12, 0.62 + 0.62*dot(wn, dd));
        }`)
      .replace("#include <opaque_fragment>", `${o.extra ?? ""}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => o.key;
  return m;
}

/** Матеріал стін і підлог: проєкція за домінантною віссю (1 вибірка замість 3). */
export function surface(tex: THREE.Texture, scale: number, o: {
  tint?: number; blue?: THREE.Texture; moss?: boolean; relief?: number;
} = {}) {
  const k = scale.toFixed(4);
  return lit({ color: o.tint ?? 0xffffff, side: THREE.DoubleSide }, {
    key: `s${k}${!!o.blue}${!!o.moss}${o.relief}`,
    uniforms: { tA: { value: tex }, tB: { value: o.blue ?? tex } },
    fDecl: /* glsl */ `
      uniform sampler2D tA; uniform sampler2D tB; uniform samplerCube uEnv;
      vec2 suv, gx, gy; vec3 tU, tV; float wet = 0.0;
      vec3 S(sampler2D t, float s, float o){ vec2 a=gx*s, b=gy*s;
        // дрібний шум гасимо, великі плями фарби лишаємо
        vec3 fine=textureGrad(t, suv*s+o, a*1.35, b*1.35).rgb;
        float w=clamp(length(a)+length(b),1e-5,1.0), k=max(1.0,0.014/w);
        vec3 soft=textureGrad(t, suv*s+o, a*k*1.35, b*k*1.35).rgb;
        return mix(fine, soft, 0.42); }
      float lum(vec3 c){ return dot(c, vec3(0.333)); }`,
    albedo: /* glsl */ `
      vec3 dX=dFdx(vWP), dY=dFdy(vWP);
      vec3 gn=abs(normalize(cross(dX,dY)));
      if(gn.y>gn.x && gn.y>gn.z){ suv=vWP.xz; gx=dX.xz; gy=dY.xz; tU=vec3(1,0,0); tV=vec3(0,0,1); }
      else if(gn.x>gn.z){ suv=vWP.zy; gx=dX.zy; gy=dY.zy; tU=vec3(0,0,1); tV=vec3(0,1,0); }
      else { suv=vWP.xy; gx=dX.xy; gy=dY.xy; tU=vec3(1,0,0); tV=vec3(0,1,0); }
      vec3 col=S(tA,${k},0.0);
      float macro=lum(S(tA,${k}*0.19,0.37));
      ${o.blue ? `
      bool outside = vWP.x<-12.3 && vWP.y<5.2 || vWP.x>7.2 || vWP.z<-19.62 || vWP.z>4.95;
      float pn=lum(S(tA,${k}*0.45,0.61));
      float paint=smoothstep(0.25,0.33,pn+(macro-0.33)*0.4);
      vec3 painted=pow(col,vec3(0.75))*vec3(0.40,0.70,0.78);
      col=mix(col*vec3(1.25,1.2,1.08), painted, outside?0.15:paint*0.9);
      float base=vWP.y>5.2 ? (vWP.x<-6.95?6.9:-9.0) : (outside?-9.0:1.35);
      float edge=base+(macro-0.4)*0.5;
      if(vWP.y<edge+0.1 && gn.y<0.7)
        col=mix(col, S(tB,${k}*1.1,0.0)*vec3(1.5,1.5,1.15)+vec3(0.006,0.018,0.02), 1.0-smoothstep(edge-0.03,edge+0.03,vWP.y));
      // патьоки під вікнами та мох біля землі
      col*=1.0-0.3*smoothstep(0.45,0.8,vn(vec2(suv.x*5.0,suv.y*0.35)));
      col=mix(col,col*vec3(0.75,1.05,0.5),outside?smoothstep(2.4,0.0,vWP.y):0.0);` : ""}
      col*=mix(0.6,1.3,smoothstep(0.2,0.62,macro));
      ${o.moss ? `
      if(vWP.y<0.03 && gn.y>0.7){
        float ms=smoothstep(0.35,0.7,vn(vWP.xz*1.3)*0.65+vn(vWP.xz*5.0)*0.35)*smoothstep(7.0,1.5,length(vWP.xz-vec2(-1.5,-14.0)));
        col=mix(col,col*vec3(1.1,1.7,0.35),ms*0.8);
        wet=smoothstep(0.60,0.68,vn(vWP.xz*0.42+7.3)+0.06*vn(vWP.xz*4.0)) * smoothstep(-12.0,-10.5,vWP.x);
        col*=1.0-0.55*wet;
      }` : ""}
      diffuseColor.rgb*=col;`,
    normal: o.relief ? `
      if(uHQ>0.5 && wet<0.5){
        float e=1.0/512.0, h0=lum(col);
        float hu=lum(textureGrad(tA,suv*${k}+vec2(e,0.),gx*${k},gy*${k}).rgb)-lum(textureGrad(tA,suv*${k}-vec2(e,0.),gx*${k},gy*${k}).rgb);
        float hv=lum(textureGrad(tA,suv*${k}+vec2(0.,e),gx*${k},gy*${k}).rgb)-lum(textureGrad(tA,suv*${k}-vec2(0.,e),gx*${k},gy*${k}).rgb);
        wn=normalize(wn-(tU*hu+tV*hv)*${o.relief.toFixed(2)});
      }` : "",
    extra: o.moss ? /* glsl */ `
      if(wet>0.01){
        // калюжі: дзеркало із запеченої кубічної карти з поправкою на розміри зали
        vec3 I=normalize(vWP-cameraPosition);
        float rp=0.0;
        for(int i=0;i<2;i++){ vec2 c=vec2(-3.5+float(i)*2.6,-12.5+float(i)*2.0); float t=fract(uTime*0.45+float(i)*0.4), d=length(vWP.xz-c);
          rp+=sin((d-t*2.2)*22.0)*exp(-pow((d-t*2.2)*4.0,2.0))*(1.0-t); }
        vec3 rn=normalize(vec3(rp*0.10+(vn(vWP.xz*3.0+uTime*.15)-.5)*0.02,1.0,rp*0.10));
        vec3 r=reflect(I,rn); r.y=abs(r.y)+0.001;
        vec3 a=(vec3(7.1,11.5,4.8)-vWP)/r, b=(vec3(-12.2,0.0,-19.5)-vWP)/r, mx=max(a,b);
        vec3 hit=vWP+r*min(min(mx.x,mx.y),mx.z)-vec3(-2.0,1.7,-9.0);
        float fr=0.10+0.90*pow(1.0-max(dot(-I,rn),0.0),4.0);
        outgoingLight=mix(outgoingLight, min(textureCube(uEnv,hit).rgb,vec3(6.0)), wet*fr);
      }` : "",
  });
}

export interface Emitter { p: THREE.Vector3; n: THREE.Vector3; area: number; c: [number, number, number] }
type AABB = [number, number, number, number, number, number]; // x0,y0,z0,x1,y1,z1

/** Запікає світло від вікон, пролому й сонячних плям з урахуванням перекриттів. */
export function bakeLight(ems: Emitter[], occ: AABB[]) {
  const [nx, ny, nz] = N;
  const A = new Uint8Array(nx * ny * nz * 4), B = new Uint8Array(nx * ny * nz * 4);
  const s = MAX.clone().sub(MIN);
  const enc = (v: number) => Math.min(255, Math.sqrt(v / RANGE) * 255);
  let i = 0;
  for (let c = 0; c < nz; c++) for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++, i += 4) {
    const x = MIN.x + (s.x * (a + 0.5)) / nx, y = MIN.y + (s.y * (b + 0.5)) / ny, z = MIN.z + (s.z * (c + 0.5)) / nz;
    const out = z < -19.7 || z > 5 || x > 7.4 || x < -20.1 || y > 12.3 || (x < -12.4 && z < -10.2 && y < 5) ||
      (y > 5.3 && x < -6.8 && z < -(5.0 + 0.25 * -x)) || (y > 5.3 && x > 3.1);
    let r = 0.12, g = 0.132, bl = 0.145, dx = 0, dy = 0, dz = 0;
    if (out) { r = 0.85; g = 0.98; bl = 1.05; dy = 1; }
    else {
      for (const e of ems) {
        const vx = e.p.x - x, vy = e.p.y - y, vz = e.p.z - z, d2 = vx * vx + vy * vy + vz * vz, d = Math.sqrt(d2) || 1e-3;
        const cos = -(vx * e.n.x + vy * e.n.y + vz * e.n.z) / d;
        if (cos <= 0) continue;
        let vis = 1;
        for (const o of occ) {
          let t0 = 0.02, t1 = 0.97;
          for (let k = 0; k < 3; k++) {
            const p = k === 0 ? x : k === 1 ? y : z, v = (k === 0 ? vx : k === 1 ? vy : vz) || 1e-6;
            const q0 = (o[k] - p) / v, q1 = (o[k + 3] - p) / v;
            t0 = Math.max(t0, Math.min(q0, q1)); t1 = Math.min(t1, Math.max(q0, q1));
          }
          if (t0 < t1) { vis = 0; break; }
        }
        // чверть світла обходить перешкоди: наближення багаторазового відбиття
        const w = ((e.area * (0.25 + 0.75 * cos)) / (3.1416 * d2 + e.area)) * (vis ? 1 : 0.12);
        r += e.c[0] * w; g += e.c[1] * w; bl += e.c[2] * w;
        dx += (vx / d) * w; dy += (vy / d) * w; dz += (vz / d) * w;
      }
    }
    A[i] = enc(r); A[i + 1] = enc(g); A[i + 2] = enc(bl); A[i + 3] = 255;
    const l = Math.max(0.35, Math.hypot(dx, dy, dz) * 1.1);
    B[i] = (dx / l) * 127 + 128; B[i + 1] = (dy / l) * 127 + 128; B[i + 2] = (dz / l) * 127 + 128; B[i + 3] = 255;
  }
  const mk = (d: Uint8Array<ArrayBuffer>) => {
    const t = new THREE.Data3DTexture(d, nx, ny, nz);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  U.uVol.value = mk(A);
  U.uDir.value = mk(B);
}
