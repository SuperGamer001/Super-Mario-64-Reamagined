// =============================================================================
//  CameraRig — mouse-orbit camera around Mario.
//
//  * Always looks straight at Mario, so he's guaranteed to stay centered
//    on screen (drag/zoom can never rotate or push him out of frame).
//  * Raycasts from Mario toward the desired camera spot every frame; if a
//    wall/floor polygon is in the way, the camera snaps in front of it
//    immediately (no clipping through geometry) and eases back out once
//    the obstruction clears.
// =============================================================================
import * as THREE from 'three';
import { CAMERA } from './config.js';
import { raycastWorld } from './world.js';

const _dir = new THREE.Vector3();
const _target = new THREE.Vector3();
const _pos = new THREE.Vector3();

export class CameraRig {
  constructor(camera, worldMeshes) {
    this.cam = camera;
    this.worldMeshes = worldMeshes;
    this.yaw = 0;
    this.pitch = 0.45;

    // populated by focusOn()
    this.targetOffset = new THREE.Vector3(0, 1, 0);
    this.minDistance = 1;
    this.maxDistance = 20;
    this.desiredDistance = 6;
    this.currentDistance = 6;
  }

  // Configure framing around a subject's bounding size. Called once Mario
  // has loaded and we know his real-world scale.
  focusOn({ height, radius }) {
    this.targetOffset.set(0, height * 0.8, 0);
    this.minDistance = Math.max(radius * CAMERA.minDistanceFactor, 0.5);
    this.maxDistance = Math.max(height * 14, this.minDistance * 4);
    this.desiredDistance = THREE.MathUtils.clamp(height * 4.5, this.minDistance, this.maxDistance);
    this.currentDistance = this.desiredDistance;
  }

  update(dt, input, subjectRoot) {
    this.yaw -= input.mouseDX * CAMERA.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.mouseDY * CAMERA.sensitivity, CAMERA.pitchMin, CAMERA.pitchMax);
    this.desiredDistance = THREE.MathUtils.clamp(
      this.desiredDistance + input.wheelDelta * CAMERA.zoomSpeed * this.desiredDistance,
      this.minDistance, this.maxDistance,
    );

    _target.copy(subjectRoot.position).add(this.targetOffset);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);

    // how far a polygon lets us go along this direction before we'd clip
    let wallLimit = this.desiredDistance;
    if (this.worldMeshes.length) {
      const hit = raycastWorld(this.worldMeshes, _target, _dir, this.desiredDistance + CAMERA.wallMargin);
      if (hit) wallLimit = Math.max(this.minDistance, hit.distance - CAMERA.wallMargin);
    }
    const targetDist = Math.min(this.desiredDistance, wallLimit);

    if (targetDist < this.currentDistance) {
      this.currentDistance = targetDist;               // snap in — never clip through a wall
    } else {
      const t = 1 - Math.exp(-CAMERA.follow * dt);
      this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, targetDist, t);
    }

    _pos.copy(_target).addScaledVector(_dir, this.currentDistance);
    this.cam.position.copy(_pos);
    this.cam.lookAt(_target);   // Mario is always exactly at screen center
  }
}
