import * as THREE from "three";

/** Групує інстанси в просторові комірки: невидимі відсікаються, далекі рідшають. */
export class Chunks {
  readonly meshes: THREE.InstancedMesh[] = [];
  private cells = new Map<string, { m: THREE.Matrix4[]; c: THREE.Color[] }>();
  constructor(private size: number, private far = 30, private min = 0.35) {}
  add(m: THREE.Matrix4, c: THREE.Color) {
    const e = m.elements, k = `${Math.floor(e[12] / this.size)}|${Math.floor(e[13] / (this.size * 2))}|${Math.floor(e[14] / this.size)}`;
    let q = this.cells.get(k);
    if (!q) this.cells.set(k, (q = { m: [], c: [] }));
    q.m.push(m.clone());
    q.c.push(c.clone());
  }
  build(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, cast: boolean, receive = true) {
    for (const { m, c } of this.cells.values()) {
      const im = new THREE.InstancedMesh(geo, mat, m.length);
      m.forEach((x, i) => { im.setMatrixAt(i, x); im.setColorAt(i, c[i]); });
      im.computeBoundingSphere();
      im.castShadow = cast;
      im.receiveShadow = receive;
      im.userData.full = m.length;
      parent.add(im);
      this.meshes.push(im);
    }
    this.cells.clear();
  }
  lod(eye: THREE.Vector3, quality: number) {
    for (const m of this.meshes) {
      const d = Math.max(0, m.boundingSphere!.center.distanceTo(eye) - m.boundingSphere!.radius);
      const k = 1 - (1 - this.min) * Math.min(1, d / this.far);
      m.count = Math.ceil(m.userData.full * Math.min(1, k * quality));
    }
  }
}
