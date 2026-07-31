// =============================================================================
//  Animation — procedural bone posing.
//
//  Mario64.glb is rigged but ships no animation clips, so everything is
//  authored here. Two layers, deliberately kept apart:
//
//    1. POSES — static shapes, blended smoothly (idle <-> run <-> crouch ...).
//    2. Overlays — per-frame cyclic motion (the run cycle, the crawl cycle,
//       idle bob, stop wobble) added AFTER the smoothing, so fast motion stays
//       crisp instead of being averaged away.
//
//  Feet are then pinned: whichever foot is lowest is locked to the floor and
//  the body is moved to suit, so bending his legs makes him bob DOWN rather
//  than making his feet float. That is also what makes the crouch work — the
//  pose folds his legs, and the pinning turns that into a body that sinks.
//
//  --- axis conventions for THIS armature -------------------------------------
//  Measured from the armature itself (bone rest transforms resolved to world
//  space), not guessed. Bone roll differs between the spine, legs and arms, so
//  they are genuinely not the same axis. Mario's model faces +Z.
//
//  Deltas are applied as `rest * delta`, i.e. in each bone's BIND frame, so
//  every axis below is fixed to the bind pose and is carried around by the
//  parents — exactly like a real joint.
//
//    Spine (Lower_Body, Upper_Body, Head)
//        X : bend forward (+) / arch back (-)      <- sagittal
//        Y : twist (the idle head-look)
//        Z : side bend
//        NOTE the legs are NOT children of Lower_Body — they hang off the same
//        parent — so leaning the torso leaves them where they are.
//    Legs (Hip -> Knee -> Leg -> Foot); NOTE the names are offset by one
//    joint: "Knee" is the THIGH bone and "Leg" is the SHIN.
//        Z : sagittal. On the THIGH, + swings the right leg forward; the left
//            leg is mirrored, so the SAME sign on both gives an antiphase
//            stride. On the SHIN, knee FLEXION (heel toward the backside) is
//            -Z on the right and +Z on the left.
//        X : on the THIGH, splay outward — but only while the leg still points
//            down. Swing it forward into a squat and the splay axis lines up
//            with the leg and does nothing; use the HIP's X for knees-out.
//        Hip X : abduction, same sign both sides. This is the knees-out of a
//            crouch, applied above the thigh so it survives the fold.
//    Feet
//        X : toe up (+) / pointed (-), same sign both sides
//        Z : toe-in is +Z on the right foot, -Z on the left
//    Arms — Right_Shoulder -> Right_Arm -> Right_Elbo -> Right_Wrist, so
//    "Arm" is the SHOULDER joint and "Elbo" is the ELBOW. (An earlier pass had
//    these the wrong way round, which is why the run swung his forearms while
//    his upper arms stayed stuck out near the T-pose.) Shoulders are not posed.
//        Arm  Z : drop out of the T-pose. + on the right, - on the left.
//        Arm  X : swing fore (+) / aft (-). OPPOSITE signs give antiphase.
//        Elbo X : flexion, forearm folds forward. SAME sign both sides.
//
//  Arms use a ZYX euler order (see ORDER below) so the fore/aft swing is
//  applied to the T-posed arm BEFORE it is dropped to his side. In XYZ order
//  the drop happens first and the swing then becomes a rotation about the
//  vertical — the hand circles his belly at constant height instead of
//  swinging through a proper sagittal arc.
// =============================================================================
import * as THREE from 'three';
import { ANIM, PHYSICS } from './config.js';

// -----------------------------------------------------------------------------
//  Pose library — the "art" layer. Edit freely.
// -----------------------------------------------------------------------------
export const POSES = {
  // Standing: arms hanging down and bent at the elbow, knees softly bent.
  idle: {
    Lower_Body: [0, 0, 0],
    Upper_Body: [0.0, 0, 0],
    Head: [-0.14, 0, 0],

    Right_Arm: [-0.10, 0, 1],   // shoulder: +Z drops the right arm out of the T
    Right_Elbo: [0.50, 0, 0],     // elbow: forearm folded a little forward
    Left_Arm: [-0.10, 0, -1],
    Left_Elbo: [0.50, 0, 0],

    Right_Knee: [0, 0, 0.07],     // a little stance bend, no splay
    Right_Leg: [0, 0, -0.14],
    Left_Knee: [0, 0, -0.07],
    Left_Leg: [0, 0, 0.14],
  },

  // Sprinting: rooted at the hips — a deep forward lean and a low centre of
  // gravity, with the arms hanging from the shoulders and carried slightly
  // forward, elbows folded. The pump itself is the overlay below.
  run: {
    Lower_Body: [0.14, 0, 0],     // the lean starts here, at the hips
    Upper_Body: [0.20, 0, 0],
    Head: [-0.26, 0, 0],          // ...but he still looks where he is going

    Right_Arm: [0.18, 0, 0.60],   // carried just forward of vertical
    Right_Elbo: [0.85, 0, 0],     // elbows folded, the overlay tightens them
    Left_Arm: [0.18, 0, -0.60],
    Left_Elbo: [0.85, 0, 0],

    // Pigeon-toed, the way he runs in SM64. His bind pose has the feet splayed
    // ~45 degrees OUTWARD, so turning them in takes real rotation.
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

    Right_Arm: [-0.50, 0, 0.35],  // arms flung wide and back for balance
    Right_Elbo: [0.40, 0, 0],
    Left_Arm: [-0.50, 0, -0.35],
    Left_Elbo: [0.40, 0, 0],

    Right_Knee: [0, 0, -0.35],    // front foot planted, back leg trailing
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

    Right_Arm: [0.25, 0, -0.28],  // out to the sides and a shade above the T
    Right_Elbo: [0.35, 0, 0],
    Left_Arm: [0.25, 0, 0.28],
    Left_Elbo: [0.35, 0, 0],

    Right_Knee: [0, 0, -0.55],
    Right_Leg: [0, 0, -0.70],
    Left_Knee: [0, 0, 0.55],
    Left_Leg: [0, 0, 0.70],
  },

  // Sat down on his heels: thighs folded to the horizontal, shins near
  // vertical, knees pushed out by the hips. Measured, this drops him 0.30
  // units — his head goes from 1.28 to 0.93 of his 1.6-unit height, which the
  // foot pinning turns into a real, visible sink toward the floor.
  crouch: {
    Lower_Body: [0.30, 0, 0],
    Upper_Body: [0.24, 0, 0],
    Head: [-0.48, 0, 0],          // still looking ahead, not at his knees

    Right_Arm: [0.42, 0, 1.10],   // hands hanging forward, between his knees
    Right_Elbo: [0.95, 0, 0],
    Left_Arm: [0.42, 0, -1.10],
    Left_Elbo: [0.95, 0, 0],

    Right_Hip: [0.26, 0, 0],      // knees out — a wide, chubby squat
    Left_Hip: [0.26, 0, 0],
    Right_Knee: [0, 0, 1.45],
    Right_Leg: [0, 0, -1.40],
    Right_Foot: [0.30, 0, 0.20],  // toes up, so his soles stay flat
    Left_Knee: [0, 0, -1.45],
    Left_Leg: [0, 0, 1.40],
    Left_Foot: [0.30, 0, -0.20],
  },

  // Scurrying along low to the ground. Almost double the crouch's forward
  // lean, which swings his shoulders down and forward far enough that his
  // hanging arms reach to about a third of his height — hands low, head up,
  // backside high. The alternating reach is the crawl overlay.
  crawl: {
    Lower_Body: [0.55, 0, 0],
    Upper_Body: [0.50, 0, 0],
    Head: [-1.00, 0, 0],          // cranes right back up to look forward

    Right_Arm: [1.25, 0, 1.30],   // the big X is what carries the arms forward
    Right_Elbo: [0.45, 0, 0],     // out from under the leaning chest
    Left_Arm: [1.25, 0, -1.30],
    Left_Elbo: [0.45, 0, 0],

    Right_Hip: [0.22, 0, 0],
    Left_Hip: [0.22, 0, 0],
    Right_Knee: [0, 0, 1.35],
    Right_Leg: [0, 0, -1.30],
    Right_Foot: [0.28, 0, 0.20],
    Left_Knee: [0, 0, -1.35],
    Left_Leg: [0, 0, 1.30],
    Left_Foot: [0.28, 0, -0.20],
  },

  // The superman dive. The arms are posed hanging straight along his body and
  // the legs stretched straight out behind; it is the whole-body pitch
  // (ANIM.longJumpPitch) that swings all four into the horizontal, which is
  // why they stay glued in line with him instead of flapping.
  longJump: {
    Lower_Body: [-0.12, 0, 0],    // a slight arch through the dive
    Upper_Body: [-0.16, 0, 0],
    Head: [-0.95, 0, 0],          // head right up — he looks where he is going

    Right_Arm: [0.15, 0, 1.42],
    Right_Elbo: [0.05, 0, 0],     // arms straight, not folded
    Left_Arm: [0.15, 0, -1.42],
    Left_Elbo: [0.05, 0, 0],

    Right_Knee: [0, 0, -0.18],    // legs together and trailing
    Right_Leg: [0, 0, -0.10],
    Right_Foot: [-0.45, 0, 0.30], // toes pointed
    Left_Knee: [0, 0, 0.18],
    Left_Leg: [0, 0, 0.10],
    Left_Foot: [-0.45, 0, -0.30],
  },

  // Tucked for the backflip: knees to the chest, arms wrapped around them,
  // chin down. The rotation itself is the tilt group.
  backflip: {
    Lower_Body: [0.34, 0, 0],
    Upper_Body: [0.30, 0, 0],
    Head: [-0.25, 0, 0],

    Right_Arm: [0.75, 0, 0.95],   // hugging his shins
    Right_Elbo: [1.85, 0, 0],
    Left_Arm: [0.75, 0, -0.95],
    Left_Elbo: [1.85, 0, 0],

    Right_Knee: [0, 0, 1.60],
    Right_Leg: [0, 0, -2.35],     // heels tucked up under him
    Right_Foot: [-0.35, 0, 0.25],
    Left_Knee: [0, 0, -1.60],
    Left_Leg: [0, 0, 2.35],
    Left_Foot: [-0.35, 0, -0.25],
  },

  // Ground pound, part one: tucked up and spinning on the spot, arms out.
  poundSpin: {
    Lower_Body: [0.35, 0, 0],
    Upper_Body: [0.28, 0, 0],
    Head: [-0.20, 0, 0],

    Right_Arm: [0.20, 0, 0.30],   // arms out wide — this is what sells the spin
    Right_Elbo: [1.40, 0, 0],
    Left_Arm: [0.20, 0, -0.30],
    Left_Elbo: [1.40, 0, 0],

    Right_Knee: [0, 0, 1.70],
    Right_Leg: [0, 0, -2.30],
    Right_Foot: [-0.30, 0, 0.25],
    Left_Knee: [0, 0, -1.70],
    Left_Leg: [0, 0, 2.30],
    Left_Foot: [-0.30, 0, -0.25],
  },

  // Ground pound, part two: sitting down hard on nothing. Thighs horizontal,
  // shins straight down, arms flung up and out, chest open.
  poundDrop: {
    Lower_Body: [-0.20, 0, 0],
    Upper_Body: [-0.12, 0, 0],
    Head: [-0.30, 0, 0],

    Right_Arm: [-0.35, 0, -0.30], // thrown up and back
    Right_Elbo: [0.45, 0, 0],
    Left_Arm: [-0.35, 0, 0.30],
    Left_Elbo: [0.45, 0, 0],

    Right_Knee: [0, 0, 1.70],
    Right_Leg: [0, 0, -1.70],
    Right_Foot: [-0.40, 0, 0.25],
    Left_Knee: [0, 0, -1.70],
    Left_Leg: [0, 0, 1.70],
    Left_Foot: [-0.40, 0, -0.25],
  },

  // Rising off a normal jump: arms thrown up and forward, knees drawn up a
  // little, chest open.
  jump: {
    Lower_Body: [0.05, 0, 0],
    Upper_Body: [-0.06, 0, 0],
    Head: [-0.22, 0, 0],

    Right_Arm: [0.45, 0, 0.55],
    Right_Elbo: [0.75, 0, 0],
    Left_Arm: [0.45, 0, -0.55],
    Left_Elbo: [0.75, 0, 0],

    Right_Knee: [0, 0, 0.40],
    Right_Leg: [0, 0, -0.65],
    Right_Foot: [-0.30, 0, 0.25],
    Left_Knee: [0, 0, -0.40],
    Left_Leg: [0, 0, 0.65],
    Left_Foot: [-0.30, 0, -0.25],
  },

  // The second jump of a chain. Same shape, wound harder: arms nearly out to
  // the horizontal and the knees much higher, so the escalation reads before
  // he has even reached the top.
  jump2: {
    Lower_Body: [0.10, 0, 0],
    Upper_Body: [-0.10, 0, 0],
    Head: [-0.30, 0, 0],

    Right_Arm: [0.70, 0, 0.10],
    Right_Elbo: [0.55, 0, 0],
    Left_Arm: [0.70, 0, -0.10],
    Left_Elbo: [0.55, 0, 0],

    Right_Knee: [0, 0, 0.75],
    Right_Leg: [0, 0, -1.05],
    Right_Foot: [-0.35, 0, 0.25],
    Left_Knee: [0, 0, -0.75],
    Left_Leg: [0, 0, 1.05],
    Left_Foot: [-0.35, 0, -0.25],
  },

  // Coming down: arms out for balance, legs reaching for the floor, toes up
  // ready to take the landing.
  fall: {
    Lower_Body: [-0.06, 0, 0],
    Upper_Body: [0.06, 0, 0],
    Head: [-0.26, 0, 0],

    Right_Arm: [-0.10, 0, 0.45],
    Right_Elbo: [0.55, 0, 0],
    Left_Arm: [-0.10, 0, -0.45],
    Left_Elbo: [0.55, 0, 0],

    Right_Hip: [0.14, 0, 0],
    Left_Hip: [0.14, 0, 0],
    Right_Knee: [0, 0, -0.10],
    Right_Leg: [0, 0, 0.28],
    Right_Foot: [0.22, 0, 0.25],
    Left_Knee: [0, 0, 0.10],
    Left_Leg: [0, 0, -0.28],
    Left_Foot: [0.22, 0, -0.25],
  },

  // Third jump of a chain: tucked for the front somersault. Tighter than the
  // backflip's tuck, and it goes over forwards instead of back.
  tripleJump: {
    Lower_Body: [0.40, 0, 0],
    Upper_Body: [0.34, 0, 0],
    Head: [-0.20, 0, 0],

    Right_Arm: [0.85, 0, 0.85],
    Right_Elbo: [1.95, 0, 0],
    Left_Arm: [0.85, 0, -0.85],
    Left_Elbo: [1.95, 0, 0],

    Right_Knee: [0, 0, 1.70],
    Right_Leg: [0, 0, -2.40],
    Right_Foot: [-0.35, 0, 0.25],
    Left_Knee: [0, 0, -1.70],
    Left_Leg: [0, 0, 2.40],
    Left_Foot: [-0.35, 0, -0.25],
  },

  // --- attacks --------------------------------------------------------------
  // These are layered OVER the locomotion at the envelope's weight rather than
  // replacing it, so a kick thrown mid-jog keeps his run underneath.
  //
  // The twist at the waist is what sells a punch: +Y on Upper_Body brings his
  // RIGHT shoulder forward, so the two are mirrored. Measured, the leading fist
  // ends up 0.69 units ahead of his hip at 1.08 of his 1.6 height — full
  // extension, just under shoulder height.
  punchRight: {
    Lower_Body: [0.15, 0.20, 0],
    Upper_Body: [0.05, 0.45, 0],
    Head: [-0.10, -0.30, 0],      // head stays on the target, not on the twist

    Right_Arm: [1.50, 0, 0.80],   // X near PI/2 drives the arm straight out
    Right_Elbo: [0.12, 0, 0],
    Left_Arm: [-0.50, 0, -1.10],  // ...the other fist drawn back to his hip
    Left_Elbo: [1.60, 0, 0],

    Right_Hip: [0.10, 0, 0],
    Left_Hip: [0.10, 0, 0],
    Right_Knee: [0, 0, -0.25],    // right foot back — a boxer's stance
    Right_Leg: [0, 0, -0.30],
    Right_Foot: [0, 0, 0.25],
    Left_Knee: [0, 0, -0.25],
    Left_Leg: [0, 0, 0.30],
    Left_Foot: [0, 0, -0.25],
  },

  punchLeft: {
    Lower_Body: [0.15, -0.20, 0],
    Upper_Body: [0.05, -0.45, 0],
    Head: [-0.10, 0.30, 0],

    Left_Arm: [1.50, 0, -0.80],
    Left_Elbo: [0.12, 0, 0],
    Right_Arm: [-0.50, 0, 1.10],
    Right_Elbo: [1.60, 0, 0],

    Right_Hip: [0.10, 0, 0],
    Left_Hip: [0.10, 0, 0],
    Right_Knee: [0, 0, 0.25],
    Right_Leg: [0, 0, 0.30],
    Right_Foot: [0, 0, 0.25],
    Left_Knee: [0, 0, 0.25],
    Left_Leg: [0, 0, -0.30],
    Left_Foot: [0, 0, -0.25],
  },

  // Right leg driven out straight and level, weight thrown back over the
  // standing leg, arms out to counterbalance.
  kick: {
    Lower_Body: [-0.25, 0.10, 0],
    Upper_Body: [-0.15, 0.15, 0],
    Head: [0.12, -0.15, 0],

    Right_Arm: [-0.40, 0, 0.50],
    Right_Elbo: [0.70, 0, 0],
    Left_Arm: [0.30, 0, -0.60],
    Left_Elbo: [0.70, 0, 0],

    Right_Knee: [0, 0, 1.45],     // thigh to the horizontal...
    Right_Leg: [0, 0, -0.12],     // ...and the shin straight out along it
    Right_Foot: [-0.50, 0, 0.20], // toes pointed
    Left_Knee: [0, 0, 0.10],
    Left_Leg: [0, 0, -0.30],
    Left_Foot: [0.10, 0, -0.20],
  },

  // --- the star dance -------------------------------------------------------
  // A quick pirouette: arms out to the sides, up on his toes, legs together.
  // The turn itself is the tilt group's yaw.
  danceSpin: {
    Lower_Body: [0, 0, 0],
    Upper_Body: [-0.06, 0, 0],
    Head: [-0.18, 0, 0],

    Right_Arm: [0.10, 0, 0.22],    // held out near the horizontal
    Right_Elbo: [0.60, 0, 0],
    Left_Arm: [0.10, 0, -0.22],
    Left_Elbo: [0.60, 0, 0],

    Right_Knee: [0, 0, 0.12],
    Right_Leg: [0, 0, -0.28],
    Right_Foot: [-0.45, 0, 0.25],  // up on his toes to spin
    Left_Knee: [0, 0, -0.12],
    Left_Leg: [0, 0, 0.28],
    Left_Foot: [-0.45, 0, -0.25],
  },

  // ...and he lands it on one knee with a fist in the air, held until the
  // fanfare runs out.
  //
  // The leg angles were SOLVED rather than eyeballed. Mario's thigh is 0.28 and
  // his shin 0.47, so the textbook kneel — front shin vertical, back thigh
  // straight down — puts his hip 0.47 up while the back thigh can only reach
  // 0.28 down, and the kneeling knee ends up hanging a third of a unit off the
  // floor. Folding the front leg much harder is what gets both the knee (0.08)
  // and the ankle behind it (0.10) down onto the ground with the shin flat.
  danceKneel: {
    Lower_Body: [0.05, 0, 0],
    Upper_Body: [-0.08, 0, 0],     // chest open
    Head: [-0.25, 0, 0],           // looking up, into the camera that comes round

    Right_Arm: [0.05, 0, -1.38],   // -Z past the T-pose: the fist punched up
    Right_Elbo: [0.25, 0, 0],
    Left_Arm: [0.75, 0, -1.05],    // the other hand down across the raised knee
    Left_Elbo: [0.90, 0, 0],

    Right_Knee: [0, 0, -0.65],     // kneeling leg: knee down, shin lying back
    Right_Leg: [0, 0, -0.95],
    Right_Foot: [-0.70, 0, 0.25],
    Left_Knee: [0, 0, -2.15],      // front leg folded up under him
    Left_Leg: [0, 0, 1.95],
    Left_Foot: [0.15, 0, -0.20],
  },

  // Crouched but still carrying run speed: heels dug in, knees out, weight
  // back, arms out. He rides this out until he has slowed to a crawl.
  crouchSlide: {
    Lower_Body: [-0.10, 0, 0],
    Upper_Body: [0.18, 0, 0],
    Head: [-0.32, 0, 0],

    Right_Arm: [0.10, 0, 0.45],
    Right_Elbo: [0.55, 0, 0],
    Left_Arm: [0.10, 0, -0.45],
    Left_Elbo: [0.55, 0, 0],

    Right_Hip: [0.30, 0, 0],
    Left_Hip: [0.30, 0, 0],
    Right_Knee: [0, 0, 1.20],
    Right_Leg: [0, 0, -1.50],
    Right_Foot: [0.40, 0, 0.25],  // heels down, toes up — braking, not walking
    Left_Knee: [0, 0, -1.20],
    Left_Leg: [0, 0, 1.50],
    Left_Foot: [0.40, 0, -0.25],
  },

  // Ground pound, part three: the splat. Widest, lowest pose in the set —
  // knees thrown right out, hands down, head ducked.
  poundLand: {
    Lower_Body: [0.20, 0, 0],
    Upper_Body: [0.18, 0, 0],
    Head: [-0.40, 0, 0],

    Right_Arm: [0.15, 0, 0.55],
    Right_Elbo: [0.30, 0, 0],
    Left_Arm: [0.15, 0, -0.55],
    Left_Elbo: [0.30, 0, 0],

    Right_Hip: [0.55, 0, 0],
    Left_Hip: [0.55, 0, 0],
    Right_Knee: [0, 0, 1.50],
    Right_Leg: [0, 0, -1.45],
    Right_Foot: [0.30, 0, 0.30],
    Left_Knee: [0, 0, -1.50],
    Left_Leg: [0, 0, 1.45],
    Left_Foot: [0.30, 0, -0.30],
  },
};

// Euler order per bone — see the arm note in the header. Anything not listed
// uses XYZ.
const ORDER = {
  Right_Arm: 'ZYX', Left_Arm: 'ZYX',
  Right_Elbo: 'ZYX', Left_Elbo: 'ZYX',
};

// States that own the whole body: no locomotion cycle, no idle fidget, no
// turn lean — whatever the state's own pose and tilt say, and nothing else.
const ACTIONS = { backflip: 1, longjump: 1, triplejump: 1, dive: 1, pound: 1, dance: 1 };

// Which pose each attack reaches for. Keyed by player.attack, not by state, so
// the envelope can keep playing the pose out after the state has moved on.
const ATTACK_POSES = { punch1: 'punchRight', punch2: 'punchLeft', kick: 'kick' };

// States whose rotation takes him off the vertical far enough that pinning his
// feet to the floor stops making any sense.
const UNPLANTED = { slide: 1, dive: 1, longjump: 1, backflip: 1, triplejump: 1 };

const EMPTY = [0, 0, 0];
const TWO_PI = Math.PI * 2;
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _probe = new THREE.Vector3();
const _pivot = new THREE.Vector3();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smoothstep = (t) => t * t * (3 - 2 * t);

export class Animator {
  constructor(mario) {
    this.mario = mario;
    this.time = 0;
    this.runPhase = 0;

    this.current = {};
    for (const name of Object.keys(mario.bones)) this.current[name] = { x: 0, y: 0, z: 0 };
    this.add = { x: 0, y: 0, z: 0 };   // scratch for overlay accumulation
    this.stack = [];                   // flat [pose, weight, pose, weight, ...]
    this.mode = { ratio: 0, crawl: 0, loco: 1, action: false };
    this.loco = 1;        // weight on the run cycle / idle fidget
    this.crawlAmt = 0;    // weight on the crawl cycle
    this.crouchSlideAmt = 0;  // ...and on the crouched skid that overrides it
    this.attackAmt = 0;   // envelope on the current punch or kick

    this.tiltPitch = 0;
    this.tiltLift = 0;
    this.tiltRoll = 0;
    this.tiltPivot = 0;
    this.plantBlend = 1;   // how far the pinning has eased back in since landing
    this.plantOffset = 0;  // the body shift actually applied this frame
    this.flip = 0;        // backflip rotation, radians (can exceed a full turn)
    this.twirl = 0;       // ground-pound spin, radians
    this.spinning = false;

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

    const st = player.state;
    const mode = this.mode;
    const crouched = st === 'crouch' || st === 'crawl';
    const attacking = !!player.attack;
    mode.ratio = clamp(player.speed / PHYSICS.runSpeed, 0, 1);
    mode.action = !!ACTIONS[st];
    this.attackAmt = attacking ? this.attackEnvelope(player) : 0;

    // How much of each locomotion cycle is running. These are WEIGHTS that
    // ease, not switches, and that matters: the cycles are added after the pose
    // smoothing, so cutting one off in a single frame snaps his legs — and the
    // foot pinning then turns that into the whole body jumping (measured 0.21
    // units, an eighth of his height, on the frame he started to crouch).
    const wantLoco = player.grounded && !mode.action && !attacking
      && st !== 'slide' && !crouched ? 1 : 0;
    // Crouched but still carrying real speed, he skids instead of crawling.
    // The skid takes its share out of the crawl's TARGET rather than off the
    // eased result: two weights ramping from zero together would both pass
    // through 0.5 and briefly hand the crawl a quarter weight on the way in.
    const wantSkid = crouched
      ? clamp((player.speed - PHYSICS.crouchSpeed) / ANIM.crouchSlideRange, 0, 1) : 0;
    const wantCrawl = crouched
      ? clamp(player.speed / PHYSICS.crouchSpeed, 0, 1) * (1 - wantSkid) : 0;
    const wk = 1 - Math.exp(-ANIM.smooth * dt);
    this.loco += (wantLoco - this.loco) * wk;
    this.crawlAmt += (wantCrawl - this.crawlAmt) * wk;
    this.crouchSlideAmt += (wantSkid - this.crouchSlideAmt) * wk;
    mode.loco = this.loco;
    mode.crawl = this.crawlAmt;

    // The held half of the celebration, for the breath overlay below.
    mode.danceHold = st === 'dance' && player.dancePhase === 'pose';

    this.trackSignals(dt, player, st);
    this.selectPoses(player, st);

    // --- 1. static base pose, smoothed --------------------------------------
    const k = 1 - Math.exp(-(attacking ? ANIM.attackSmooth
      : mode.action ? ANIM.actionSmooth : ANIM.smooth) * dt);
    const stack = this.stack;
    for (const name in this.current) {
      const cur = this.current[name];
      let tx = 0, ty = 0, tz = 0;
      for (let i = 0; i < stack.length; i += 2) {
        const p = stack[i][name] || EMPTY;
        const w = stack[i + 1];
        tx += p[0] * w; ty += p[1] * w; tz += p[2] * w;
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
      const a = this.overlay(name, st);
      _euler.set(c.x + a.x, c.y + a.y, c.z + a.z, ORDER[name] || 'XYZ');
      _quat.setFromEuler(_euler);
      bone.quaternion.copy(rest).multiply(_quat);
    }

    // --- 3 & 4. whole-body transform, then pin the feet ----------------------
    this.applyBody(dt, player, st);
  }

  // Which pose (or blend of poses) the current state is asking for, written
  // into the flat stack as [pose, weight, ...]. Weights are expected to sum to
  // 1; nothing enforces it, so a stack that does not will scale the whole pose.
  selectPoses(player, st) {
    const s = this.stack;
    s.length = 0;
    switch (st) {
      // A tackle is a belly slide he happens to still be airborne for, so it
      // uses the same pose and the same body tilt — landing into 'slide' then
      // costs nothing at all.
      case 'slide':
      case 'dive': s.push(POSES.bellySlide, 1); break;
      case 'longjump': s.push(POSES.longJump, 1); break;
      case 'backflip': s.push(POSES.backflip, 1); break;
      case 'triplejump': s.push(POSES.tripleJump, 1); break;
      case 'jump': s.push(player.jumpChain >= 2 ? POSES.jump2 : POSES.jump, 1); break;
      case 'fall': s.push(POSES.fall, 1); break;
      // Spin, then hold the kneel. The switch is a straight cut between poses;
      // the pose smoothing turns it into him dropping onto the knee.
      case 'dance':
        s.push(player.dancePhase === 'spin' ? POSES.danceSpin : POSES.danceKneel, 1);
        break;
      case 'pound':
        s.push(player.poundPhase === 'spin' ? POSES.poundSpin
          : player.poundPhase === 'land' ? POSES.poundLand
            : POSES.poundDrop, 1);
        break;
      case 'crouch':
      case 'crawl': {
        // Sat still -> shuffling along -> skidding, by speed. Above crawling
        // pace he is not crawling at all, he is riding out the speed he arrived
        // with: the crawl cycle driven at a sprint alternates his legs about
        // ten times a second, which is the "weird when crawling really fast".
        const sk = this.crouchSlideAmt;
        const c = this.mode.crawl;
        s.push(POSES.crouchSlide, sk, POSES.crawl, c, POSES.crouch, 1 - sk - c);
        break;
      }
      default: {
        // idle -> run by speed, then bent further toward the skid pose...
        const w = this.skid;
        const r = this.mode.ratio;
        // ...with an attack layered OVER the lot at its envelope's weight, so a
        // kick thrown at a jog still has his run underneath it and the envelope
        // alone can take the pose back out again.
        const atk = POSES[ATTACK_POSES[player.attack]];
        const a = atk ? this.attackAmt : 0;
        const b = 1 - a;
        s.push(POSES.idle, (1 - r) * (1 - w) * b, POSES.run, r * (1 - w) * b, POSES.skid, w * b);
        if (a > 0) s.push(atk, a);
      }
    }
  }

  // Attack envelope: out fast, a beat held at full extension, then a slower
  // recovery. Un-smoothed on purpose — a punch is over in 260ms and an
  // exponential ease would round the whole thing off into a wave.
  attackEnvelope(player) {
    const dur = player.attack === 'kick' ? PHYSICS.kickTime : PHYSICS.punchTime;
    const t = clamp(player.attackTime / dur, 0, 1);
    if (t < ANIM.attackStrike) return smoothstep(t / ANIM.attackStrike);
    if (t < ANIM.attackHold) return 1;
    return 1 - smoothstep((t - ANIM.attackHold) / (1 - ANIM.attackHold));
  }

  // Derive the signals the overlays need: stride phase, turn rate, skid and
  // the post-stop wobble.
  trackSignals(dt, player, st) {
    // Stride advances with DISTANCE, not time, so his feet never skate within a
    // gait. The constant is DERIVED from a cadence — strides per second at top
    // speed — rather than written down directly, which is what keeps the run
    // cycle's speed independent of PHYSICS.runSpeed: raise how fast he moves and
    // he covers more ground per stride instead of pedalling faster.
    //
    // Crouched, the speed driving it is capped at crawling pace. Arriving in a
    // crouch at a sprint he is skidding rather than crawling, and an uncapped
    // phase would spin the (faded out) cycle at ten strides a second — which
    // comes straight back the moment he slows into the crawl proper.
    const crouched = st === 'crawl' || st === 'crouch';
    const top = crouched ? PHYSICS.crouchSpeed : PHYSICS.runSpeed;
    const cadence = crouched ? ANIM.crawlCadence : ANIM.runCadence;
    const pace = crouched ? Math.min(player.speed, PHYSICS.crouchSpeed) : player.speed;
    this.runPhase += pace * (TWO_PI * cadence / top) * dt;

    const dFacing = wrapPi(player.facing - this.prevFacing) / dt;
    this.prevFacing = player.facing;
    this.turnRate += (dFacing - this.turnRate) * (1 - Math.exp(-ANIM.turnSmooth * dt));

    // Skidding: hauling the heading around while carrying real speed. Crouched
    // and mid-action he is not running, so there is no skid to build.
    const free = !this.mode.action && st !== 'slide' && st !== 'crouch' && st !== 'crawl';
    const skidWant = free
      ? clamp((Math.abs(this.turnRate) / ANIM.skidTurnRef - 0.35), 0, 1) * this.mode.ratio
      : 0;
    this.skid = Math.max(skidWant, this.skid - dt / ANIM.skidDecay);
    this.skid = clamp(this.skid, 0, 1);
  }

  // Additive, un-smoothed per-bone motion.
  overlay(name, st) {
    const a = this.add;
    a.x = 0; a.y = 0; a.z = 0;

    const mode = this.mode;
    const p = this.runPhase;
    const sinP = Math.sin(p), cosP = Math.cos(p);

    // ---- the acrobatics --------------------------------------------------
    // These states are whole-body moves; their shape is the pose and the tilt.
    // Only the long jump gets anything cyclic, and only so he is not a statue.
    //
    // Note this does NOT skip the locomotion cycles below. Their weights are
    // already easing to zero on their own, and returning early here to cut them
    // dead instead put a 0.27-unit kick into the frame a long jump launched on.
    if (st === 'longjump') {
      const kick = Math.sin(this.time * ANIM.longJumpKickRate) * ANIM.longJumpKick;
      if (name === 'Right_Knee' || name === 'Left_Knee') a.z += kick;  // same sign = antiphase
    }

    // ---- run cycle -------------------------------------------------------
    // Legs: same sign both sides — the mirrored bind pose turns that into an
    // antiphase stride. Arms pump opposite their own-side leg, FROM THE
    // SHOULDER, with the elbow folding tighter as that arm drives forward.
    if (mode.ratio * mode.loco > 0.01) {
      const ratio = mode.ratio * mode.loco;
      const legAmp = ANIM.legSwing * ratio;
      const armAmp = ANIM.armSwing * ratio;
      // The knee flexes only while its own leg is swinging through, tucking
      // the foot up to clear the ground; it is near straight at footstrike and
      // through stance. Flexion is -Z on the right shin and +Z on the left, so
      // each leg gets its own half-wave with its own sign.
      const shin = Math.sin(p - ANIM.shinLag);
      const flexR = ANIM.shinSwing * ratio * Math.max(0, shin);
      const flexL = ANIM.shinSwing * ratio * Math.max(0, -shin);
      // Each arm is forward when its own thigh is back, so the elbow folds on
      // the half-cycle opposite that leg.
      const bendR = ANIM.armBend * ratio * (0.5 - 0.5 * sinP);
      const bendL = ANIM.armBend * ratio * (0.5 + 0.5 * sinP);
      switch (name) {
        case 'Right_Knee': a.z += legAmp * sinP; break;
        case 'Left_Knee':  a.z += legAmp * sinP; break;
        case 'Right_Leg':  a.z -= flexR; break;
        case 'Left_Leg':   a.z += flexL; break;

        case 'Right_Arm':  a.x -= armAmp * sinP; break;
        case 'Left_Arm':   a.x += armAmp * sinP; break;
        case 'Right_Elbo': a.x += bendR; break;
        case 'Left_Elbo':  a.x += bendL; break;
        // the torso counter-rotates against the arms, twisting at the waist
        case 'Upper_Body': a.y += ANIM.torsoTwist * ratio * sinP;
                           a.x += ANIM.runBounce * ratio * Math.abs(cosP); break;
        case 'Head': a.y += -ANIM.torsoTwist * 0.5 * ratio * sinP; break;
      }
    }

    // ---- crawl cycle -----------------------------------------------------
    // The same skeleton of motion as the run, but short scurrying steps and a
    // long alternating reach. The elbow works the other way round from the
    // run: it straightens to reach ahead and folds as that arm pulls back
    // under him, which is what makes it read as hauling himself along.
    if (mode.crawl > 0.01) {
      const amt = mode.crawl;
      const legAmp = ANIM.crawlLegSwing * amt;
      const armAmp = ANIM.crawlArmSwing * amt;
      const shin = Math.sin(p - ANIM.crawlShinLag);
      const flexR = ANIM.crawlShinSwing * amt * Math.max(0, shin);
      const flexL = ANIM.crawlShinSwing * amt * Math.max(0, -shin);
      const bendR = ANIM.crawlArmBend * amt * (0.5 + 0.5 * sinP);
      const bendL = ANIM.crawlArmBend * amt * (0.5 - 0.5 * sinP);
      switch (name) {
        case 'Right_Knee': a.z += legAmp * sinP; break;
        case 'Left_Knee':  a.z += legAmp * sinP; break;
        case 'Right_Leg':  a.z -= flexR; break;
        case 'Left_Leg':   a.z += flexL; break;

        case 'Right_Arm':  a.x -= armAmp * sinP; break;
        case 'Left_Arm':   a.x += armAmp * sinP; break;
        case 'Right_Elbo': a.x += bendR; break;
        case 'Left_Elbo':  a.x += bendL; break;
        case 'Upper_Body': a.y += ANIM.crawlTwist * amt * sinP; break;
        case 'Head': a.y += -ANIM.crawlTwist * 0.6 * amt * sinP; break;
      }
    }

    // ---- idle bob --------------------------------------------------------
    // A real squat, not a sideways splay: the thighs swing forward while the
    // shins flex back under him, which lifts his feet — and the foot pinning
    // below then drops his BODY by that much, which is the dip you see.
    // Symmetric pose, so the two sides take opposite signs.
    const idleAmt = (1 - mode.ratio) * mode.loco;
    if (idleAmt > 0.01) {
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
        case 'Right_Arm': a.z += bob * ANIM.idleArmSway * idleAmt; break;
        case 'Left_Arm':  a.z += -bob * ANIM.idleArmSway * idleAmt; break;
      }
    }

    // ---- the held kneel --------------------------------------------------
    // He holds the celebration pose for the rest of the fanfare, which is
    // several seconds. A rig that is completely static that long reads as a
    // freeze rather than a pose, so he keeps breathing — and nothing else, so
    // the fist stays exactly where he put it.
    if (mode.danceHold) {
      const b = Math.sin(this.time * ANIM.danceBreathRate) * ANIM.danceBreathAmp;
      if (name === 'Upper_Body') a.x += b;
      else if (name === 'Head') a.x -= b * 0.5;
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

  // Everything that moves him as one piece: the belly-slide flop, the long
  // jump's dive, the backflip's rotation, the ground pound's spin, the lean
  // into a turn and the crawl's waddle.
  //
  // Rotations happen about a PIVOT height rather than about his feet, because
  // a flip hinged at the ankles reads as a gate swinging open rather than as a
  // somersault. Offsetting the group by (c - R*c) rotates him about (0,pivot,0)
  // instead; with pivot 0 it collapses back to a plain lift.
  applyBody(dt, player, st) {
    const m = this.mario;
    const tk = 1 - Math.exp(-ANIM.tiltSmooth * dt);

    let pitch = 0, lift = 0, pivot = 0;
    switch (st) {
      case 'slide':
      case 'dive':   // identical, so a tackle flows into the slide seamlessly
        pitch = ANIM.slidePitch; lift = ANIM.slideLift; pivot = ANIM.slidePivot; break;
      case 'longjump':
        pitch = ANIM.longJumpPitch; lift = ANIM.longJumpLift; pivot = ANIM.longJumpPivot; break;
      case 'backflip':
        lift = ANIM.backflipLift; pivot = ANIM.backflipPivot; break;
      case 'triplejump':
        lift = ANIM.tripleFlipLift; pivot = ANIM.tripleFlipPivot; break;
      case 'pound':
        pivot = ANIM.poundPivot; break;
    }
    this.tiltPitch += (pitch - this.tiltPitch) * tk;
    this.tiltLift += (lift - this.tiltLift) * tk;
    // The pivot is eased along with the angle it works on, not snapped with the
    // state. The offset below is pivot * (1 - cos pitch); drop the pivot to zero
    // while the pitch is still easing out and that term collapses on its own —
    // measured, landing a long jump moved him 0.42 units in one frame.
    this.tiltPivot += (pivot - this.tiltPivot) * tk;

    // The flip and the spin are driven straight off the action clock instead of
    // being smoothed toward a target. A full turn cannot be chased by an
    // exponential ease without lagging badly, and easing back OUT of one would
    // unwind it the wrong way round.
    if (st === 'backflip') {
      // Eased at both ends: he tucks, whips over, and opens out to land.
      const t = clamp(player.actionTime / ANIM.backflipTurnTime, 0, 1);
      this.flip = -TWO_PI * smoothstep(t);
      this.twirl = 0;
      this.spinning = true;
    } else if (st === 'triplejump') {
      // The same turn the other way round — +X is a forward pitch.
      const t = clamp(player.actionTime / ANIM.tripleFlipTime, 0, 1);
      this.flip = TWO_PI * smoothstep(t);
      this.twirl = 0;
      this.spinning = true;
    } else if (st === 'dance') {
      // A hard spin to open the celebration, then held. danceSpins is a whole
      // number, so it finishes facing exactly where it started and there is
      // nothing left over to unwind when he stands up again.
      const t = clamp(player.danceElapsed / PHYSICS.danceSpinTime, 0, 1);
      this.twirl = TWO_PI * ANIM.danceSpins * smoothstep(t);
      this.flip = 0;
      this.spinning = true;
    } else if (st === 'pound') {
      const t = player.poundPhase === 'spin'
        ? clamp(player.actionTime / PHYSICS.poundSpinTime, 0, 1) : 1;
      this.twirl = TWO_PI * ANIM.poundSpinTurns * smoothstep(t);
      this.flip = 0;
      this.spinning = true;
    } else {
      // Out of the move. If he landed before the rotation finished there is a
      // leftover angle to lose: wrap it to the nearest equivalent first, so a
      // near-complete flip settles the last few degrees forward instead of
      // spinning all the way back round.
      if (this.spinning) {
        this.flip = wrapPi(this.flip);
        this.twirl = wrapPi(this.twirl);
        this.spinning = false;
      }
      const sk = 1 - Math.exp(-ANIM.spinSettle * dt);
      this.flip -= this.flip * sk;
      this.twirl -= this.twirl * sk;
    }

    // Bank into a hard turn — he throws his weight sideways. Only while he is
    // actually running; mid-flip it would just read as a wobble.
    const free = st !== 'slide' && !this.mode.action;
    const rollWant = free
      ? clamp(-this.turnRate * ANIM.turnLean, -ANIM.turnLeanMax, ANIM.turnLeanMax) * this.mode.ratio
      : 0;
    this.tiltRoll += (rollWant - this.tiltRoll) * tk;
    // ...plus the crawl's side-to-side waddle, un-smoothed like the other cycles
    const roll = this.tiltRoll + Math.sin(this.runPhase) * ANIM.crawlWaddle * this.mode.crawl;

    const p = this.tiltPivot;
    _euler.set(this.tiltPitch + this.flip, this.twirl, roll, 'XYZ');
    m.tilt.rotation.copy(_euler);
    _pivot.set(0, p, 0).applyEuler(_euler);
    m.tilt.position.set(-_pivot.x, p - _pivot.y + this.tiltLift, -_pivot.z);

    // --- foot pinning -------------------------------------------------------
    // Fade it in and out rather than switching it, and treat the two directions
    // differently, because they are not the same problem.
    if (UNPLANTED[st]) {
      // Airborne and rotating. Let whatever offset he had decay away on its
      // own WITHOUT re-measuring: the dive's own pitch swings his feet up, so a
      // freshly measured correction collapses in two frames — which is a lurch
      // (measured 0.27 units on the launch frame), not a fade.
      this.plantBlend = 0;
      this.plantOffset -= this.plantOffset * tk;
    } else {
      // Back on his feet. Ease onto the live correction; once settled the blend
      // is 1 and the offset IS the live correction, so his feet stay exact and
      // never skate. Easing matters on the way in too — landing a backflip with
      // his legs still tucked asks the body ~0.44 units down all at once.
      this.plantBlend += (1 - this.plantBlend) * tk;
      const live = this.measureFootPlant();
      this.plantOffset += (live - this.plantOffset) * this.plantBlend;
    }
    m.model.position.y = m.modelBaseY + this.plantOffset;
  }

  // How far the body must move for whichever foot is lowest to sit on the
  // floor. Without this, bending his legs just lifts his feet into the air.
  measureFootPlant() {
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
    if (!Number.isFinite(lowest)) return this.plantOffset;

    const rel = lowest - m.object.position.y;
    return clamp(m.footRestY - rel, -ANIM.footPlantLimit, ANIM.footPlantLimit);
  }
}
