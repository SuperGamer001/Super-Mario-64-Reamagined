// =============================================================================
//  CONFIG — every tunable number in the game lives here.
//
//  SURFACE = how a triangle's normal decides floor / wall / ceiling.
//  PHYSICS = feel of movement, slopes, jumping, sliding.
//  CAMERA  = third-person rig feel.
//  ANIM    = procedural animation timing (the poses live in animation.js).
//  MARIO   = model normalization.
// =============================================================================

// -----------------------------------------------------------------------------
//  Surface classification — a triangle is categorized purely by its normal's
//  Y component, so the same rules apply to any loaded course geometry.
// -----------------------------------------------------------------------------
export const SURFACE = {
  floorMinY: 0.01,   // normal.y >  0.01  -> floor (walkable or slope)
  ceilMaxY: -0.01,   // normal.y < -0.01  -> ceiling
                     // everything between is a wall (normal points sideways)
};

export const PHYSICS = {
  gravity: -38,

  // ---- horizontal movement -------------------------------------------------
  // These are accelerations (units/sec^2), applied as forces and capped at
  // runSpeed — NOT velocity-chase rates. That distinction is what lets slopes
  // actually fight his movement; see the note in player.js.
  runSpeed: 12.0,        // top speed input alone can reach
  groundAccel: 20,      // drive force while grounded
  groundFriction: 55,   // decel when no input — high, so he stops promptly
  stickSpeed: 1.2,      // below this, with no input, footing holds him still
  overspeedFriction: 26, // bleeds speed above runSpeed back down (downhill runs)
  airAccel: 10,         // weaker steering in the air, on purpose
  airMaxSteer: 9.5,     // air steering can't build speed past this

  // ---- turning (SM64-style) -------------------------------------------------
  // Mario's *heading* is what the stick controls; his momentum is then dragged
  // around to follow it. That is what makes him able to whip through a full
  // circle instead of drifting through wide arcs like a vehicle.
  turnRate: 8,         // rad/sec the body swings while running
  snapTurnRate: 50,     // rad/sec when starting from (near) a standstill
  snapSpeed: 2.5,       // below this speed, use snapTurnRate
  airTurnRate: 7,       // rad/sec while airborne — looser, but still responsive
  grip: 22,             // how fast sideways drift is killed (1/sec). This is
                        // what stops him sliding wide out of a hard turn.

  // ---- slopes --------------------------------------------------------------
  // Gravity is projected onto the floor plane and applied as an acceleration.
  // This is physically correct, so running uphill naturally bleeds speed
  // *faster the steeper the slope* with no special-casing.
  slopeGravityScale: 0.7,

  // Standing threshold ("inclination limit"). A floor whose normal.y drops
  // below this is too steep to stand on at all -> Mario always slides.
  //   0.71 ~= 45 degrees.
  standNormalY: 0.71,

  // Slopes steeper than this are slippery: staying upright on one requires
  // actively climbing it. Gentler ground can be walked or stood on freely.
  //   0.85 ~= 32 degrees.
  //
  // These three numbers interact. The steepest slope his run force can beat is
  //     sin(a) = groundAccel / (|gravity| * slopeGravityScale)
  // and the "climb, stall, lose footing, belly-slide back" mechanic only has
  // room to happen on slopes BETWEEN that limit and standNormalY. At the
  // current tuning that limit is 20/(38*0.7) = 0.752 -> normal.y ~= 0.66,
  // which is already below standNormalY (0.71) — so anything he cannot climb
  // is auto-sliding before momentum loss can ever come into play, and the
  // stall mechanic effectively never fires. To get it back, either lower
  // standNormalY below ~0.66 or raise slopeGravityScale toward 1.
  slipNormalY: 0.85,

  // Minimum *uphill* speed needed to keep his footing on a slippery slope.
  // Drop below it — stall out, get dragged backwards, or try to stand still —
  // and he loses his footing and belly-slides back down.
  slipSpeed: 2.2,

  // ---- belly slide ---------------------------------------------------------
  slideFriction: 3.0,     // speed bled per second while sliding
  slideSteer: 15,        // steering authority while sliding (vs groundAccel)
  slideMaxSpeed: 22.0,    // terminal speed of a slide
  slideExitSpeed: 2.0,    // below this on standable ground, he gets back up
  slideMinTime: 0.35,     // minimum time in the slide before he may stand up

  // ---- jumping -------------------------------------------------------------
  jumpVel: 13.0,            // launch velocity
  jumpHoldGravityScale: 0.45, // gravity multiplier while Space is held & rising
  jumpHoldMax: 0.28,        // seconds of hold that still count toward height
  coyoteTime: 0.10,         // grace period to still jump after leaving ground
  jumpBuffer: 0.12,         // press Space just before landing and it still fires
  jumpNoSnap: 0.15,         // ground-snap is muted this long after a jump
  jumpNormalBoost: 7.0,     // extra shove along a steep slope's normal, so a
                            // jump off one actually breaks contact with it

  // ---- collider ------------------------------------------------------------
  // NOTE: radius is a constant, NOT derived from Mario's bounding box — his
  // bind pose has both arms stretched out, so the box is far wider than his body.
  radius: 0.30,
  height: 1.50,          // full capsule height (must be > 2 * radius)
  groundSnap: 0.35,      // stick to the ground over crests instead of launching
  maxSlideIters: 5,      // depenetration passes per collision step
  skin: 0.001,           // tiny bias so we never rest exactly on a surface

  // ---- anti-tunnelling ------------------------------------------------------
  // Depenetration can only push a capsule out of geometry it actually OVERLAPS.
  // A long fall moves far more than a radius per frame (a 40-unit drop is ~1.8
  // units/frame vs a 0.3 radius), so without these he steps straight over the
  // floor and out the bottom of the world.
  maxFallSpeed: 55,      // terminal velocity, bounds the worst-case step
  substepFactor: 0.5,    // move at most radius * this between collision passes
  maxSubsteps: 20,       // hard ceiling on substeps per frame
};

// Camera feel
export const CAMERA = {
  sensitivity: 0.0022,   // radians per pixel of pointer-locked mouse movement
  zoomSpeed: 0.0018,     // distance change per wheel-delta unit
  pitchMin: -0.35,       // radians (looking up at Mario)
  pitchMax: 1.25,        // radians (looking down on Mario)
  follow: 14,            // how fast the camera eases toward its resting spot
  wallMargin: 0.35,      // how far to stop in front of a blocking polygon
  minDistanceFactor: 0.2, // * Mario height — closest the camera may ever get
  distanceFactor: 4.5,   // * Mario height — default resting distance
  maxDistanceFactor: 14, // * Mario height — furthest zoom-out
  heightFactor: 0.8,     // * Mario height — look-at point above his feet
};

export const ANIM = {
  smooth: 12,            // how fast bones ease toward their target POSE
  tiltSmooth: 14,        // how fast the whole body eases into/out of the slide

  // ---- idle ----------------------------------------------------------------
  // Head-look loop: straight -> left -> straight -> right -> repeat.
  idleLookPeriod: 5.0,   // seconds for one full look cycle
  idleLookAngle: 0.6,    // radians the head turns to each side
  idleBreathRate: 1.6,   // breathing bob speed (rad/sec)
  idleBreathAmp: 0.035,  // breathing bob amount (radians)
  idleBobRate: 2.3,      // knee-bend bob speed (rad/sec)
  idleBobAmp: 0.30,      // knee-bend amount — the body dips, feet stay put
  idleArmSway: 0.10,     // arms drift with the bob

  // ---- run cycle -----------------------------------------------------------
  // Phase advances with DISTANCE travelled, so the feet never skate no matter
  // how his speed changes. Amplitudes scale with speed, giving the analog
  // tiptoe -> full sprint range.
  strideScale: 2.1,      // radians of stride per unit travelled
  legSwing: 0.85,        // thigh swing at full sprint (radians)
  shinSwing: 0.95,       // extra knee flick on the trailing leg
  shinLag: 1.15,         // how far the shin trails the thigh (radians)
  armSwing: 0.95,        // arm pump at full sprint — wide and high
  torsoTwist: 0.22,      // waist counter-rotation against the arms
  runBounce: 0.10,       // vertical hip bounce per stride

  // ---- turning / skidding --------------------------------------------------
  turnSmooth: 10,        // smoothing on the measured turn rate
  turnLean: 0.055,       // body roll per rad/sec of turn (lean into the turn)
  turnLeanMax: 0.45,     // cap on that roll (radians)
  skidTurnRef: 9.0,      // turn rate (rad/sec) that counts as a full skid
  skidDecay: 0.30,       // seconds for a skid to fade once the turn stops

  // ---- stopping wobble -----------------------------------------------------
  wobbleDecel: 45,       // deceleration (u/s^2) that triggers the wobble
  wobbleSpeed: 3.0,      // ...only when he has dropped below this speed
  wobbleDecay: 0.70,     // seconds for the wobble to die away
  wobbleRate: 22,        // wobble oscillation speed (rad/sec)
  wobbleAmp: 0.16,       // wobble amount (radians)

  // ---- foot planting -------------------------------------------------------
  footPlantLimit: 0.45,  // most the body may be shifted to keep feet down

  // ---- belly slide ---------------------------------------------------------
  // The whole body pitches forward onto the horizontal. PI/2 is dead flat;
  // slightly under that keeps his chest raised off the floor.
  slidePitch: Math.PI * 0.46,
  slideLift: 0.30,       // raise him so his belly rests on the floor, not in it
};

export const MARIO = {
  // Mario64.glb and TestWorld.glb were exported at different unit scales
  // (raw Mario loads in at ~129 units tall — over 3x the whole world's
  // height). Rather than hand-tune a magic scale factor, normalize Mario's
  // height to this sensible human-scale figure (world units ~= meters)
  // every time he loads.
  targetHeight: 1.6,

  // Yaw offset (radians) applied to the model so that "facing forward" in
  // gameplay matches the direction the mesh was authored to face.
  modelYawOffset: 0,
};
