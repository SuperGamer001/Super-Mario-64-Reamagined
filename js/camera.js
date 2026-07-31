// =============================================================================
//  CameraRig — pointer-locked third-person orbit around Mario.
//
//  * Always looks straight at him, so he can never leave the screen no matter
//    how the mouse is thrown around.
//  * Raycasts from Mario toward the desired camera spot every frame; if any
//    polygon is in the way the camera snaps in front of it immediately (so it
//    never ends up inside or behind geometry) and eases back out once clear.
//  * Exposes .yaw, which player.js uses to make WASD camera-relative.
//  * Can be handed a SCRIPTED SHOT (frame/release) that takes the mouse out of
//    it, swings round to a given angle and pushes in — the Star celebration.
// =============================================================================
import * as THREE from 'three';
import { CAMERA } from './config.js';

const _dir = new THREE.Vector3();
const _target = new THREE.Vector3();
const _pos = new THREE.Vector3();

const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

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

    this.shotYaw = null;    // non-null while a scripted shot owns the camera
    this.shotZoom = 1;      // multiplier on the player's own zoom
    this.zoomScale = 1;     // ...eased toward it
    this._tris = [];
  }

  // Take the camera: swing round to `yaw` and pull in to `zoom` times whatever
  // the player had it at. Their wheel setting is never written to, only
  // multiplied, so release() puts them back exactly where they were. Call it
  // again to re-aim — that is how the Star shot turns first and zooms later.
  frame(yaw, zoom = 1) { this.shotYaw = yaw; this.shotZoom = zoom; }
  release() { this.shotYaw = null; this.shotZoom = 1; }
  get framed() { return this.shotYaw !== null; }

  update(dt, input, focusPos) {
    if (this.framed) {
      // Mouse is out of it for the duration; swing onto the mark the short way
      // round so it never takes the long way past 180 degrees.
      const k = 1 - Math.exp(-CAMERA.shotTurn * dt);
      this.yaw += wrapPi(this.shotYaw - this.yaw) * k;
      this.pitch += (CAMERA.shotPitch - this.pitch) * k;
    } else {
      this.yaw -= input.mouseDX * CAMERA.sensitivity;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch + input.mouseDY * CAMERA.sensitivity, CAMERA.pitchMin, CAMERA.pitchMax,
      );
    }
    // The wheel is still tracked during a shot — it is their zoom, and the shot
    // only scales it, so changing it mid-shot still means what they expect.
    this.desiredDistance = THREE.MathUtils.clamp(
      this.desiredDistance + input.wheelDelta * CAMERA.zoomSpeed * this.desiredDistance,
      this.minDistance, this.maxDistance,
    );

    // The push-in is eased HERE rather than left to currentDistance below,
    // because that deliberately SNAPS inward to avoid clipping through walls —
    // a step change in its target would come out as a cut instead of a move.
    this.zoomScale += (this.shotZoom - this.zoomScale) * (1 - Math.exp(-CAMERA.shotZoomEase * dt));
    const desired = this.desiredDistance * this.zoomScale;

    _target.copy(focusPos).add(this.targetOffset);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _dir.set(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);

    // how far out we may go before a polygon would block the view
    let wallLimit = desired;
    const hit = this.world.raycast(_target, _dir, desired + CAMERA.wallMargin, this._tris);
    if (hit) wallLimit = Math.max(this.minDistance, hit.dist - CAMERA.wallMargin);
    const targetDist = Math.min(desired, wallLimit);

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
