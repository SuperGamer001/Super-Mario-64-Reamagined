// =============================================================================
//  Animation — procedural bone posing.
//
//  Mario64.glb is rigged but ships no animation clips, so everything is
//  authored here. Two layers, deliberately kept apart:
//
//    1. POSES — static shapes, blended smoothly (idle <-> run <-> skid ...).
//    2. Overlays — per-frame cyclic motion (the run cycle, idle bob, skid
//       lean, stop wobble) added AFTER the smoothing, so fast motion stays
//       crisp instead of being averaged away.
//
//  Feet are then pinned: whichever foot is lowest is locked to the floor and
//  the body is moved to suit, so bending his legs makes him bob DOWN rather
//  than making his feet float.
//
//  --- axis conventions for THIS armature -------------------------------------
//  Measured by rotating each bone and watching where its chain tip went; bone
//  roll differs between the spine, legs and arms, so they are genuinely not
//  the same axis and guessing gets it wrong. Mario's model faces +Z.
//
//    Spine (Lower_Body, Upper_Body, Head)
//        X : bend forward (+) / arch back (-)      <- sagittal
//        Y : twist (the idle head-look)
//        Z : side bend
//    Legs (Hip -> Knee -> Leg -> Foot); NOTE the names are offset by one
//    joint: "Knee" is the THIGH bone and "Leg" is the SHIN.
//        Z : sagittal. On the THIGH, + swings the right leg forward; the left
//            leg is mirrored, so the SAME sign on both gives an antiphase
//            stride. On the SHIN, knee FLEXION (heel toward the backside) is
//            -Z on the right and +Z on the left — the opposite sign bends the
//            knee forwards, which is what made his legs look broken.
//        X : splay outward. Keep near zero or he runs like a cowboy.
//    Feet
//        Z : toe-in is +Z on the right foot, -Z on the left.
//    Arms (Elbo -> Arm -> Arm -> Wrist)
//        Elbo X : swing fore (+) / aft (-) — OPPOSITE signs give antiphase
//        Elbo Z : lower (+) / raise (-) on the right, mirrored on the left
//        Armw    Z : flexion is -Z on the right, +Z on the left
// =============================================================================
import * as THREE from 'three';
import { ANIM, PHYSICS } from './config.js';

// -----------------------------------------------------------------------------
//  Pose library — the "art" layer. Edit freely.
// -----------------------------------------------------------------------------
export const POSES = {
  // Standing: arms hanging down and bent at the Armw, knees softly bent.
  idle: {
    Lower_Body: [0, 0, 0],
    Upper_Body: [0.0, 0, 0],
    Head: [-0.14, 0, 0],

    Right_Elbo: [0, 0, 0.8],   // +Z drops the right arm out of the T-pose
    Right_Arm: [0, 0, 0.62],      // -Z folds the right forearm up
    Left_Elbo: [0, 0, -0.8],
    Left_Arm: [0, 0, -0.62],

    Right_Knee: [0, 0, 0.07],       // a little stance bend, no splay
    Right_Leg: [0, 0, -0.14],
    Left_Knee: [0, 0, -0.07],
    Left_Leg: [0, 0, 0.14],
  },

  // Sprinting: rooted at the hips — a deep forward lean and a low centre of
  // gravity, with the arms carried lower and folded rather than flung skyward.
  run: {
    Lower_Body: [0.14, 0, 0],     // the lean starts here, at the hips
    Upper_Body: [0.20, 0, 0],
    Head: [-0.26, 0, 0],          // ...but he still looks where he is going

    Right_Elbo: [0, 0, 0.20],   // carried at chest height, not overhead
    Right_Arm: [0, 0, -0.18],   // Armws folded, but not up under his chin
    Left_Elbo: [0, 0, -0.20],
    Left_Arm: [0, 0, 0.18],

    // Pigeon-toed, the way he runs in SM64. His bind pose has the feet splayed
    // ~45 degrees OUTWARD, so turning them in takes real rotation: most of it
    // as an internal twist of the whole leg (Y on the thigh, which is almost
    // pure yaw), and the rest at the ankle. Doing it all at the ankle would
    // need ~100 degrees and would visibly wring the foot off the leg.
    Right_Knee: [0, 0, 0], 
    Right_Foot: [0, 0, 0.5],
    Left_Knee: [0, 0, 0],
    Left_Foot: [0, 0, -0.5],
  },

  // Digging his heels in through a hard direction change.
  skid: {
    Lower_Body: [-0.22, 0, 0],    // weight thrown back
    Upper_Body: [-0.10, 0, 0],
    Head: [0.10, 0, 0],

    Right_Elbo: [0, 0, -0.70],  // arms flung wide for balance
    Right_Arm: [-0.30, 0, 0],
    Left_Elbo: [0, 0, 0.70],
    Left_Arm: [-0.30, 0, 0],

    Right_Knee: [0, 0, -0.35],      // front foot planted, back leg trailing
    Right_Leg: [0, 0, 0.55],
    Left_Knee: [0, 0, 0.30],
    Left_Leg: [0, 0, 0.20],
  },

  // Face-down: chest arched, arms flung out, head craned up, legs kicked up.
  // The flop onto the horizontal is the tilt group (ANIM.slidePitch).
  bellySlide: {
    Lower_Body: [-0.18, 0, 0],
    Upper_Body: [-0.52, 0, 0],
    Head: [-0.80, 0, 0],

    Right_Elbo: [0, 0, -0.28],
    Right_Arm: [0, 0, 0],
    Left_Elbo: [0, 0, 0.28],
    Left_Arm: [0, 0, 0],

    Right_Knee: [0, 0, -0.55],
    Right_Leg: [0, 0, -0.70],
    Left_Knee: [0, 0, 0.55],
    Left_Leg: [0, 0, 0.70],
  },
};

const EMPTY = [0, 0, 0];
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _probe = new THREE.Vector3();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Animator {
  constructor(mario) {
    this.mario = mario;
    this.time = 0;
    this.runPhase = 0;

    this.current = {};
    for (const name of Object.keys(mario.bones)) this.current[name] = { x: 0, y: 0, z: 0 };
    this.add = { x: 0, y: 0, z: 0 };   // scratch for overlay accumulation

    this.tiltPitch = 0;
    this.tiltLift = 0;
    this.tiltRoll = 0;

    this.prevFacing = 0;
    this.prevSpeed = 0;
    this.turnRate = 0;
    this.skid = 0;
    this.wobble = 0;
    this.wobbleT = 0;
  }

  // Driven directly by the player's live state.
  update(dt, player) {
    if (dt <= 0) dt = 1 / 60;
    this.time += dt;

    const speed = player.speed;
    const ratio = clamp(speed / PHYSICS.runSpeed, 0, 1);
    const sliding = player.state === 'slide';
    const airborne = !player.grounded;

    this.trackSignals(dt, player, speed, ratio);

    // --- 1. static base pose, smoothed --------------------------------------
    const base = sliding ? POSES.bellySlide : null;
    const k = 1 - Math.exp(-ANIM.smooth * dt);
    for (const name in this.current) {
      const cur = this.current[name];
      let tx, ty, tz;
      if (base) {
        const p = base[name] || EMPTY;
        tx = p[0]; ty = p[1]; tz = p[2];
      } else {
        // idle -> run by speed, then bent further toward the skid pose
        const i = POSES.idle[name] || EMPTY;
        const r = POSES.run[name] || EMPTY;
        const s = POSES.skid[name] || EMPTY;
        const w = this.skid;
        tx = (i[0] + (r[0] - i[0]) * ratio) * (1 - w) + s[0] * w;
        ty = (i[1] + (r[1] - i[1]) * ratio) * (1 - w) + s[1] * w;
        tz = (i[2] + (r[2] - i[2]) * ratio) * (1 - w) + s[2] * w;
      }
      cur.x += (tx - cur.x) * k;
      cur.y += (ty - cur.y) * k;
      cur.z += (tz - cur.z) * k;
    }

    // --- 2. write bones, adding un-smoothed cyclic overlays ------------------
    for (const name in this.current) {
      const bone = this.mario.bones[name];
      const rest = this.mario.rest[name];
      if (!bone || !rest) continue;
      const c = this.current[name];
      const a = this.overlay(name, ratio, sliding, airborne);
      _euler.set(c.x + a.x, c.y + a.y, c.z + a.z, 'XYZ');
      _quat.setFromEuler(_euler);
      bone.quaternion.copy(rest).multiply(_quat);
    }

    // --- 3. whole-body transforms -------------------------------------------
    const tk = 1 - Math.exp(-ANIM.tiltSmooth * dt);
    this.tiltPitch += ((sliding ? ANIM.slidePitch : 0) - this.tiltPitch) * tk;
    this.tiltLift += ((sliding ? ANIM.slideLift : 0) - this.tiltLift) * tk;
    // Bank into a hard turn — he throws his weight sideways.
    const rollWant = sliding ? 0 : clamp(-this.turnRate * ANIM.turnLean, -ANIM.turnLeanMax, ANIM.turnLeanMax) * ratio;
    this.tiltRoll += (rollWant - this.tiltRoll) * tk;
    this.mario.tilt.rotation.set(this.tiltPitch, 0, this.tiltRoll);
    this.mario.tilt.position.y = this.tiltLift;

    // --- 4. pin the feet ----------------------------------------------------
    if (!sliding) this.plantFeet();
    else this.mario.model.position.y = this.mario.modelBaseY;
  }

  // Derive the signals the overlays need: stride phase, turn rate, skid and
  // the post-stop wobble.
  trackSignals(dt, player, speed, ratio) {
    // Stride advances with DISTANCE, not time, so his feet never skate.
    this.runPhase += speed * ANIM.strideScale * dt;

    const dFacing = wrapPi(player.facing - this.prevFacing) / dt;
    this.prevFacing = player.facing;
    this.turnRate += (dFacing - this.turnRate) * (1 - Math.exp(-ANIM.turnSmooth * dt));

    // Skidding: hauling the heading around while carrying real speed.
    const skidWant = clamp((Math.abs(this.turnRate) / ANIM.skidTurnRef - 0.35), 0, 1) * ratio;
    this.skid = Math.max(skidWant, this.skid - dt / ANIM.skidDecay);
    this.skid = clamp(this.skid, 0, 1);
  }

  // Additive, un-smoothed per-bone motion.
  overlay(name, ratio, sliding, airborne) {
    const a = this.add;
    a.x = 0; a.y = 0; a.z = 0;
    if (sliding) return a;

    const p = this.runPhase;
    const sinP = Math.sin(p), cosP = Math.cos(p);

    // ---- run cycle -------------------------------------------------------
    // Legs: same sign both sides — the mirrored bind pose turns that into an
    // antiphase stride. Arms pump opposite their own-side leg.
    if (ratio > 0.01 && !airborne) {
      const legAmp = ANIM.legSwing * ratio;
      const armAmp = ANIM.armSwing * ratio;
      // The knee flexes only while its own leg is swinging through, tucking
      // the foot up to clear the ground; it is near straight at footstrike and
      // through stance. Flexion is -Z on the right shin and +Z on the left, so
      // each leg gets its own half-wave with its own sign.
      const shin = Math.sin(p - ANIM.shinLag);
      const flexR = ANIM.shinSwing * ratio * Math.max(0, shin);
      const flexL = ANIM.shinSwing * ratio * Math.max(0, -shin);
      // Armws fold a little tighter as each arm drives forward
      const bendR = ANIM.armBend * ratio * (0.5 - 0.5 * sinP);
      const bendL = ANIM.armBend * ratio * (0.5 + 0.5 * sinP);
      switch (name) {
        case 'Right_Knee': a.z += legAmp * sinP; break;
        case 'Left_Knee':  a.z += legAmp * sinP; break;
        case 'Right_Leg':  a.z -= flexR; break;
        case 'Left_Leg':   a.z += flexL; break;

        case 'Right_Elbo': a.x += -armAmp * sinP + 0.4; break;
        case 'Left_Elbo':  a.x += armAmp * sinP + 0.4; break;
        case 'Right_Arm': a.z -= bendR; break;
        case 'Left_Arm':  a.z += bendL; break;
        // the torso counter-rotates against the arms, twisting at the waist
        case 'Upper_Body': a.y += ANIM.torsoTwist * ratio * sinP;
                           a.x += ANIM.runBounce * ratio * Math.abs(cosP); break;
        case 'Head': a.y += -ANIM.torsoTwist * 0.5 * ratio * sinP; break;
      }
    }

    // ---- idle bob --------------------------------------------------------
    // A real squat, not a sideways splay: the thighs swing forward while the
    // shins flex back under him, which lifts his feet — and the foot pinning
    // below then drops his BODY by that much, which is the dip you see.
    // Symmetric pose, so the two sides take opposite signs.
    const idleAmt = 1 - ratio;
    if (idleAmt > 0.01 && !airborne) {
      const bob = Math.sin(this.time * ANIM.idleBobRate) * 0.5 + 0.5 * 1.4;   // 0..1
      const squat = ANIM.idleSquat * bob * idleAmt;
      const shin = squat * ANIM.squatShinRatio;
      switch (name) {
        case 'Right_Knee': a.z += squat; break;
        case 'Left_Knee':  a.z -= squat; break;
        case 'Right_Leg':  a.z -= shin; break;
        case 'Left_Leg':   a.z += shin; break;
        case 'Upper_Body': a.x += Math.sin(this.time * ANIM.idleBreathRate) * ANIM.idleBreathAmp * idleAmt; break;
        case 'Head': {
          // straight -> left -> straight -> right, forever
          const phase = (this.time / ANIM.idleLookPeriod) * Math.PI * 2;
          a.y += Math.sin(phase) * ANIM.idleLookAngle * idleAmt;
          break;
        }
        case 'Right_Elbo': a.z += bob * ANIM.idleArmSway * idleAmt; break;
        case 'Left_Elbo':  a.z += -bob * ANIM.idleArmSway * idleAmt; break;
      }
    }

    // ---- stop wobble -----------------------------------------------------
    if (this.wobble > 0.001) {
      const w = Math.sin(this.wobbleT * ANIM.wobbleRate) * this.wobble * ANIM.wobbleAmp;
      if (name === 'Upper_Body') a.z += w;
      else if (name === 'Lower_Body') a.z -= w * 0.5;
      else if (name === 'Head') a.z += w * 0.7;
    }

    return a;
  }

  // Keep whichever foot is lowest on the floor, moving the BODY instead.
  // Without this, bending his legs just lifts his feet into the air.
  plantFeet() {
    const m = this.mario;
    // Measure with no correction applied, so the fix-up is exact in one pass
    // (the model's Y offset moves the feet 1:1).
    m.model.position.y = m.modelBaseY;
    m.object.updateMatrixWorld(true);

    let lowest = Infinity;
    for (const name of ['Right_Foot', 'Left_Foot']) {
      const bone = m.bones[name];
      if (!bone) continue;
      lowest = Math.min(lowest, bone.getWorldPosition(_probe).y);
    }
    if (!Number.isFinite(lowest)) return;

    const rel = lowest - m.object.position.y;
    const correction = clamp(m.footRestY - rel, -ANIM.footPlantLimit, ANIM.footPlantLimit);
    m.model.position.y = m.modelBaseY + correction;
  }
}
