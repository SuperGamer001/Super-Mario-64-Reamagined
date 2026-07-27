// =============================================================================
//  Player — movement, collision response and the movement state machine.
//
//  States: idle | run | jump | fall | slide
//  Adding a state means adding a case in updateState() plus (optionally) a
//  pose in animation.js — nothing else in the codebase needs to change.
//
//  Slope handling is deliberately physical rather than special-cased: while
//  grounded, world gravity is replaced by gravity *projected onto the floor
//  plane*. Running uphill therefore bleeds speed on its own, and bleeds it
//  faster the steeper the slope, because the tangential component of gravity
//  grows with the incline. Once that has eaten his momentum he loses his
//  footing and the same tangential force carries him back down on his belly.
// =============================================================================
import * as THREE from 'three';
import { PHYSICS } from './config.js';
import { FLOOR, CEILING, classifyNormal } from './collision.js';

const _wish = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _down = new THREE.Vector3();
const _base = new THREE.Vector3();
const _tip = new THREE.Vector3();
const _min = new THREE.Vector3();
const _max = new THREE.Vector3();
const _n = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = new THREE.Vector3();   // world position of his FEET
    this.vel = new THREE.Vector3();
    this.facing = 0;                  // yaw, radians

    this.state = 'fall';
    this.grounded = false;
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.hitWall = false;
    this.hitCeiling = false;

    this.coyote = 0;        // time left in which a jump still counts as grounded
    this.jumpBuffered = 0;  // time left on an early jump press
    this.jumpHold = 0;      // how long the current jump has been sustained
    this.slideTime = 0;     // time spent in the current slide
    this.noSnap = 0;        // suppresses ground-snap right after a jump

    this._tris = [];        // scratch list reused by broadphase queries
  }

  get speed() { return Math.hypot(this.vel.x, this.vel.z); }

  // Drop him onto the floor below (x, z), starting the search from fromY.
  spawn(x, z, fromY) {
    _rayOrigin.set(x, fromY, z);
    const hit = this.world.raycast(_rayOrigin, DOWN, Infinity, this._tris);
    this.pos.set(x, hit ? fromY - hit.dist : 0, z);
    this.vel.set(0, 0, 0);
    this.state = 'idle';
    // Start already standing: he rests exactly on the surface rather than
    // penetrating it, so without this the first frame finds no contact and
    // he would spend a frame in 'fall' before the ground snap caught him.
    this.grounded = true;
    if (hit) this.groundNormal.copy(hit.normal); else this.groundNormal.set(0, 1, 0);
    return this.pos;
  }

  // ---------------------------------------------------------------------------
  //  Main update
  // ---------------------------------------------------------------------------
  update(dt, input, cameraYaw) {
    this.tickTimers(dt, input);
    this.computeWishDir(input, cameraYaw);

    if (this.state === 'slide') this.updateSlide(dt);
    else this.updateGroundAndAir(dt, input);

    this.tryJump(input);
    this.moveAndCollide(dt);
    this.updateState(dt);
  }

  // Integrate position and resolve collisions, in steps small enough that the
  // capsule can never step clean over a wall or floor.
  //
  // Depenetration only works on geometry the capsule OVERLAPS, so a single
  // frame's move must stay well under one radius. At terminal velocity a frame
  // covers ~1.8 units against a 0.3 radius, which is how he used to drop
  // through the floor after a long fall.
  moveAndCollide(dt) {
    if (this.vel.y < -PHYSICS.maxFallSpeed) this.vel.y = -PHYSICS.maxFallSpeed;

    const travel = this.vel.length() * dt;
    const maxStep = PHYSICS.radius * PHYSICS.substepFactor;
    const steps = Math.min(PHYSICS.maxSubsteps, Math.max(1, Math.ceil(travel / maxStep)));
    const sub = dt / steps;

    for (let i = 0; i < steps; i++) {
      this.pos.addScaledVector(this.vel, sub);
      this.collide();
      if (this.vel.lengthSq() < 1e-10) break;   // fully stopped; nothing left to do
    }
  }

  tickTimers(dt, input) {
    this.coyote = this.grounded ? PHYSICS.coyoteTime : Math.max(0, this.coyote - dt);
    this.jumpBuffered = input.jumpPressed ? PHYSICS.jumpBuffer : Math.max(0, this.jumpBuffered - dt);
    this.noSnap = Math.max(0, this.noSnap - dt);
  }

  // Camera-relative movement intent. W is always "away from the camera".
  computeWishDir(input, cameraYaw) {
    // The rig places the camera at target + dir*distance, where
    // dir = (sin yaw, _, cos yaw). Forward is therefore the opposite of that.
    _fwd.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    _right.set(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));
    _wish.set(0, 0, 0)
      .addScaledVector(_fwd, input.moveForward)
      .addScaledVector(_right, input.moveRight);
    if (_wish.lengthSq() > 1) _wish.normalize();
    this.wishMag = _wish.length();
  }

  // The current heading, projected onto (and re-normalized within) the floor
  // plane, so pushing "forward" into a hill drives him up its face.
  slopeFacingDir(out) {
    out.set(Math.sin(this.facing), 0, Math.cos(this.facing));
    out.addScaledVector(this.groundNormal, -out.dot(this.groundNormal));
    if (out.lengthSq() > 1e-8) out.normalize();
    return out;
  }

  // Swing the heading toward `target`, never overshooting.
  turnToward(target, maxDelta) {
    let d = target - this.facing;
    d = Math.atan2(Math.sin(d), Math.cos(d));       // wrap to -PI..PI
    this.facing = Math.abs(d) <= maxDelta ? target : this.facing + Math.sign(d) * maxDelta;
  }

  // Drag horizontal momentum around to line up with the heading.
  //
  // This is the heart of the SM64 feel: without it, turning just adds a new
  // force to old momentum and he sweeps through a wide, floaty arc. Killing
  // the sideways component means the speed he already had comes WITH him
  // through the turn, so he can carve a tight circle at full tilt.
  applyGrip(dt, dirX, dirZ) {
    const along = this.vel.x * dirX + this.vel.z * dirZ;
    const perpX = this.vel.x - dirX * along;
    const perpZ = this.vel.z - dirZ * along;
    const keep = Math.exp(-PHYSICS.grip * dt);
    this.vel.x = dirX * along + perpX * keep;
    this.vel.z = dirZ * along + perpZ * keep;
  }

  // Gravity projected onto the current floor plane, as an acceleration.
  // Magnitude is |g| * sin(slope angle), pointing straight downhill.
  applySlopeGravity(dt, scale = PHYSICS.slopeGravityScale) {
    const n = this.groundNormal;
    const sin = Math.sqrt(Math.max(0, 1 - n.y * n.y));
    if (sin < 1e-4) return;
    // projection of world-down onto the plane, normalized
    _down.set(n.x * n.y, n.y * n.y - 1, n.z * n.y).normalize();
    this.vel.addScaledVector(_down, Math.abs(PHYSICS.gravity) * sin * scale * dt);
  }

  // Remove any velocity pointing into the floor so he travels along it.
  projectOntoFloor() {
    const n = this.groundNormal;
    this.vel.addScaledVector(n, -this.vel.dot(n));
  }

  updateGroundAndAir(dt, input) {
    if (this.grounded) {
      if (this.wishMag > 0.001) {
        // 1. Swing the body toward the stick. From a standstill this is nearly
        //    instant, so he snaps to face a new direction the moment you move;
        //    at speed it is merely very fast, which reads as a hard carve.
        const rate = this.speed < PHYSICS.snapSpeed ? PHYSICS.snapTurnRate : PHYSICS.turnRate;
        this.turnToward(Math.atan2(_wish.x, _wish.z), rate * dt);

        // 2. Drag his existing momentum around to follow the new heading.
        this.applyGrip(dt, Math.sin(this.facing), Math.cos(this.facing));

        // 3. Drive forward along that heading with a constant acceleration,
        //    capped so input alone can never push him past runSpeed.
        //
        // Deliberately a force, not a "chase the target velocity" lerp: a lerp
        // behaves like an infinite-power engine that reaches top speed on any
        // incline, which would make slopes cosmetic. As a force it competes
        // with gravity directly, so the steepest slope he can climb falls out
        // of the numbers: sin(a) = groundAccel / |gravity|.
        this.slopeFacingDir(_tmp);
        const wishSpeed = PHYSICS.runSpeed * this.wishMag;
        const along = this.vel.dot(_tmp);
        const addSpeed = wishSpeed - along;
        if (addSpeed > 0) this.vel.addScaledVector(_tmp, Math.min(PHYSICS.groundAccel * dt, addSpeed));
      } else {
        const drop = PHYSICS.groundFriction * dt;
        const sp = this.speed;
        if (sp > 1e-4) {
          const scale = Math.max(0, sp - drop) / sp;
          this.vel.x *= scale;
          this.vel.z *= scale;
        }
      }

      // --- static friction ---------------------------------------------------
      // Without this he never truly stops on a slope: kinetic friction zeroes
      // his speed, slope gravity immediately hands back a little, and he creeps
      // downhill forever (measured ~3.4 units of drift in 5s on a 0.9 slope).
      // Real footing holds against gravity, so on ground he can actually stand
      // on, stop dead and skip the slope pull entirely.
      const standing = this.wishMag <= 0.001
        && this.speed < PHYSICS.stickSpeed
        && this.groundNormal.y >= PHYSICS.slipNormalY;
      if (standing) this.vel.set(0, 0, 0);
      else this.applySlopeGravity(dt);

      this.projectOntoFloor();

      // --- top speed on foot -------------------------------------------------
      // Slope gravity alone accelerates a downhill run without limit (it
      // reached 30+ u/s). Bleed anything above runSpeed back down so a descent
      // is still faster than a climb without turning into a rocket.
      //
      // Applied AFTER the floor projection, on the full velocity: once tangent
      // to the ground, |vel| is his true speed along the surface. Capping the
      // horizontal part beforehand instead leaves the slope to re-inflate it.
      const ground = this.vel.length();
      if (ground > PHYSICS.runSpeed) {
        const target = Math.max(PHYSICS.runSpeed, ground - PHYSICS.overspeedFriction * dt);
        this.vel.multiplyScalar(target / ground);
      }
    } else {
      // --- airborne: same force model, weaker, and capped lower -------------
      if (this.wishMag > 0.001) {
        this.turnToward(Math.atan2(_wish.x, _wish.z), PHYSICS.airTurnRate * dt);
        const cap = PHYSICS.airMaxSteer * this.wishMag;
        const along = this.vel.x * _wish.x + this.vel.z * _wish.z;
        const addSpeed = cap - along;
        if (addSpeed > 0) {
          const a = Math.min(PHYSICS.airAccel * dt, addSpeed);
          this.vel.x += _wish.x * a;
          this.vel.z += _wish.z * a;
        }
      }
      // Holding jump while still rising buys extra height, up to jumpHoldMax.
      let g = PHYSICS.gravity;
      if (this.vel.y > 0 && input.jumpHeld && this.jumpHold < PHYSICS.jumpHoldMax) {
        this.jumpHold += dt;
        g *= PHYSICS.jumpHoldGravityScale;
      }
      this.vel.y += g * dt;
    }
  }

  updateSlide(dt) {
    this.slideTime += dt;
    if (this.grounded) {
      // Steeper slope -> stronger pull, same physical rule as running.
      this.applySlopeGravity(dt);

      // Only weak steering: he can nudge his heading, not choose it.
      if (this.wishMag > 0.001) {
        this.vel.x += _wish.x * PHYSICS.slideSteer * dt;
        this.vel.z += _wish.z * PHYSICS.slideSteer * dt;
      }

      const sp = this.speed;
      if (sp > 1e-4) {
        const scale = Math.max(0, sp - PHYSICS.slideFriction * dt) / sp;
        this.vel.x *= scale;
        this.vel.z *= scale;
      }
      if (sp > PHYSICS.slideMaxSpeed) {
        const scale = PHYSICS.slideMaxSpeed / sp;
        this.vel.x *= scale;
        this.vel.z *= scale;
      }
      this.projectOntoFloor();
    } else {
      this.vel.y += PHYSICS.gravity * dt;
    }

    // He is along for the ride, so he faces wherever he is actually sliding.
    if (this.speed > 0.2) this.turnToward(Math.atan2(this.vel.x, this.vel.z), PHYSICS.turnRate * dt);
  }

  tryJump(input) {
    const canJump = this.grounded || this.coyote > 0;
    if (!(this.jumpBuffered > 0 && canJump)) return;

    this.jumpBuffered = 0;
    this.coyote = 0;
    this.jumpHold = 0;
    this.noSnap = PHYSICS.jumpNoSnap;   // don't let the snap yank him back down
    this.vel.y = PHYSICS.jumpVel;

    // On a steep face, straight up does not actually separate him from the
    // surface — he just slides up it, stays in contact, and gets shoved
    // straight back into the slide. Add a shove along the ground normal,
    // scaled by steepness so a normal jump on flat ground is untouched.
    const steep = 1 - Math.max(0, Math.min(1, this.groundNormal.y));
    if (steep > 0.01) this.vel.addScaledVector(this.groundNormal, PHYSICS.jumpNormalBoost * steep);

    this.grounded = false;
    this.state = 'jump';   // jumping is also the way out of a belly slide
    this.slideTime = 0;
  }

  // ---------------------------------------------------------------------------
  //  Collision: iterative capsule depenetration against nearby triangles.
  // ---------------------------------------------------------------------------
  collide() {
    const R = PHYSICS.radius;
    const wasGrounded = this.grounded;
    this.grounded = false;
    this.hitWall = false;
    this.hitCeiling = false;

    let bestFloorY = -Infinity;
    _n.set(0, 1, 0);

    for (let iter = 0; iter < PHYSICS.maxSlideIters; iter++) {
      _base.set(this.pos.x, this.pos.y + R, this.pos.z);
      _tip.set(this.pos.x, this.pos.y + PHYSICS.height - R, this.pos.z);
      _min.set(this.pos.x - R, this.pos.y - R, this.pos.z - R);
      _max.set(this.pos.x + R, this.pos.y + PHYSICS.height + R, this.pos.z + R);

      const tris = this.world.query(_min, _max, this._tris);
      let deepest = null;
      for (let i = 0; i < tris.length; i++) {
        const hit = this.world.capsuleTri(_base, _tip, R, tris[i]);
        if (hit && (deepest === null || hit.depth > deepest.depth)) deepest = hit;
      }
      if (!deepest) break;

      // push out along the contact normal
      this.pos.x += deepest.nx * (deepest.depth + PHYSICS.skin);
      this.pos.y += deepest.ny * (deepest.depth + PHYSICS.skin);
      this.pos.z += deepest.nz * (deepest.depth + PHYSICS.skin);

      // kill velocity heading into the surface
      const into = this.vel.x * deepest.nx + this.vel.y * deepest.ny + this.vel.z * deepest.nz;
      if (into < 0) {
        this.vel.x -= deepest.nx * into;
        this.vel.y -= deepest.ny * into;
        this.vel.z -= deepest.nz * into;
      }

      // Classify from the CONTACT normal, not the triangle's winding — see
      // the note in collision.js about inconsistently wound source geometry.
      const kind = classifyNormal(deepest.ny);
      if (kind === FLOOR) {
        this.grounded = true;
        if (deepest.ny > bestFloorY) { bestFloorY = deepest.ny; _n.set(deepest.nx, deepest.ny, deepest.nz); }
      } else if (kind === CEILING) {
        this.hitCeiling = true;
        if (this.vel.y > 0) this.vel.y = 0;
      } else {
        this.hitWall = true;
      }
    }

    if (this.grounded) {
      this.groundNormal.copy(_n);
    } else if (wasGrounded && this.noSnap <= 0) {
      // Ground snap: keep him glued to the surface over crests and down slopes
      // instead of launching off every bump.
      //
      // Deliberately NOT gated on vel.y <= 0. Travelling along a slope keeps
      // velocity tangent to it, so running uphill has a positive vel.y while
      // still firmly on the ground — gating on that let him sail off up ramps
      // as a projectile and skip slope physics entirely. A short timer set at
      // jump time is what stops the snap fighting an intentional jump.
      _rayOrigin.set(this.pos.x, this.pos.y + R, this.pos.z);
      const hit = this.world.raycast(_rayOrigin, DOWN, R + PHYSICS.groundSnap, this._tris);
      if (hit && classifyNormal(hit.normal.y) === FLOOR) {
        // Rest the capsule TANGENT to the slope, not with its feet on the
        // vertical ray hit. A sphere of radius R sitting on a plane of normal
        // n is R/n.y above the point directly beneath its centre — putting the
        // feet at the hit point instead buries it by R*(1-n.y), which the next
        // frame's depenetration then shoves back out. That fight was the
        // uphill/downhill jitter: its amplitude measured exactly R*(1-n.y).
        const ny = Math.max(hit.normal.y, 1e-3);
        this.pos.y = (_rayOrigin.y - hit.dist) + R * (1 / ny - 1);
        this.grounded = true;
        this.groundNormal.copy(hit.normal);
        // Track the surface exactly: drop motion along its normal, keeping the
        // tangential part (so a downhill run keeps its speed).
        this.vel.addScaledVector(this.groundNormal, -this.vel.dot(this.groundNormal));
      }
    }
  }

  // ---------------------------------------------------------------------------
  //  State machine
  // ---------------------------------------------------------------------------
  updateState(dt) {
    if (this.state === 'slide') {
      const standable = this.groundNormal.y >= PHYSICS.standNormalY;
      const slowEnough = this.speed < PHYSICS.slideExitSpeed;
      if (this.grounded && standable && slowEnough && this.slideTime >= PHYSICS.slideMinTime) {
        this.state = this.speed > 0.1 ? 'run' : 'idle';
        this.slideTime = 0;
      } else if (!this.grounded) {
        this.state = 'slide';   // stay flopped while briefly airborne
      }
      return;
    }

    if (this.grounded) {
      // The post-jump grace also covers state: leaving a steep slope takes a
      // few frames of contact, and without this he would be forced straight
      // back into a slide before the jump ever got him clear.
      if (this.noSnap <= 0 && this.shouldLoseFooting()) {
        this.state = 'slide';
        this.slideTime = 0;
        return;
      }
      this.jumpHold = 0;
      this.state = this.speed > 0.15 ? 'run' : 'idle';
    } else {
      this.state = this.vel.y > 0 ? 'jump' : 'fall';
    }
  }

  // Speed at which he is currently gaining height on the slope. Negative means
  // the slope is winning and he is being dragged back down it.
  uphillSpeed() {
    const n = this.groundNormal;
    const sin = Math.sqrt(Math.max(0, 1 - n.y * n.y));
    if (sin < 1e-4) return this.speed;   // flat ground: never "losing" a climb
    _down.set(n.x * n.y, n.y * n.y - 1, n.z * n.y).normalize();
    return -this.vel.dot(_down);
  }

  // Two ways to lose your footing:
  //   1. the floor is steeper than the standing threshold — never walkable, or
  //   2. it is steep enough to be slippery and he no longer has the momentum
  //      to climb it. This is measured as *uphill* speed rather than raw speed
  //      on purpose: on a steep face he reaches an equilibrium where his run
  //      accel balances gravity and he is quietly sliding backwards. Raw speed
  //      is still high there, but he has plainly lost the climb, which is the
  //      moment he should flop onto his belly.
  shouldLoseFooting() {
    const ny = this.groundNormal.y;
    if (ny < PHYSICS.standNormalY) return true;
    if (ny < PHYSICS.slipNormalY && this.uphillSpeed() < PHYSICS.slipSpeed) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  //  Push the simulation result onto the visual rig.
  // ---------------------------------------------------------------------------
  applyTo(mario, dt) {
    mario.object.position.copy(this.pos);
    // `facing` is authoritative and is driven by the movement code (by input
    // while running or airborne, by travel direction while sliding), so this
    // only has to publish it to the visual rig.
    mario.object.rotation.y = this.facing;
  }
}
