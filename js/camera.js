// =============================================================================
//  CameraRig — pointer-locked third-person orbit around Mario.
//
//  * Always looks straight at him, so he can never leave the screen no matter
//    how the mouse is thrown around.
//  * Raycasts from Mario toward the desired camera spot every frame; if any
//    polygon is in the way the camera snaps in front of it immediately (so it
//    never ends up inside or behind geometry) and eases back out once clear.
//  * Exposes .yaw, which player.js uses to make WASD camera-relative.
// =============================================================================
import * as THREE from 'three';
import { CAMERA } from './config.js';

const _dir = new THREE.Vector3();
const _target = new THREE.Vector3();
const _pos = new THREE.Vector3();

export class CameraRig {
  constructor(camera, world, marioHeight) {
    this.cam = camera;
    this.world = world;
    this.yaw = 0;
    this.pitch = 0.45;

    this.targetOffset = new THREE.Vector3(0, marioHeight * CAMERA.heightFactor, 0);
    this.minDistance = Math.max(marioHeight * CAMERA.minDistanceFactor, 0.5);
    this.maxDistance = marioHeight * CAMERA.maxDistanceFactor;
    this.desiredDistance = THREE.MathUtils.clamp(
      marioHeight * CAMERA.distanceFactor, this.minDistance, this.maxDistance,
    );
    this.currentDistance = this.desiredDistance;
    this._tris = [];
  }

  update(dt, input, focusPos) {
    this.yaw -= input.mouseDX * CAMERA.sensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch + input.mouseDY * CAMERA.sensitivity, CAMERA.pitchMin, CAMERA.pitchMax,
    );
    this.desiredDistance = THREE.MathUtils.clamp(
      this.desiredDistance + input.wheelDelta * CAMERA.zoomSpeed * this.desiredDistance,
      this.minDistance, this.maxDistance,
    );

    _target.copy(focusPos).add(this.targetOffset);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);

    // how far out we may go before a polygon would block the view
    let wallLimit = this.desiredDistance;
    const hit = this.world.raycast(_target, _dir, this.desiredDistance + CAMERA.wallMargin, this._tris);
    if (hit) wallLimit = Math.max(this.minDistance, hit.dist - CAMERA.wallMargin);
    const targetDist = Math.min(this.desiredDistance, wallLimit);

    if (targetDist < this.currentDistance) {
      this.currentDistance = targetDist;               // snap in — never clip
    } else {
      const t = 1 - Math.exp(-CAMERA.follow * dt);
      this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, targetDist, t);
    }

    _pos.copy(_target).addScaledVector(_dir, this.currentDistance);
    this.cam.position.copy(_pos);
    this.cam.lookAt(_target);   // Mario stays dead centre, always
  }
}
