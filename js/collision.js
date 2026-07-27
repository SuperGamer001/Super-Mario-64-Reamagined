// =============================================================================
//  CollisionWorld — hand-made capsule-vs-triangle collision.
//
//  The world is a flat list of triangles extracted from any THREE.Mesh, so a
//  loaded course (.glb) and a hand-built test box go through the exact same
//  path: world.addMesh(mesh).
//
//  Surfaces are classified purely from a normal's Y component:
//      normal.y >  floorMinY   -> FLOOR   (walkable ground or a slope)
//      normal.y <  ceilMaxY    -> CEILING
//      otherwise               -> WALL
//
//  IMPORTANT: that test is applied to the *contact* normal, never to the
//  triangle's winding-derived normal. Authored geometry routinely has
//  inconsistent winding — TestWorld.glb has top-surface faces whose normals
//  point straight down, which renders fine only because the material is
//  DoubleSide. Contact normals always point from the surface toward whatever
//  touched it, so "the ground under your feet" comes out as FLOOR no matter
//  which way the modeller happened to wind that face.
//
//  A uniform grid is built over the triangles so a capsule only ever tests the
//  handful of triangles near it. That keeps this O(1)-ish as courses grow.
// =============================================================================
import * as THREE from 'three';
import { SURFACE } from './config.js';

export const FLOOR = 0;
export const WALL = 1;
export const CEILING = 2;

export function classifyNormal(ny) {
  if (ny > SURFACE.floorMinY) return FLOOR;
  if (ny < SURFACE.ceilMaxY) return CEILING;
  return WALL;
}

// scratch vectors (reused to avoid per-frame allocation)
const _v = Array.from({ length: 14 }, () => new THREE.Vector3());
const _c = Array.from({ length: 8 }, () => new THREE.Vector3());
const _seg = new THREE.Vector3();

// Closest point on triangle (a,b,c) to point p
// — Ericson, Real-Time Collision Detection.
export function closestPointOnTriangle(p, a, b, c, out) {
  const ab = _c[0].subVectors(b, a);
  const ac = _c[1].subVectors(c, a);
  const ap = _c[2].subVectors(p, a);
  const d1 = ab.dot(ap), d2 = ac.dot(ap);
  if (d1 <= 0 && d2 <= 0) return out.copy(a);

  const bp = _c[3].subVectors(p, b);
  const d3 = ab.dot(bp), d4 = ac.dot(bp);
  if (d3 >= 0 && d4 <= d3) return out.copy(b);

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return out.copy(a).addScaledVector(ab, d1 / (d1 - d3));

  const cp = _c[4].subVectors(p, c);
  const d5 = ab.dot(cp), d6 = ac.dot(cp);
  if (d6 >= 0 && d5 <= d6) return out.copy(c);

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return out.copy(a).addScaledVector(ac, d2 / (d2 - d6));

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return out.copy(b).addScaledVector(_c[5].subVectors(c, b), w);
  }
  const denom = 1 / (va + vb + vc);
  return out.copy(a).addScaledVector(ab, vb * denom).addScaledVector(ac, vc * denom);
}

export function closestPointOnLineSegment(A, B, P, out) {
  const ab = _seg.subVectors(B, A);
  const l2 = ab.lengthSq();
  const t = l2 > 1e-12 ? THREE.MathUtils.clamp(out.subVectors(P, A).dot(ab) / l2, 0, 1) : 0;
  return out.copy(A).addScaledVector(ab, t);
}

export class CollisionWorld {
  constructor(cellSize = 4) {
    this.tris = [];
    this.cellSize = cellSize;
    this.grid = new Map();
    // Triangles too large to bucket sanely (a single 4000-unit ground quad
    // would span tens of millions of cells and blow past Map's size limit).
    // They are kept aside and tested on every query instead.
    this.oversized = [];
    this.maxCellsPerTri = 512;
    this._stamp = 0;
    this._seen = null;
  }

  // Extract world-space triangles from any THREE.Mesh (indexed or not).
  addMesh(mesh) {
    mesh.updateWorldMatrix(true, false);
    const g = mesh.geometry, pos = g.attributes.position, idx = g.index, mat = mesh.matrixWorld;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i += 3) {
      const ia = idx ? idx.getX(i) : i;
      const ib = idx ? idx.getX(i + 1) : i + 1;
      const ic = idx ? idx.getX(i + 2) : i + 2;
      const a = new THREE.Vector3().fromBufferAttribute(pos, ia).applyMatrix4(mat);
      const b = new THREE.Vector3().fromBufferAttribute(pos, ib).applyMatrix4(mat);
      const c = new THREE.Vector3().fromBufferAttribute(pos, ic).applyMatrix4(mat);
      const n = new THREE.Vector3().subVectors(b, a).cross(_v[0].subVectors(c, a));
      if (n.lengthSq() < 1e-12) continue;   // degenerate sliver — skip
      n.normalize();
      // NOTE: `n` is the winding normal and may point "into" the solid on
      // badly-wound assets. Treat it as a plane orientation only — never as
      // the answer to "is this a floor?". See the header comment.
      this.tris.push({
        a, b, c, n,
        min: new THREE.Vector3(Math.min(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.min(a.z, b.z, c.z)),
        max: new THREE.Vector3(Math.max(a.x, b.x, c.x), Math.max(a.y, b.y, c.y), Math.max(a.z, b.z, c.z)),
      });
    }
  }

  // Bucket every triangle into the uniform grid. Call once after all addMesh().
  build() {
    const cs = this.cellSize;
    this.grid.clear();
    this.oversized.length = 0;
    for (let i = 0; i < this.tris.length; i++) {
      const t = this.tris[i];
      const x0 = Math.floor(t.min.x / cs), x1 = Math.floor(t.max.x / cs);
      const y0 = Math.floor(t.min.y / cs), y1 = Math.floor(t.max.y / cs);
      const z0 = Math.floor(t.min.z / cs), z1 = Math.floor(t.max.z / cs);

      // One enormous triangle must not be allowed to fill the grid.
      const cells = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (cells > this.maxCellsPerTri) { this.oversized.push(i); continue; }

      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          for (let z = z0; z <= z1; z++) {
            const key = `${x},${y},${z}`;
            let bucket = this.grid.get(key);
            if (!bucket) this.grid.set(key, bucket = []);
            bucket.push(i);
          }
        }
      }
    }
    this._seen = new Int32Array(this.tris.length).fill(-1);
    return this;
  }

  // Gather triangles whose cells overlap the given AABB, de-duplicated.
  query(min, max, out) {
    out.length = 0;
    if (!this._seen) return out;
    const cs = this.cellSize;
    const stamp = this._stamp++;
    const x0 = Math.floor(min.x / cs), x1 = Math.floor(max.x / cs);
    const y0 = Math.floor(min.y / cs), y1 = Math.floor(max.y / cs);
    const z0 = Math.floor(min.z / cs), z1 = Math.floor(max.z / cs);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const bucket = this.grid.get(`${x},${y},${z}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const idx = bucket[k];
            if (this._seen[idx] === stamp) continue;
            this._seen[idx] = stamp;
            out.push(this.tris[idx]);
          }
        }
      }
    }
    // Triangles too big to bucket are always candidates.
    for (let k = 0; k < this.oversized.length; k++) {
      const idx = this.oversized[k];
      if (this._seen[idx] === stamp) continue;
      this._seen[idx] = stamp;
      out.push(this.tris[idx]);
    }
    return out;
  }

  // Resolve one capsule (base & tip = the two sphere centers, radius R) against
  // one triangle. Returns { nx, ny, nz, depth } penetration, or null.
  capsuleTri(base, tip, R, tri) {
    const capN = _v[1].subVectors(tip, base);
    const len = capN.length();
    if (len < 1e-6) capN.set(0, 1, 0); else capN.multiplyScalar(1 / len);

    const N = tri.n;
    const denom = N.dot(capN);
    let ref;
    if (Math.abs(denom) < 1e-6) {
      ref = closestPointOnTriangle(base, tri.a, tri.b, tri.c, _v[5]);
    } else {
      const t = N.dot(_v[6].subVectors(tri.a, base)) / denom;
      const onLine = _v[7].copy(base).addScaledVector(capN, t);
      ref = closestPointOnTriangle(onLine, tri.a, tri.b, tri.c, _v[5]);
    }
    const center = closestPointOnLineSegment(base, tip, ref, _v[8]);
    const closest = closestPointOnTriangle(center, tri.a, tri.b, tri.c, _v[9]);
    const d = _v[10].subVectors(center, closest);
    const dist = d.length();
    // The contact normal points from the surface toward the capsule, so it is
    // correct regardless of how the triangle was wound.
    if (dist > 1e-6 && dist < R) return { nx: d.x / dist, ny: d.y / dist, nz: d.z / dist, depth: R - dist };
    if (dist <= 1e-6) {
      // Degenerate: the capsule axis lies exactly in the triangle's plane.
      // Fall back to the plane normal, flipped to point at the capsule.
      const side = N.dot(_c[7].subVectors(base, tri.a)) < 0 ? -1 : 1;
      return { nx: N.x * side, ny: N.y * side, nz: N.z * side, depth: R };
    }
    return null;
  }

  // Ray vs all triangles (Möller–Trumbore). Returns { dist, normal, tri } or
  // null. Rays are double-sided and the returned normal is always flipped to
  // face back toward the ray's origin, so callers get the side they actually
  // hit rather than whichever way the face happens to be wound.
  raycast(origin, dir, maxDist = Infinity, out = []) {
    const far = Number.isFinite(maxDist) ? maxDist : 1e6;
    _v[11].copy(origin);
    _v[12].copy(origin).addScaledVector(dir, far);
    _v[13].set(Math.min(_v[11].x, _v[12].x), Math.min(_v[11].y, _v[12].y), Math.min(_v[11].z, _v[12].z));
    const maxV = _c[6].set(Math.max(_v[11].x, _v[12].x), Math.max(_v[11].y, _v[12].y), Math.max(_v[11].z, _v[12].z));
    const list = this.query(_v[13], maxV, out);

    let nearest = null, nearestTri = null;
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      const e1 = _c[0].subVectors(tr.b, tr.a);
      const e2 = _c[1].subVectors(tr.c, tr.a);
      const p = _c[2].crossVectors(dir, e2);
      const det = e1.dot(p);
      if (Math.abs(det) < 1e-9) continue;
      const inv = 1 / det;
      const tv = _c[3].subVectors(origin, tr.a);
      const u = tv.dot(p) * inv; if (u < 0 || u > 1) continue;
      const q = _c[4].crossVectors(tv, e1);
      const v = dir.dot(q) * inv; if (v < 0 || u + v > 1) continue;
      const t = e2.dot(q) * inv;
      if (t > 1e-4 && t < far && (nearest === null || t < nearest)) { nearest = t; nearestTri = tr; }
    }
    if (nearest === null) return null;
    const facing = _c[5].copy(nearestTri.n);
    if (facing.dot(dir) > 0) facing.multiplyScalar(-1);
    return { dist: nearest, normal: facing, tri: nearestTri };
  }
}
