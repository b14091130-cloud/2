import * as THREE from "three";

const V = new THREE.Vector3();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const S = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Накопичувач однотипних боксів → один InstancedMesh.
 * Позиції/розміри — у світових метрах, обертання — ейлерівські (XYZ), радіани.
 */
export class BoxBatch {
  private items: THREE.Matrix4[] = [];

  add(pos: [number, number, number], size: [number, number, number], rot?: [number, number, number]) {
    const q = new THREE.Quaternion();
    if (rot) q.setFromEuler(E.set(rot[0], rot[1], rot[2], "XYZ"));
    const m = new THREE.Matrix4().compose(V.set(pos[0], pos[1], pos[2]), q, S.set(size[0], size[1], size[2]));
    this.items.push(m);
  }

  addQ(pos: THREE.Vector3, size: THREE.Vector3, quat: THREE.Quaternion) {
    this.items.push(new THREE.Matrix4().compose(pos, quat, size));
  }

  /** Додати бокс у локальних координатах дочірньої рамки. */
  addM(base: THREE.Matrix4, pos: [number, number, number], size: [number, number, number], rot?: [number, number, number]) {
    const q = new THREE.Quaternion();
    if (rot) q.setFromEuler(E.set(rot[0], rot[1], rot[2], "XYZ"));
    const local = new THREE.Matrix4().compose(V.set(pos[0], pos[1], pos[2]), q, S.set(size[0], size[1], size[2]));
    this.items.push(new THREE.Matrix4().multiplyMatrices(base, local));
  }

  /**
   * Брусок між двома точками. Вісь Z бокса дивиться вздовж A→B.
   * sx — розмір уздовж локальної X, sy — уздовж локальної Y.
   */
  addBeam(a: [number, number, number], b: [number, number, number], sx: number, sy: number) {
    const A = V.set(a[0], a[1], a[2]).clone();
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.normalize();
    Q.setFromUnitVectors(Z, dir);
    this.items.push(new THREE.Matrix4().compose(A.addScaledVector(dir, len / 2), Q.clone(), S.set(sx, sy, len)));
  }

  get count() {
    return this.items.length;
  }

  build(material: THREE.Material, cast = true, receive = true) {
    if (!this.items.length) return null;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.InstancedMesh(geo, material, this.items.length);
    for (let i = 0; i < this.items.length; i++) mesh.setMatrixAt(i, this.items[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.frustumCulled = false;
    return mesh;
  }
}

/** Накопичувач циліндрів (труби, прути, ніжки). Вісь циліндра — локальна Y. */
export class CylBatch {
  private items: THREE.Matrix4[] = [];

  add(pos: [number, number, number], radius: number, length: number, rot?: [number, number, number]) {
    const q = new THREE.Quaternion();
    if (rot) q.setFromEuler(E.set(rot[0], rot[1], rot[2], "XYZ"));
    this.items.push(new THREE.Matrix4().compose(V.set(pos[0], pos[1], pos[2]), q, S.set(radius * 2, length, radius * 2)));
  }

  addQ(pos: THREE.Vector3, radius: number, length: number, quat: THREE.Quaternion) {
    this.items.push(new THREE.Matrix4().compose(pos, quat, S.set(radius * 2, length, radius * 2)));
  }

  addM(base: THREE.Matrix4, pos: [number, number, number], radius: number, length: number, rot?: [number, number, number]) {
    const q = new THREE.Quaternion();
    if (rot) q.setFromEuler(E.set(rot[0], rot[1], rot[2], "XYZ"));
    const local = new THREE.Matrix4().compose(V.set(pos[0], pos[1], pos[2]), q, S.set(radius * 2, length, radius * 2));
    this.items.push(new THREE.Matrix4().multiplyMatrices(base, local));
  }

  /** Циліндр між двома точками. */
  addBeam(a: [number, number, number], b: [number, number, number], radius: number) {
    const A = new THREE.Vector3(a[0], a[1], a[2]);
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir);
    this.items.push(new THREE.Matrix4().compose(A.addScaledVector(dir, len / 2), q, new THREE.Vector3(radius * 2, len, radius * 2)));
  }

  get count() {
    return this.items.length;
  }

  build(material: THREE.Material, cast = true, receive = true, radial = 7) {
    if (!this.items.length) return null;
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1, radial, 1, false);
    const mesh = new THREE.InstancedMesh(geo, material, this.items.length);
    for (let i = 0; i < this.items.length; i++) mesh.setMatrixAt(i, this.items[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.frustumCulled = false;
    return mesh;
  }
}

/** Бокс із коректним масштабом UV (tile метрів на одну текстуру). */
export function boxMesh(w: number, h: number, d: number, material: THREE.Material, tile = 1) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const dims: [number, number][] = [
    [d, h], [d, h], [w, d], [w, d], [w, h], [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [du, dv] = dims[f];
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, (uv.getX(idx) * du) / tile, (uv.getY(idx) * dv) / tile);
    }
  }
  uv.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Чотирикутник з довільних точок (CCW). UV масштабуються на uvScale. */
export function quadMesh(points: [number, number, number][], material: THREE.Material, uvScale: [number, number] = [1, 1]) {
  const [p0, p1, p2, p3] = points;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p3], 3));
  geo.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute([0, 0, uvScale[0], 0, uvScale[0], uvScale[1], 0, uvScale[1]], 2),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Матриця рамки стіни: початок у O, локальні осі X/Y/Z — стовпці. */
export function frameMatrix(origin: [number, number, number], x: [number, number, number], y: [number, number, number], z: [number, number, number]) {
  return new THREE.Matrix4()
    .makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z))
    .setPosition(new THREE.Vector3(...origin));
}
