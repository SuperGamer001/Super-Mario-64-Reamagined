// =============================================================================
//  Animation — procedural bone posing.
//
//  Mario64.glb is rigged but ships no animation clips, so poses are authored
//  here as plain data: a map of bone name -> [x, y, z] Euler *deltas from the
//  bind pose*, in radians. Because they're deltas, this file never has to know
//  the armature's baked rest orientations.
//
//  Axis conventions for THIS armature. These were MEASURED by rotating each
//  bone and watching where its chain tip actually went — bone roll differs
//  between the spine and the limbs, so they are genuinely not the same axis
//  and guessing gets it wrong. Mario's model faces +Z:
//
//    Spine (Lower_Body, Upper_Body, Head)
//        local X : bend forward (+) / arch backward (-)   <- sagittal
//        local Y : twist  (this is what the idle head-look uses)
//        local Z : side bend
//    Legs (Right_Hip -> Right_Knee -> Right_Leg -> Right_Foot)
//        local Z : swing/bend backward (-) / forward (+)  <- sagittal
//        local X : splay sideways
//        NOTE the bone names are offset by one joint: "Knee" is the thigh
//        bone and "Leg" is the shin, so the knee bend lives on *_Leg.
//    Arms (Shoulder -> Arm -> Elbo -> Wrist)
//        local Z : lower (+) / raise (-) the arm
//
//  The left-side bones are mirrored in their bind pose, so left limbs take the
//  opposite sign from right limbs to move the same way.
//
//  Adding an animation = adding an entry to POSES and a case in poseFor().
//  Everything else (blending, overlays, applying to the skeleton) is generic.
// =============================================================================
import * as THREE from 'three';
import { ANIM } from './config.js';

// -----------------------------------------------------------------------------
//  Pose library — edit these numbers freely; they are the whole "art" layer.
// -----------------------------------------------------------------------------
export const POSES = {
  // Arms held out, knees bent, crouched down a little. The head-look and
  // breathing motion are layered on top of this at runtime.
  idle: {
    Lower_Body: [0.10, 0, 0],    // +X = bend forward, i.e. hunch down
    Upper_Body: [0.18, 0, 0],
    Head: [-0.14, 0, 0],         // counter-bend so he still looks ahead

    Right_Shoulder: [0, -1.1, 0.34],   // +Z lowers the right arm a touch
    Right_Elbo: [1, 1.3, 0],
    Left_Shoulder: [0, 1.1, -0.34],   // mirrored frame -> opposite sign
    Left_Elbo: [1, -1.3, 0],

    Right_Knee: [0, 0, 0],       // soften the stance
    Right_Leg: [0, 0, 0],
    Left_Knee: [0, 0, 0],
    Left_Leg: [0, 0, 0],
  },

  // Face-down on his belly: chest arched, arms flung out to the sides, head
  // craned up and legs kicked up behind him. The flop onto the horizontal is
  // done by the tilt group (ANIM.slidePitch); these bones do the arch.
  bellySlide: {
    // The body is pitched ~83 deg face-down, so the spine has to give most of
    // that back for him to be looking ahead rather than into the dirt.
    Lower_Body: [-0.18, 0, 0],   // -X arches the spine back -> chest up
    Upper_Body: [-0.52, 0, 0],
    Head: [-0.80, 0, 0],         // crane the head up to look where he's going

    Right_Shoulder: [0, 0, -0.28],  // -Z raises the arm, flung out to the side
    Right_Elbo: [0, 0, -0.15],
    Left_Shoulder: [0, 0, 0.28],
    Left_Elbo: [0, 0, 0.15],

    Right_Knee: [0, 0, -0.55],   // -Z lifts the thigh up behind him
    Right_Leg: [0, 0, -0.70],    // and folds the shin up at the knee
    Left_Knee: [0, 0, 0.55],
    Left_Leg: [0, 0, 0.70],
  },
};

// Map a player state to a pose name. Unlisted states fall back to idle, so
// new movement states are safe to add before their animation exists.
export function poseFor(state) {
  switch (state) {
    case 'slide': return 'bellySlide';
    default: return 'idle';
  }
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();

export class Animator {
  constructor(mario) {
    this.mario = mario;
    this.time = 0;

    // Current (smoothed) Euler delta per bone.
    this.current = {};
    for (const name of Object.keys(mario.bones)) this.current[name] = { x: 0, y: 0, z: 0 };

    this.tiltPitch = 0;
    this.tiltLift = 0;
  }

  update(dt, state) {
    this.time += dt;
    const sliding = state === 'slide';
    const target = POSES[poseFor(state)] || POSES.idle;

    // --- blend every bone toward the target pose ---------------------------
    const k = 1 - Math.exp(-ANIM.smooth * dt);
    for (const name in this.current) {
      const cur = this.current[name];
      const want = target[name];
      const tx = want ? want[0] : 0, ty = want ? want[1] : 0, tz = want ? want[2] : 0;
      cur.x += (tx - cur.x) * k;
      cur.y += (ty - cur.y) * k;
      cur.z += (tz - cur.z) * k;
    }

    // --- additive overlays, only while upright -----------------------------
    let lookY = 0, breathe = 0;
    if (!sliding) {
      // Look loop: straight -> left -> straight -> right -> repeat.
      const phase = (this.time / ANIM.idleLookPeriod) * Math.PI * 2;
      lookY = Math.sin(phase) * ANIM.idleLookAngle;
      breathe = Math.sin(this.time * ANIM.idleBreathRate) * ANIM.idleBreathAmp;
    }

    // --- write the skeleton -------------------------------------------------
    for (const name in this.current) {
      const bone = this.mario.bones[name];
      const rest = this.mario.rest[name];
      if (!bone || !rest) continue;
      const c = this.current[name];
      let x = c.x, y = c.y, z = c.z;
      if (name === 'Head') y += lookY;
      if (name === 'Upper_Body') x += breathe;
      _euler.set(x, y, z, 'XYZ');
      _quat.setFromEuler(_euler);
      bone.quaternion.copy(rest).multiply(_quat);
    }

    // --- whole-body flop onto his belly ------------------------------------
    const tk = 1 - Math.exp(-ANIM.tiltSmooth * dt);
    this.tiltPitch += ((sliding ? ANIM.slidePitch : 0) - this.tiltPitch) * tk;
    this.tiltLift += ((sliding ? ANIM.slideLift : 0) - this.tiltLift) * tk;
    this.mario.tilt.rotation.x = this.tiltPitch;
    this.mario.tilt.position.y = this.tiltLift;
  }
}
