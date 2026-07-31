// =============================================================================
//  Pickups — the coins and stars scattered through the course.
//
//  Both are built from geometry rather than loaded models: they are a disc and
//  an extruded star, so shipping .glb files for them would be more to keep in
//  sync than to generate.
//
//  Placement RAYCASTS onto the collision world, the same way the player is
//  spawned, so a coin always sits the right height above whatever happens to be
//  under it — there are no hand-placed coordinates to redo when the course
//  geometry changes.
//
//  Collection tests horizontal distance against the vertical span of the
//  player's body, so you cannot grab a coin by standing under it two floors
//  down, and a coin at head height still counts.
// =============================================================================
import * as THREE from 'three';
import { PICKUPS, PHYSICS } from './config.js';

const DOWN = new THREE.Vector3(0, -1, 0);
const _origin = new THREE.Vector3();

// A five-pointed star, extruded. Vertices alternate between the outer and inner
// radius; the inner one is what sets how fat the arms are.
function makeStarGeometry(outer, inner, thickness) {
  const shape = new THREE.Shape();
  const points = 5;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    // start at the top so one point is straight up, then go round
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.4,
    bevelSize: outer * 0.06,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

export class Pickups {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.items = [];          // { mesh, kind, pos, radius, baseY, phase, taken }
    this.coinCount = 0;
    this.starCount = 0;

    this.group = new THREE.Group();
    scene.add(this.group);

    // Shared geometry and materials — every coin is the same coin.
    const c = PICKUPS.coin;
    this.coinGeo = new THREE.CylinderGeometry(c.radius, c.radius, c.thickness, 20);
    // A cylinder's axis is +Y; tip it so the disc faces outward, and the spin
    // about world up then turns it edge-on and back like a real coin.
    this.coinGeo.rotateX(Math.PI / 2);
    this.coinMat = new THREE.MeshStandardMaterial({
      color: 0xffc422, emissive: 0x5a3c00, roughness: 0.3, metalness: 0.6,
    });

    const s = PICKUPS.star;
    this.starGeo = makeStarGeometry(s.radius, s.radius * 0.42, s.thickness);
    this.starMat = new THREE.MeshStandardMaterial({
      color: 0xffe14a, emissive: 0x6a4a00, roughness: 0.25, metalness: 0.35,
    });

    this._tris = [];
  }

  // Drop a point onto the floor below (x, z). Returns null if there is nothing
  // under it — the level is not a solid slab, so some samples land over a hole.
  groundAt(x, z, fromY) {
    _origin.set(x, fromY, z);
    const hit = this.world.raycast(_origin, DOWN, Infinity, this._tris);
    if (!hit) return null;
    return fromY - hit.dist;
  }

  add(kind, x, y, z) {
    const isCoin = kind === 'coin';
    const cfg = isCoin ? PICKUPS.coin : PICKUPS.star;
    const mesh = new THREE.Mesh(isCoin ? this.coinGeo : this.starGeo,
      isCoin ? this.coinMat : this.starMat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    const item = {
      mesh, kind,
      pos: new THREE.Vector3(x, y, z),
      radius: cfg.grabRadius,
      baseY: y,
      phase: Math.random() * Math.PI * 2,   // so they do not all bob in lockstep
      taken: false,
    };
    this.items.push(item);
    if (isCoin) this.coinCount++; else this.starCount++;
    return item;
  }

  // Scatter the course. Coins go down in rings so they read as placed rather
  // than sprinkled; each coin in a ring is raycast separately, so a ring laid
  // over a slope follows it instead of hovering off the high side.
  scatter(bounds, rng = Math.random) {
    const top = bounds.max.y + 20;
    const centre = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const reach = Math.min(size.x, size.z) * 0.5 * PICKUPS.spread;

    // --- coin rings ---------------------------------------------------------
    for (let r = 0; r < PICKUPS.coinRings; r++) {
      // rejection-sample a ring centre that actually has ground under it
      let cx = 0, cz = 0, ok = false;
      for (let attempt = 0; attempt < 24 && !ok; attempt++) {
        const a = rng() * Math.PI * 2;
        const d = Math.sqrt(rng()) * reach;   // sqrt keeps them evenly spread
        cx = centre.x + Math.cos(a) * d;
        cz = centre.z + Math.sin(a) * d;
        ok = this.groundAt(cx, cz, top) !== null;
      }
      if (!ok) continue;
      const n = PICKUPS.coinsPerRing;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = cx + Math.cos(a) * PICKUPS.ringRadius;
        const z = cz + Math.sin(a) * PICKUPS.ringRadius;
        const y = this.groundAt(x, z, top);
        if (y === null) continue;
        this.add('coin', x, y + PICKUPS.coin.hover, z);
      }
    }

    // --- stars --------------------------------------------------------------
    for (let i = 0; i < PICKUPS.stars; i++) {
      for (let attempt = 0; attempt < 40; attempt++) {
        // spread them right out to the edges — a star should be a trek
        const a = (i / PICKUPS.stars) * Math.PI * 2 + rng() * 0.8;
        const d = reach * (0.55 + rng() * 0.45);
        const x = centre.x + Math.cos(a) * d;
        const z = centre.z + Math.sin(a) * d;
        const y = this.groundAt(x, z, top);
        if (y === null) continue;
        this.add('star', x, y + PICKUPS.star.hover, z);
        break;
      }
    }
    return this;
  }

  // Spin, bob, and hand back what was picked up this frame. Returns null on the
  // (overwhelmingly common) frames where nothing was touched, so the caller can
  // skip the whole star sequence with one check.
  update(dt, player, time) {
    let coins = 0;
    let star = null;

    // The player's body as a vertical segment from his feet to his head.
    const px = player.pos.x, pz = player.pos.z;
    const footY = player.pos.y, headY = player.pos.y + PHYSICS.height;

    for (const it of this.items) {
      if (it.taken) continue;
      const cfg = it.kind === 'coin' ? PICKUPS.coin : PICKUPS.star;
      it.mesh.rotation.y = time * cfg.spin;
      it.mesh.position.y = it.baseY + Math.sin(time * cfg.bobRate + it.phase) * cfg.bob;

      const dx = it.pos.x - px, dz = it.pos.z - pz;
      if (dx * dx + dz * dz > it.radius * it.radius) continue;
      // nearest point on his body to the pickup's height
      const y = Math.min(headY, Math.max(footY, it.mesh.position.y));
      const dy = it.mesh.position.y - y;
      if (dy * dy > it.radius * it.radius) continue;

      it.taken = true;
      it.mesh.visible = false;
      if (it.kind === 'coin') coins++; else star = it;
    }

    if (!coins && !star) return null;
    return { coins, star };
  }

  get remaining() { return this.items.filter((i) => !i.taken).length; }
}
