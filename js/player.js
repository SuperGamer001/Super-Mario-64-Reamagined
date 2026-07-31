// =============================================================================
//  Player — movement, collision response and the movement state machine.
//
//  States: idle | run | crouch | crawl | jump | fall | slide
//          backflip | longjump | pound        <- the crouch moves
//          triplejump                         <- the third jump of a chain
//          punch1 | punch2 | kick | dive      <- attacks
//  Adding a state means adding a case in updateState() plus (optionally) a
//  pose in animation.js — nothing else in the codebase needs to change.
//
//  The crouch (hold Shift) is the gateway to three moves, exactly as in SM64:
//
//    crouch + jump, standing still     -> backflip   (up and over backwards)
//    crouch + jump, moving             -> long jump  (flat, fast, committed)
//    crouch pressed in mid-air         -> ground pound
//
//  Attack (E / left mouse) reads his speed and picks the move for you:
//
//    standing        -> right fist, then left fist, then a kick (a chain)
//    jogging         -> the kick on its own
//    sprinting       -> a diving tackle, which lands straight into a slide
//
//  Jump, land, and jump again inside jumpChainWindow for the triple jump: each
//  goes higher than the last and the third turns a front flip.
//
//  backflip/longjump/triplejump/dive/pound are LOCKED states: once started they
//  own the state machine until he touches down, so the ordinary grounded and
//  airborne rules can not quietly reclassify him as 'fall' halfway through a
//  flip. That lock is `airAction` (aerials), `pound` (its own phase machine)
//  and `attack` (which survives leaving the ground, because the kick does).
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

    this.crouching = false;    // Shift held, and he is actually able to crouch
    this.airAction = '';       // '' | backflip | longjump | triplejump | dive
    this.poundPhase = '';      // '' | 'spin' | 'drop' | 'land'
    this.actionTime = 0;       // seconds since the current action started; the
                               // animator drives the flip/spin angle off this
    this.longJumpChain = 0;    // window in which another long jump inherits speed

    this.attack = '';          // '' | 'punch1' | 'punch2' | 'kick'
    this.attackTime = 0;
    this.attackBuffered = 0;   // early attack press, like jumpBuffered
    this.comboStep = 0;        // 0..3 — where he is in the punch/punch/kick chain
    this.comboWindow = 0;      // time left to carry the chain on

    this.jumpChain = 0;        // 0 = none, 1/2/3 = which jump of a triple
    this.jumpChainWindow = 0;  // time left to chain the next one
    this.prevGrounded = true;  // for spotting the exact frame he touches down

    this.danceQueued = 0;      // seconds of celebration owed, paid on landing
    this.danceTime = 0;        // ...and how much of it is left to play
    this.danceTotal = 0;       // ...out of how much, so the phase can be derived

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
    this.updateCrouch(input);
    this.tryAttack();
    if (this.attack) this.updateAttack(dt);

    if (this.danceTime > 0) this.updateDance(dt);
    else if (this.poundPhase) this.updatePound(dt);
    else if (this.state === 'slide') this.updateSlide(dt);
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
    this.attackBuffered = input.attackPressed ? PHYSICS.attackBuffer : Math.max(0, this.attackBuffered - dt);
    this.noSnap = Math.max(0, this.noSnap - dt);
    this.longJumpChain = Math.max(0, this.longJumpChain - dt);
    if (this.airAction || this.poundPhase) this.actionTime += dt;

    // The combo only lapses once he is not mid-swing; otherwise a long kick
    // would time its own chain out before it had finished playing.
    this.comboWindow = Math.max(0, this.comboWindow - dt);
    if (!this.attack && this.comboWindow <= 0) this.comboStep = 0;

    // The jump chain's window is opened on touchdown (see updateState) and
    // shuts on its own here, which is what makes a late jump start over.
    this.jumpChainWindow = Math.max(0, this.jumpChainWindow - dt);
    if (this.grounded && this.jumpChainWindow <= 0) this.jumpChain = 0;

    // A celebration owed is paid the moment his feet are back down — grabbing a
    // Star at the top of a jump should not have him dancing through the fall.
    if (this.danceQueued > 0 && this.grounded && this.state !== 'slide' && !this.poundPhase) {
      this.danceTime = this.danceQueued;
      this.danceTotal = this.danceQueued;
      this.danceQueued = 0;
      this.attack = '';
      this.airAction = '';
      this.jumpChain = 0;
    }
  }

  // Ask for a celebration. It starts when he next lands, not now.
  queueDance(seconds) { this.danceQueued = seconds; }

  get danceElapsed() { return this.danceTotal - this.danceTime; }

  // '' | 'spin' | 'pose'. A quick spin, then down on one knee for the rest of
  // it. The animator picks the pose off this and the camera pushes in on the
  // switch to 'pose', so both are driven by the same one answer.
  get dancePhase() {
    if (this.danceTime <= 0) return '';
    return this.danceElapsed < PHYSICS.danceSpinTime ? 'spin' : 'pose';
  }

  updateDance(dt) {
    this.danceTime -= dt;
    // Rooted for the duration. Nothing to integrate, so nothing else runs.
    this.vel.set(0, 0, 0);
    if (this.danceTime <= 0) this.danceTime = 0;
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
    // A punch plants his feet: no drive, no turning, and the ordinary ground
    // friction hauls him to a stop. (The kick is the opposite — it launches
    // him — so it is deliberately not included here.)
    if (this.attack && this.attack !== 'kick' && this.grounded) {
      _wish.set(0, 0, 0);
      this.wishMag = 0;
    }

    if (this.grounded) {
      // Crouched, he shuffles: a fraction of the speed, a fraction of the
      // agility. Same force model throughout, only the numbers change.
      const crouched = this.crouching;
      const topSpeed = crouched ? PHYSICS.crouchSpeed : PHYSICS.runSpeed;
      const accel = crouched ? PHYSICS.crouchAccel : PHYSICS.groundAccel;

      // Right after landing a long jump he is travelling far faster than any
      // ground speed cap allows, and friction would strip that before he could
      // spend it on another one. Coast instead, for exactly the chain window.
      const coasting = this.longJumpChain > 0;

      if (this.wishMag > 0.001) {
        // 1. Swing the body toward the stick. From a standstill this is nearly
        //    instant, so he snaps to face a new direction the moment you move;
        //    at speed it is merely very fast, which reads as a hard carve.
        const snap = this.speed < PHYSICS.snapSpeed;
        const rate = crouched
          ? (snap ? PHYSICS.crouchSnapTurnRate : PHYSICS.crouchTurnRate)
          : (snap ? PHYSICS.snapTurnRate : PHYSICS.turnRate);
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
        const wishSpeed = topSpeed * this.wishMag;
        const along = this.vel.dot(_tmp);
        const addSpeed = wishSpeed - along;
        if (addSpeed > 0) this.vel.addScaledVector(_tmp, Math.min(accel * dt, addSpeed));
      } else if (!coasting) {
        const drop = (crouched ? PHYSICS.crouchFriction : PHYSICS.groundFriction) * dt;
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
      if (ground > topSpeed && !coasting) {
        const target = Math.max(topSpeed, ground - PHYSICS.overspeedFriction * dt);
        this.vel.multiplyScalar(target / ground);
      }
    } else {
      // --- airborne: same force model, weaker, and capped lower -------------
      // A flip or a dive is a committed move, so both the steering force and
      // the heading authority are cut right down for the duration.
      const action = this.airAction;
      // A triple jump is still an ordinary jump as far as CONTROL goes — it is
      // only the flip that makes it look special, so it keeps full air steering
      // and the jump-hold height bonus. The committed moves are the ones that
      // pick a direction and go. (Without this the triple jump came out LOWER
      // than the double, because the double could be held and it could not.)
      const committed = action === 'longjump' || action === 'backflip' || action === 'dive';
      const accel = action === 'longjump' ? PHYSICS.longJumpAirAccel
        : action === 'backflip' ? PHYSICS.backflipAirAccel
          : action === 'dive' ? PHYSICS.diveAirAccel
            : PHYSICS.airAccel;
      if (this.wishMag > 0.001) {
        const turn = committed ? PHYSICS.actionAirTurnRate : PHYSICS.airTurnRate;
        this.turnToward(Math.atan2(_wish.x, _wish.z), turn * dt);
        const cap = PHYSICS.airMaxSteer * this.wishMag;
        const along = this.vel.x * _wish.x + this.vel.z * _wish.z;
        const addSpeed = cap - along;
        // Note this can only ever ADD speed, so a long jump already travelling
        // at 20 is never braked by steering into its own direction.
        if (addSpeed > 0) {
          const a = Math.min(accel * dt, addSpeed);
          this.vel.x += _wish.x * a;
          this.vel.z += _wish.z * a;
        }
      }
      // Holding jump while still rising buys extra height, up to jumpHoldMax.
      // Not during a committed move or an attack: a floaty long jump is not a
      // long jump, and a kick you can hang on is not a kick.
      let g = PHYSICS.gravity;
      if (!committed && !this.attack && this.vel.y > 0 && input.jumpHeld && this.jumpHold < PHYSICS.jumpHoldMax) {
        this.jumpHold += dt;
        g *= PHYSICS.jumpHoldGravityScale;
      }
      this.vel.y += g * dt;
    }
  }

  // ---------------------------------------------------------------------------
  //  Crouch, and the moves it unlocks
  // ---------------------------------------------------------------------------

  // Read Shift. Also the one place a ground pound can begin.
  updateCrouch(input) {
    // Starting a crouch in mid-air is the ground pound. The PRESS is what
    // matters, not the hold — otherwise jumping with Shift already down would
    // pound immediately, and a long jump (which is launched from a crouch)
    // could never get off the ground.
    if (input.crouchPressed && !this.grounded && !this.poundPhase
        && this.state !== 'slide' && this.danceTime <= 0) {
      this.startPound();
      return;
    }
    this.crouching = input.crouchHeld && this.grounded
      && !this.poundPhase && this.state !== 'slide' && this.danceTime <= 0;
  }

  // A crouched jump long-jumps if he is going somewhere and backflips if he is
  // not — or if he is asking to go backwards, which is the one case where
  // "jump from a crouch" should throw him the way he came rather than forward.
  wantsLongJump() {
    if (this.longJumpChain > 0) return true;      // chaining beats everything
    if (this.speed < PHYSICS.longJumpMinSpeed) return false;
    if (this.wishMag <= 0.1) return false;
    return _wish.x * Math.sin(this.facing) + _wish.z * Math.cos(this.facing) > -0.2;
  }

  startBackflip() {
    this.airAction = 'backflip';
    this.actionTime = 0;
    this.vel.y = PHYSICS.backflipVel;
    // Straight back down his own heading. He keeps FACING forward, so the flip
    // reads as going over backwards rather than as a turn-and-jump.
    this.vel.x = -Math.sin(this.facing) * PHYSICS.backflipBack;
    this.vel.z = -Math.cos(this.facing) * PHYSICS.backflipBack;
  }

  startLongJump() {
    // Inside the chain window he inherits the speed he landed with, plus a
    // little; otherwise the launch is a flat constant. The cap is what stops a
    // perfect chain from accelerating forever.
    const carry = this.longJumpChain > 0 ? this.speed * PHYSICS.longJumpChainBoost : 0;
    const speed = Math.min(PHYSICS.longJumpMaxSpeed, Math.max(PHYSICS.longJumpSpeed, carry));
    this.airAction = 'longjump';
    this.actionTime = 0;
    this.longJumpChain = 0;
    this.vel.y = PHYSICS.longJumpVel;
    this.vel.x = Math.sin(this.facing) * speed;
    this.vel.z = Math.cos(this.facing) * speed;
  }

  // ---------------------------------------------------------------------------
  //  Attacks
  // ---------------------------------------------------------------------------

  // One button, and his speed picks the move. The press is buffered like a
  // jump, so mashing during a swing queues the next link of the chain rather
  // than being dropped.
  tryAttack() {
    if (!(this.attackBuffered > 0)) return;
    if (this.attack || this.poundPhase || this.airAction || this.danceTime > 0) return;
    if (!this.grounded || this.state === 'slide') return;

    this.attackBuffered = 0;
    this.jumpChain = 0;             // any attack breaks a jump chain

    // Sprinting: the whole chain is replaced by a tackle. Both thresholds are
    // fractions of runSpeed, so they still mean "at full speed" and "not at
    // full speed" whatever runSpeed is tuned to.
    if (this.speed >= PHYSICS.runSpeed * PHYSICS.diveSpeedFactor) { this.startDive(); return; }

    // Only a standing attack chains. Moving or crouched it is always the kick,
    // so "attack while moving" is one move rather than three depending on where
    // in the chain you happened to be.
    const standing = this.speed < PHYSICS.runSpeed * PHYSICS.comboSpeedFactor && !this.crouching;
    this.comboStep = standing ? (this.comboStep % 3) + 1 : 3;
    this.attack = this.comboStep === 1 ? 'punch1' : this.comboStep === 2 ? 'punch2' : 'kick';
    this.attackTime = 0;
    if (this.attack === 'kick') this.launchKick();
  }

  // The kick carries him forward and just off the ground. Speed is taken as a
  // floor, not a set: kicking out of a jog should never slow him down.
  launchKick() {
    const dirX = Math.sin(this.facing), dirZ = Math.cos(this.facing);
    const along = this.vel.x * dirX + this.vel.z * dirZ;
    const speed = Math.max(along, PHYSICS.kickForward);
    this.vel.x = dirX * speed;
    this.vel.z = dirZ * speed;
    this.vel.y = PHYSICS.kickUp;
    this.grounded = false;
    this.noSnap = PHYSICS.jumpNoSnap;   // or the snap pulls him straight back down
  }

  startDive() {
    this.airAction = 'dive';
    this.actionTime = 0;
    this.attack = '';
    this.comboStep = 0;
    const dirX = Math.sin(this.facing), dirZ = Math.cos(this.facing);
    const speed = Math.max(this.speed, PHYSICS.diveForward);
    this.vel.x = dirX * speed;
    this.vel.z = dirZ * speed;
    this.vel.y = PHYSICS.diveUp;
    this.grounded = false;
    this.noSnap = PHYSICS.jumpNoSnap;
  }

  updateAttack(dt) {
    this.attackTime += dt;
    const dur = this.attack === 'kick' ? PHYSICS.kickTime : PHYSICS.punchTime;
    if (this.attackTime >= dur) {
      this.attack = '';
      this.comboWindow = PHYSICS.comboWindow;   // the chain stays open a moment
    }
  }

  startPound() {
    this.poundPhase = 'spin';
    this.actionTime = 0;
    this.airAction = '';      // a pound cancels a flip or a dive outright
    this.attack = '';
    this.comboStep = 0;
    this.jumpChain = 0;
    this.jumpBuffered = 0;
    this.vel.set(0, 0, 0);
  }

  // Hang and spin, then straight down, then a beat on the floor. Velocity is
  // assigned rather than accelerated the whole way through: the point of the
  // move is that it ignores momentum, gravity and steering completely.
  updatePound(dt) {
    if (this.poundPhase === 'spin') {
      this.vel.set(0, 0, 0);
      if (this.actionTime >= PHYSICS.poundSpinTime) { this.poundPhase = 'drop'; this.actionTime = 0; }
    } else if (this.poundPhase === 'drop') {
      this.vel.set(0, -PHYSICS.poundSpeed, 0);
      if (this.grounded) { this.poundPhase = 'land'; this.actionTime = 0; this.vel.set(0, 0, 0); }
    } else {
      this.vel.set(0, 0, 0);
      if (this.actionTime >= PHYSICS.poundLandTime) this.poundPhase = '';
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

      // Friction rises as the ground levels out. At slipNormalY — the steepest
      // ground he can still stand on, and so the gentlest a slide ever starts
      // on — this is exactly slideFriction, leaving the slope mechanic alone;
      // out on the flat it is three times that, which is what stops a diving
      // tackle from coasting halfway across the level.
      const level = Math.max(0, Math.min(1,
        (this.groundNormal.y - PHYSICS.slipNormalY) / (1 - PHYSICS.slipNormalY)));
      const friction = PHYSICS.slideFriction
        + (PHYSICS.slideFrictionFlat - PHYSICS.slideFriction) * level;

      const sp = this.speed;
      if (sp > 1e-4) {
        const scale = Math.max(0, sp - friction * dt) / sp;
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
    if (this.poundPhase || this.danceTime > 0) return;   // both hold him still
    const canJump = this.grounded || this.coyote > 0;
    if (!(this.jumpBuffered > 0 && canJump)) return;

    this.jumpBuffered = 0;
    this.coyote = 0;
    this.jumpHold = 0;
    this.noSnap = PHYSICS.jumpNoSnap;   // don't let the snap yank him back down
    this.attack = '';                   // jumping cancels a swing
    this.comboStep = 0;

    // Crouched (or still inside a long jump's chain window), the jump button
    // means one of the two crouch moves instead. Each sets its own velocity.
    if (this.crouching || this.longJumpChain > 0) {
      this.jumpChain = 0;
      if (this.wantsLongJump()) this.startLongJump();
      else this.startBackflip();
    } else {
      // Triple jump. The window is opened on touchdown and shut by tickTimers,
      // so getting here with it still open means he went again immediately.
      //
      // The double comes free, but the third needs him actually going somewhere
      // — otherwise it is a thing you can bounce out on the spot rather than
      // something you build up to. Failing that check restarts the chain rather
      // than repeating the double, so hopping in place stays a single jump.
      const moving = this.speed >= PHYSICS.runSpeed * PHYSICS.tripleSpeedFactor;
      const canChain = this.jumpChainWindow > 0 && this.jumpChain > 0
        && this.jumpChain < 3 && (this.jumpChain < 2 || moving);
      this.jumpChain = canChain ? this.jumpChain + 1 : 1;
      this.jumpChainWindow = 0;
      const third = this.jumpChain === 3;
      this.airAction = third ? 'triplejump' : '';
      if (third) this.actionTime = 0;
      this.vel.y = third ? PHYSICS.tripleJumpVel
        : this.jumpChain === 2 ? PHYSICS.doubleJumpVel
          : PHYSICS.jumpVel;
    }

    // On a steep face, straight up does not actually separate him from the
    // surface — he just slides up it, stays in contact, and gets shoved
    // straight back into the slide. Add a shove along the ground normal,
    // scaled by steepness so a normal jump on flat ground is untouched.
    const steep = 1 - Math.max(0, Math.min(1, this.groundNormal.y));
    if (steep > 0.01) this.vel.addScaledVector(this.groundNormal, PHYSICS.jumpNormalBoost * steep);

    this.grounded = false;
    this.crouching = false;
    this.state = this.airAction || 'jump';   // also the way out of a belly slide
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
    // Spot the exact frame he touches down — this runs after collide(), so it
    // is the only place `grounded` is this frame's answer rather than last
    // frame's. Landing is what opens the triple jump's window.
    if (this.grounded && !this.prevGrounded && this.jumpChain > 0) {
      this.jumpChainWindow = PHYSICS.jumpChainWindow;
    }
    this.prevGrounded = this.grounded;

    // The celebration outranks everything — it only ever starts with his feet
    // down and holds him there, so nothing else can be in progress anyway.
    if (this.danceTime > 0) { this.state = 'dance'; return; }

    // A ground pound owns the state machine outright, on the ground and off it.
    if (this.poundPhase) { this.state = 'pound'; return; }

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

    // Losing your footing beats anything else he might have been doing.
    // The post-jump grace covers this too: leaving a steep slope takes a few
    // frames of contact, and without it he would be forced straight back into
    // a slide before the jump ever got him clear.
    if (this.grounded && this.noSnap <= 0 && this.shouldLoseFooting()) {
      this.airAction = '';
      this.attack = '';
      this.state = 'slide';
      this.slideTime = 0;
      return;
    }

    if (this.grounded) {
      this.jumpHold = 0;
      // Touching down ends any aerial. Landing a long jump specifically opens
      // the window in which the next crouched jump inherits this speed.
      if (this.airAction === 'longjump') this.longJumpChain = PHYSICS.longJumpChainWindow;
      // ...and a tackle carries straight on into the belly slide, which is
      // where all of its remaining speed goes.
      if (this.airAction === 'dive') {
        this.airAction = '';
        this.state = 'slide';
        this.slideTime = 0;
        return;
      }
      this.airAction = '';
    }

    // An attack owns the state with his feet down or not: the kick throws him
    // off the ground halfway through and must not turn into a plain 'jump'.
    if (this.attack) { this.state = this.attack; return; }

    if (this.grounded) {
      if (this.crouching) this.state = this.speed > PHYSICS.crawlSpeed ? 'crawl' : 'crouch';
      else this.state = this.speed > 0.15 ? 'run' : 'idle';
    } else {
      this.state = this.airAction || (this.vel.y > 0 ? 'jump' : 'fall');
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
