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
  runSpeed: 25.0,        // top speed input alone can reach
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

  // ---- crouching & crawling -------------------------------------------------
  // Hold Shift on the ground. Everything slows right down: he shuffles instead
  // of running and turns like a tank, which is what makes the crouch a real
  // trade rather than a free stance — you give up mobility for the moves it
  // unlocks (backflip, long jump).
  crouchSpeed: 3.4,        // top speed while crawling
  crouchAccel: 16,
  crouchFriction: 40,
  crouchTurnRate: 4.5,     // rad/sec while crawling
  crouchSnapTurnRate: 13,  // ...and from a standstill
  crawlSpeed: 0.35,        // above this he is crawling rather than sitting still

  // ---- backflip -------------------------------------------------------------
  // Crouch and jump without driving forward (or while pressing back): he throws
  // himself up and over his own shoulder. Deliberately the highest jump he has,
  // so it is worth the setup.
  backflipVel: 16.5,       // launch velocity, well above a normal jump
  backflipBack: 6.0,       // ...plus this much speed opposite his facing
  backflipAirAccel: 4.0,   // he can nudge the arc, not redirect it

  // ---- long jump ------------------------------------------------------------
  // Crouch, get moving, then jump: low and very long.
  longJumpVel: 9.5,        // deliberately LESS height than a normal jump...
  longJumpSpeed: 28.0,     // ...and far more speed than he can ever run at
  longJumpMinSpeed: 2.5,   // below this a crouched jump backflips instead
  longJumpAirAccel: 2.5,   // committed once he is in the air
  // Ceiling on a chain of them. MUST stay above longJumpSpeed or every launch
  // is clamped back to it and chaining can never build anything.
  longJumpMaxSpeed: 36.0,

  // Chaining. Land a long jump and crouch-jump again inside this window and he
  // inherits the speed he came in with plus a little, instead of restarting at
  // longJumpSpeed. Friction is held off for the same window — otherwise the
  // ground would have eaten the speed before there was anything to inherit,
  // and the chain could never build.
  longJumpChainWindow: 0.22,
  longJumpChainBoost: 1.07,

  // ---- ground pound ---------------------------------------------------------
  // Start a crouch in mid-air: he stalls, spins, then drives straight down.
  poundSpinTime: 0.24,     // hang time before the drop
  poundSpeed: 34,          // downward plummet speed
  poundLandTime: 0.34,     // frozen on impact, absorbing it

  // ---- star dance -----------------------------------------------------------
  // How long the spin at the front of the celebration lasts. Everything after
  // it is the held kneel, so this also decides when the camera pushes in. Lives
  // here rather than in ANIM because it splits a PLAYER STATE into phases, the
  // same way poundSpinTime does — the camera reads it, not just the animator.
  danceSpinTime: 0.55,

  // Heading authority during a flip or a dive. Far below airTurnRate: these
  // moves commit to a direction, and letting the body swing freely while the
  // momentum does not would just look like he was skidding sideways in the air.
  actionAirTurnRate: 1.2,

  // ---- belly slide ---------------------------------------------------------
  // Friction scales with how level the ground is. On the steep faces a slide
  // actually starts on (normal.y <= slipNormalY) it is slideFriction exactly,
  // so the slope mechanic is untouched; run out onto the flat and it triples,
  // because there is nothing pulling him along any more. Without that, a
  // diving tackle landing at 17 u/s took over five seconds to stop.
  slideFriction: 3.0,     // speed bled per second on a steep face
  slideFrictionFlat: 9.0, // ...and on level ground
  slideSteer: 15,        // steering authority while sliding (vs groundAccel)
  slideMaxSpeed: 22.0,    // terminal speed of a slide
  slideExitSpeed: 2.0,    // below this on standable ground, he gets back up
  slideMinTime: 0.35,     // minimum time in the slide before he may stand up

  // ---- attacking ------------------------------------------------------------
  // Standing still it is a three-hit chain: right fist, left fist, then a kick.
  // Moving, that collapses to a single move so "attack while running" always
  // means one predictable thing — the kick at a jog, a diving tackle at a
  // sprint. A jog-speed punch just reads as a stumble.
  punchTime: 0.26,         // seconds a punch owns him for
  kickTime: 0.36,
  attackBuffer: 0.16,      // press again during a swing and the next one queues
  comboWindow: 0.38,       // ...and this long after it, to carry the chain on
  // These two are FRACTIONS OF runSpeed, not absolute speeds, because that is
  // what they actually mean: "attacking at a full sprint" and "attacking when
  // not at full speed" are relative ideas. Pinning them to absolutes silently
  // breaks them the moment runSpeed is retuned — at 12 a 10.8 dive threshold is
  // a sprint, at 25 it is a jog, and the tackle would fire on the way there.
  comboSpeedFactor: 0.25,  // above this fraction of runSpeed he kicks, not punches
  diveSpeedFactor: 0.9,    // ...and above this he tackles instead

  // The kick carries him forward and just off the ground, so a chain of them
  // is a (slow) way to travel rather than a full stop. Both this and
  // diveForward are floors, never assignments — attacking out of a run must
  // not be able to slow him down.
  kickForward: 9.0,
  kickUp: 4.5,

  // The tackle. Deliberately faster than he can run, like the long jump, so it
  // is worth doing; landing hands all of it straight to the belly slide.
  diveForward: 30.0,
  diveUp: 5.5,
  diveAirAccel: 3.0,

  // ---- jumping -------------------------------------------------------------
  jumpVel: 13.0,            // launch velocity

  // Triple jump: land and go again inside jumpChainWindow and each jump is
  // bigger than the last, the third going over into a front flip. Miss the
  // window and the next jump starts a fresh chain at jumpVel.
  jumpChainWindow: 0.20,
  doubleJumpVel: 15.5,
  tripleJumpVel: 18.5,
  // The double jump works from a standstill; the triple needs him actually
  // going somewhere, so it is something you build up to rather than something
  // you can bounce out on the spot. A fraction of runSpeed, like the attack
  // thresholds, so retuning runSpeed does not change what "moving" means.
  tripleSpeedFactor: 0.25,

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

  // ---- scripted shots ------------------------------------------------------
  // Used by the Star celebration: the rig swings round to look him in the face
  // and pushes in. The player's own wheel zoom is never written to, only
  // multiplied, so releasing the shot puts them back exactly where they were.
  shotTurn: 3.2,         // how fast the camera swings onto its mark (1/sec)
  shotPitch: 0.18,       // a touch above eye level — looking down on a hero pose
                         // from the usual 0.45 flattens it
  shotZoom: 0.45,        // * their distance, once he hits the kneel
  shotZoomEase: 5.0,     // the push-in itself: quick, but a move not a cut
};

export const ANIM = {
  smooth: 12,            // how fast bones ease toward their target POSE
  actionSmooth: 26,      // ...but the acrobatics snap into shape: a backflip
                         // that eases in over 80ms has already left the ground
                         // looking like he is still standing up
  attackSmooth: 45,      // ...and a punch is over in 260ms, so it snaps hardest
  tiltSmooth: 14,        // how fast the whole body eases into/out of the slide

  // ---- idle ----------------------------------------------------------------
  // Head-look loop: straight -> left -> straight -> right -> repeat.
  idleLookPeriod: 5.0,   // seconds for one full look cycle
  idleLookAngle: 0.6,    // radians the head turns to each side
  idleBreathRate: 1.6,   // breathing bob speed (rad/sec)
  idleBreathAmp: 0.035,  // breathing bob amount (radians)
  idleBobRate: 2.0,      // squat bob speed (rad/sec)
  idleSquat: 0.72,       // thigh swing of the idle squat — the body dips, feet stay put
  squatShinRatio: 1.9,   // shin flexes this much harder than the thigh, so the
                         // knee folds properly instead of the leg swinging out
  idleArmSway: 0.08,     // arms drift with the bob

  // ---- run cycle -----------------------------------------------------------
  // Phase advances with DISTANCE travelled, so the feet never skate no matter
  // how his speed changes. Amplitudes scale with speed, giving the analog
  // tiptoe -> full sprint range.
  // CADENCE, not a distance constant: strides (one per leg) per second at full
  // sprint. The phase still advances with distance — this only fixes what that
  // works out to at top speed — but stating it this way is what decouples the
  // two, so retuning PHYSICS.runSpeed no longer changes how fast his legs go.
  //
  // It used to be "radians of stride per unit travelled" at 1.45, which meant
  // his cadence was runSpeed * 1.45 / 2PI. That was 2.77 strides/sec at the old
  // runSpeed of 12 and silently became 5.77 when runSpeed went to 25 — the
  // "way too fast" run. This is the old figure; turn it down to slow his legs
  // without touching how fast he actually moves.
  runCadence: 2.75,
  legSwing: 0.78,        // thigh swing at full sprint (radians)
  shinSwing: 1.35,       // knee flexion as the leg swings through
  shinLag: 0.95,         // how far the knee tuck trails the thigh (radians)
  // The arm pump is driven from the SHOULDER (the Arm bones). It used to be
  // driven from the elbow while the shoulder sat near its T-pose, which is why
  // his arms rode up around his ears and barely moved: measured, the old run
  // put his upper arm at (-0.94, +0.31) — pointing sideways and slightly UP —
  // with his hands at 1.19 of his 1.6-unit height. They now hang and swing.
  armSwing: 0.75,        // arm pump at full sprint
  armBend: 0.55,         // extra elbow fold through the forward part of a pump
  torsoTwist: 0.20,      // waist counter-rotation against the arms
  runBounce: 0.09,       // vertical hip bounce per stride

  // ---- crouch / crawl ------------------------------------------------------
  // The crawl cycle is the run cycle's slower, wider cousin: short scurrying
  // steps and a big alternating reach. Same deal as runCadence — strides per
  // second at crouchSpeed, so it tracks that rather than drifting with it.
  crawlCadence: 2.8,
  crawlLegSwing: 0.50,   // thigh swing of a crawl step
  crawlShinSwing: 0.55,  // knee tuck as the leg comes through
  crawlShinLag: 0.90,
  crawlArmSwing: 0.55,   // how far each hand reaches ahead
  crawlArmBend: 0.70,    // elbow folds as that arm pulls back under him
  crawlTwist: 0.16,      // shoulders counter-rotate against the reach
  crawlWaddle: 0.10,     // side-to-side body roll per step

  // ---- backflip ------------------------------------------------------------
  // One full backward rotation over the flight. Timed slightly SHORTER than the
  // hang time (~0.87s at backflipVel) so he is upright again before he lands
  // rather than still inverted.
  backflipTurnTime: 0.72,
  backflipPivot: 0.75,   // height he rotates about — his middle, not his ankles
  backflipLift: 0.05,

  // ---- long jump -----------------------------------------------------------
  // The flat superman dive. Because the arms are posed hanging along his body,
  // pitching him this far forward is what swings them out in front of him.
  longJumpPitch: 1.25,   // radians of forward pitch (~72 degrees)
  longJumpPivot: 0.70,
  longJumpLift: -0.28,   // ...then drop him so he skims the ground
  longJumpKick: 0.09,    // lazy scissor of the trailing legs
  longJumpKickRate: 7.0,

  // ---- triple jump ---------------------------------------------------------
  // The third jump goes over into a front flip — the same machinery as the
  // backflip, the other way round. Timed under the ~0.97s hang so he is upright
  // again to land.
  tripleFlipTime: 0.72,
  tripleFlipPivot: 0.75,
  tripleFlipLift: 0.05,

  // ---- attacks -------------------------------------------------------------
  // Envelope on a punch or kick, as fractions of its duration: out fast, a beat
  // held at full extension, then a slower recovery. The pose is layered OVER
  // whatever he was doing at this weight, so a kick thrown at a jog still has
  // his run underneath it.
  attackStrike: 0.28,    // fraction spent throwing the hit
  attackHold: 0.50,      // ...and where the recovery starts

  // ---- star dance ----------------------------------------------------------
  // A quick spin, then down on one knee with a fist up, held for the rest of
  // the fanfare. A WHOLE number of turns, so the spin finishes facing exactly
  // where it started and there is nothing left to unwind when he stops.
  danceSpins: 2,
  // He holds the kneel for several seconds; a completely static rig that long
  // reads as a freeze rather than a pose, so he keeps breathing. Deliberately
  // tiny — about a degree — so it never fights the "stay there".
  danceBreathRate: 2.2,
  danceBreathAmp: 0.022,

  // ---- crouch slide --------------------------------------------------------
  // Speed above crouchSpeed at which he is fully skidding rather than crawling.
  // The crawl cycle driven at run speed cycles his legs about ten times a
  // second, which looks frantic; above crouchSpeed he just digs his heels in
  // and rides it out until he has slowed to a crawl.
  crouchSlideRange: 3.0,

  // ---- ground pound --------------------------------------------------------
  // A whole number of turns, so the spin always finishes facing forward and
  // there is nothing to unwind when he drops.
  poundSpinTurns: 1,
  poundPivot: 0.70,
  spinSettle: 18,        // how fast a leftover flip/spin angle is eased away if
                         // he lands early and the rotation never finished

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
  // A full crouch raises his ankles ~0.30 units relative to his hips, and the
  // ground-pound splat ~0.43 — the old 0.45 limit would have clipped the deeper
  // poses and left him hovering, so this has room for the lowest one.
  footPlantLimit: 0.80,  // most the body may be shifted to keep feet down

  // ---- belly slide ---------------------------------------------------------
  // The whole body pitches forward onto the horizontal. PI/2 is dead flat;
  // slightly under that keeps his chest raised off the floor.
  slidePitch: Math.PI * 0.46,
  slideLift: 0.30,       // raise him so his belly rests on the floor, not in it
  slidePivot: 0,         // pitches about his feet — the lift above is tuned to it
};

export const AUDIO = {
  // ---- bus levels ----------------------------------------------------------
  // The music file is mastered a good deal quieter than the sound effects
  // (measured: music peaks at 0.52 and averages 0.092 while every SFX is
  // normalised to peak ~1.0 and averages 0.23-0.41), so the music bus is
  // pushed up and the SFX bus pulled down to meet in the middle.
  masterVolume: 1.0,
  musicVolume: 0.75,
  sfxVolume: 0.8,

  // ---- per-sound settings --------------------------------------------------
  // Each entry describes one kind of sound:
  //   volume        gain applied to that sound
  //   pitch         playback-rate multiplier. <1 is deeper and slower, >1
  //                 higher and faster — a tape-style shift, the way the N64
  //                 pitched its samples.
  //   pitchVariance +/- random spread on pitch, so repeats are not identical
  //   filter        'none' | 'wonky' | 'record' | 'jet'  (see FILTERS)
  //   follows       true = travels with Mario, false = stays where it happened
  //   height        emission point up his body, as a fraction of his height
  //
  // The volumes are set so that, at the usual camera distance, each sits at a
  // deliberate level against the music rather than burying it:
  //   voice ~ +3 dB    landing ~ +1 dB    footstep ~ -3 dB
  music: {
    volume: 1.0,          // the voice's own level; musicVolume is the bus
    pitch: 1.0,
    filter: 'none',
    // Ducking under the star fanfare. These are TIME CONSTANTS, so the level
    // actually settles in about 3x them: quick out of the way, unhurried on the
    // way back so the course theme swells rather than snapping in.
    duckVolume: 0.10,
    duckRamp: 0.12,
    restoreRamp: 0.35,
  },
  voice: {
    volume: 0.44,
    pitch: 0.88,          // he was a touch squeaky at 1.0
    pitchVariance: 0.03,
    filter: 'none',
    follows: true,        // comes out of his mouth, so it moves with him
    height: 0.85,         // head
  },
  step: {
    volume: 0.27,
    pitch: 1.0,
    pitchVariance: 0.10,  // stops a run sounding like a machine gun
    filter: 'none',
    follows: false,       // belongs to the ground it happened on
    height: 0.05,         // feet
  },
  land: {
    volume: 0.37,
    pitch: 0.95,
    pitchVariance: 0.05,
    filter: 'none',
    follows: false,
    height: 0.25,         // body
  },
  // The whoosh of a backflip or a ground-pound spin. It belongs to his body
  // rather than the ground, so it travels with him.
  whoosh: {
    volume: 0.30,
    pitch: 1.0,
    pitchVariance: 0.06,
    filter: 'none',
    follows: true,
    height: 0.5,
  },
  // The ground-pound impact. Replaces the normal landing thud rather than
  // stacking with it — he hits at poundSpeed, so both together is a mess.
  pound: {
    volume: 0.55,
    pitch: 1.0,
    pitchVariance: 0.04,
    filter: 'none',
    follows: false,
    height: 0.1,
  },

  // A coin. Bright, close, and never panned into the distance — it is feedback
  // for something you did, so it wants to feel like it is in your hand.
  coin: {
    volume: 0.42,
    pitch: 1.0,
    pitchVariance: 0.03,
    filter: 'none',
    follows: true,
    height: 0.5,
  },
  // Touching the star itself. The fanfare does the heavy lifting after it.
  star: {
    volume: 0.7,
    pitch: 1.0,
    filter: 'none',
    follows: true,
    height: 0.6,
  },

  // ---- the star ceremony ---------------------------------------------------
  // How long the whole show runs for is read off the DECODED fanfare, so
  // swapping the file retimes the dance with it. This is only the ceiling, for
  // the case where someone drops in a two-minute track.
  starShowMax: 7.5,
  starFanfareVolume: 0.9,

  // 3D falloff. The camera (and so the listener) orbits a few units from
  // Mario, so refDistance is set past that — his own sounds stay up front
  // instead of fading just because you zoomed out a little.
  refDistance: 8,
  maxDistance: 120,
  rolloff: 0.8,

  // ---- footsteps -----------------------------------------------------------
  // A step fires when a foot that had lifted comes back down, read from the
  // actual foot bones rather than a fixed beat — so it stays in sync with
  // whatever the run animation is doing.
  //
  // The trigger heights are FRACTIONS of his recent peak foot lift, not fixed
  // distances: measured lift runs from ~0.017 units at a slow walk to ~0.23
  // at a sprint, so a fixed threshold would only ever work in one speed band.
  stepArmFraction: 0.50,   // foot must reach this fraction of peak lift...
  stepContactFraction: 0.15, // ...then fall back to this to count as a step
  stepLiftDecay: 0.45,     // seconds for the tracked peak lift to fade
  stepMinLift: 0.006,      // absolute floor, so noise can never trigger a step
  // Below this the current run animation barely alternates his feet, so there
  // is no real footfall to sound. With digital WASD he only passes through
  // this band for a fraction of a second while accelerating.
  stepMinSpeed: 3.0,
  stepMinInterval: 0.09,   // debounce, seconds
                           // (pitch jitter now lives in AUDIO.step.pitchVariance)

  // ---- landing -------------------------------------------------------------
  landMinImpact: 2.5,     // min downward speed to make a noise on touchdown
};

// -----------------------------------------------------------------------------
//  Collectables. Sizes are in world units, so they read against MARIO.
//  targetHeight (1.6) — a coin is about a third of Mario tall.
// -----------------------------------------------------------------------------
export const PICKUPS = {
  coinRings: 7,          // clusters of coins laid out around the course...
  coinsPerRing: 6,       // ...this many in each
  ringRadius: 2.2,
  stars: 3,
  // How far out from the middle of the level to scatter, as a fraction of its
  // smaller horizontal dimension. Under 1 so nothing ends up on the very edge.
  spread: 0.75,

  coin: {
    radius: 0.28,
    thickness: 0.07,
    hover: 0.55,         // above the ground — about waist height on him
    grabRadius: 0.85,
    spin: 2.6,           // rad/sec
    bob: 0.0,            // coins in SM64 do not bob, they just spin
    bobRate: 0,
  },
  star: {
    radius: 0.55,
    thickness: 0.18,
    hover: 1.3,          // floats, so you have to jump for it
    grabRadius: 1.1,
    spin: 1.1,
    bob: 0.18,
    bobRate: 1.7,
  },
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
