// =============================================================================
//  Sound director — turns gameplay into 3D sound.
//
//  This is the only place that knows "a jump should grunt" or "a footfall
//  should crunch". player.js and animation.js stay audio-free; this watches
//  their state from the outside and fires clips, all positioned in world space
//  so they pan against the camera-mounted listener.
//
//  Footsteps are driven by the FOOT BONES, not by a fixed beat: a step fires
//  when a foot actually comes back down. That way the sound stays glued to
//  whatever the run animation is doing, and keeps working unchanged when the
//  animation is reworked.
// =============================================================================
import * as THREE from 'three';
import { AUDIO, MARIO } from './config.js';

const _v = new THREE.Vector3();

// name -> file. Everything Mario needs to make noise.
export const CLIPS = {
  'voice.wah': '/assets/audio/voices/mario/Wah.wav',
  'voice.yah': '/assets/audio/voices/mario/Yah.wav',
  'voice.oh': '/assets/audio/voices/mario/Oh.wav',
  'voice.hoohoo': '/assets/audio/voices/mario/Hoohoo.wav',
  'voice.wahah': '/assets/audio/voices/mario/Wahah.wav',
  'voice.yippee': '/assets/audio/voices/mario/Yippee.wav',
  'step.grass': '/assets/audio/sounds/Grass_Step.wav',
  'land.grass': '/assets/audio/sounds/Grass_Land.wav',
  'sfx.flip': '/assets/audio/sounds/Air-Flip.wav',
  'sfx.pound': '/assets/audio/sounds/Ground_Pound.wav',
  'sfx.star': '/assets/audio/sounds/Star.wav',
  'sfx.coin': '/assets/audio/sounds/Coin.wav',
};

// Music, kept out of CLIPS because it is loaded on the music bus and is not
// something the director fires off itself.
export const MUSIC = {
  'music.course': '/assets/audio/music/Bob-omb Battlefield.mp3',
  'music.starFanfare': '/assets/audio/music/Star-Fanfare.mp3',
};


// Per-file trim, evening out how hot each source recording is.
// "Oh" was mastered about 4 dB louder than the other two grunts, so without
// this it leaps out of the mix every time it comes up in the rotation.
// (Measured average levels: wah 0.260, yah 0.280, oh 0.410.)
export const CLIP_GAIN = {
  'voice.wah': 1.08,
  'voice.yah': 1.00,
  'voice.oh': 0.68,
  // The two crouch-move grunts, trimmed the same way. Measured mean sample
  // level: hoohoo 0.136, wahah 0.185, against wah 0.124 / yah 0.110 / oh 0.286
  // — so "Wahah" is the hot one of the pair and comes down hardest. These sit
  // them in the middle of the spread the three above already land in.
  'voice.hoohoo': 1.05,
  'voice.wahah': 0.80,
  'voice.yippee': 1.05,   // measured 0.137, same neighbourhood as hoohoo
  // Coin.wav is mastered a long way under everything else — it peaks at 0.389
  // where the rest of the effects peak at ~1.0, and only a fifth of the file is
  // sound at all. Without this it is inaudible next to a footstep.
  'sfx.coin': 2.0,
};

// Per-file playback rate, overriding whatever the settings block asks for.
//
// AUDIO.voice.pitch drops the grunts a little to stop him sounding squeaky, but
// that only suits the short sharp ones. The longer, more musical calls lose
// their bounce when they are slowed — they come out sludgy — so they play at
// the pitch they were recorded at. "Wah" is the only one left down there.
export const CLIP_PITCH = {
  'voice.oh': 1.0,
  'voice.yah': 1.0,
  'voice.wahah': 1.0,
  'voice.yippee': 1.0,
  'voice.hoohoo': 1.0,
};

// The three grunts he alternates between when jumping.
const JUMP_VOICES = ['voice.wah', 'voice.yah', 'voice.oh'];

// Moves that grunt something specific of their own the moment they begin.
// Anything not listed here falls through to the random jump grunt, which is
// what an ordinary jump (and the second of a triple) still uses.
const LAUNCH_VOICE = {
  backflip: 'voice.hoohoo',
  longjump: 'voice.wahah',
  triplejump: 'voice.yippee',
  dive: 'voice.yah',
  punch1: 'voice.wah',
  punch2: 'voice.yah',
  kick: 'voice.hoohoo',
};

const FOOT_BONES = ['Right_Foot', 'Left_Foot'];

export class SoundDirector {
  constructor(engine, mario) {
    this.engine = engine;
    this.mario = mario;

    this.wasGrounded = true;
    this.prevFallSpeed = 0;      // downward speed carried into a landing
    this.lastVoice = -1;
    this.prevState = 'idle';     // watched for the moment a move starts
    this.prevPound = '';
    this.stepCooldown = 0;
    this.footLifted = { Right_Foot: false, Left_Foot: false };
    this.liftPeak = 0;          // decaying peak foot lift, used to self-calibrate

    this._lift = { Right_Foot: 0, Left_Foot: 0 };
    this._pos = [0, 0, 0];
  }

  load() { return this.engine.loadAll(CLIPS); }

  // Collectables. The coin follows him because it is feedback for something he
  // just did and wants to feel like it happened in his hand, not over there.
  coin() { return this._at('sfx.coin', AUDIO.coin); }
  star() { return this._at('sfx.star', AUDIO.star); }

  // Play a clip at a point on Mario's body, using one of the per-sound
  // settings blocks from AUDIO (volume / pitch / pitchVariance / filter /
  // follows / height). Everything here is 3D.
  //
  // `follows` decides whether the sound travels with him or is left behind:
  // a voice line comes out of his mouth and moves with him, while a footstep
  // belongs to the ground it happened on and stays there as he runs off.
  _at(name, settings, gain = 1) {
    if (!this.engine.isLoaded(name)) return null;
    const { volume, pitch = 1, pitchVariance = 0, filter, follows, height } = settings;
    const base = CLIP_PITCH[name] ?? pitch;
    const spread = pitchVariance ? 1 + (Math.random() * 2 - 1) * pitchVariance : 1;
    const offsetY = MARIO.targetHeight * height;
    const common = {
      volume: volume * gain * (CLIP_GAIN[name] ?? 1),
      pitch: base * spread,
      filter,
      refDistance: AUDIO.refDistance,
      maxDistance: AUDIO.maxDistance,
      rolloff: AUDIO.rolloff,
    };
    const follow = follows;
    if (follow) {
      return this.engine.playFollowing(name, this.mario.object, { ...common, followOffsetY: offsetY });
    }
    const p = this._pos;
    p[0] = this.mario.object.position.x;
    p[1] = this.mario.object.position.y + offsetY;
    p[2] = this.mario.object.position.z;
    return this.engine.playAt(name, p, common);
  }

  jumpVoice() {
    // Pick uniformly from the grunts we did NOT just use.
    //
    // Rolling freely and nudging a repeat forward looks equivalent but is not:
    // it hands the next voice in the list both its own share and the repeat's,
    // collapsing into a fixed A-B-A-B alternation that starves the third clip.
    const n = JUMP_VOICES.length;
    let i;
    if (this.lastVoice < 0) {
      i = Math.floor(Math.random() * n);
    } else {
      i = Math.floor(Math.random() * (n - 1));
      if (i >= this.lastVoice) i++;      // skip over the one just played
    }
    this.lastVoice = i;
    return this._at(JUMP_VOICES[i], AUDIO.voice);
  }

  footstep() {
    return this._at('step.grass', AUDIO.step);
  }

  landing(impact) {
    // Louder the harder he hits, within reason.
    const t = Math.min(1, impact / 18);
    return this._at('land.grass', AUDIO.land, 0.65 + 0.35 * t);
  }

  update(dt, player) {
    this.stepCooldown = Math.max(0, this.stepCooldown - dt);

    // --- the crouch moves ----------------------------------------------------
    // Each has its own launch sound, so the generic jump grunt is suppressed on
    // any frame one of them fired.
    const state = player.state;
    const started = state !== this.prevState;
    let acted = false;
    if (started) {
      const voice = LAUNCH_VOICE[state];
      if (voice) { this._at(voice, AUDIO.voice); acted = true; }
      // The whoosh belongs to the moves that actually turn him over.
      if (state === 'backflip' || state === 'triplejump' || state === 'pound') {
        this._at('sfx.flip', AUDIO.whoosh);
        acted = true;
      }
    }
    // The pound's own impact replaces the landing thud below — he arrives at
    // poundSpeed, and stacking both just makes mud.
    const pounding = state === 'pound';
    if (player.poundPhase === 'land' && this.prevPound === 'drop') {
      this._at('sfx.pound', AUDIO.pound);
      this._at('voice.oh', AUDIO.voice);
    }
    this.prevPound = player.poundPhase;
    this.prevState = state;

    // --- jump / land ---------------------------------------------------------
    const grounded = player.grounded;
    if (this.wasGrounded && !grounded && player.vel.y > 0.5) {
      if (!acted) this.jumpVoice();           // left the ground under his own power
    } else if (!this.wasGrounded && grounded) {
      if (!pounding && this.prevFallSpeed > AUDIO.landMinImpact) this.landing(this.prevFallSpeed);
      // A landing re-arms the feet, so the next stride's first step still fires.
      for (const b of FOOT_BONES) this.footLifted[b] = false;
    }
    // Remember the descent speed; the landing frame has already zeroed it.
    this.prevFallSpeed = grounded ? 0 : Math.max(0, -player.vel.y);
    this.wasGrounded = grounded;

    // --- footsteps -----------------------------------------------------------
    this.updateFootsteps(dt, player);
  }

  // A step fires when a foot that had been lifted comes back down.
  //
  // The trigger heights are derived from how high his feet are ACTUALLY going,
  // not from fixed numbers: foot lift scales with speed (measured ~0.017 units
  // at a slow walk vs ~0.23 at a sprint), so any fixed threshold would only
  // work in one speed band — and would break again the next time the run
  // animation changes. Tracking a decaying peak lift and taking fractions of
  // it re-calibrates continuously, for free.
  updateFootsteps(dt, player) {
    const walking = player.grounded
      && player.state !== 'slide'
      && player.speed >= AUDIO.stepMinSpeed;

    const m = this.mario;
    const groundY = m.object.position.y + m.footRestY;

    // measure both feet first, so the peak reflects this frame
    let highest = 0;
    for (const name of FOOT_BONES) {
      const bone = m.bones[name];
      if (!bone) { this._lift[name] = 0; continue; }
      const lift = bone.getWorldPosition(_v).y - groundY;
      this._lift[name] = lift;
      if (lift > highest) highest = lift;
    }

    // decaying peak — falls away when he stops, snaps up when he strides
    this.liftPeak = Math.max(highest, this.liftPeak * Math.exp(-dt / AUDIO.stepLiftDecay));

    const arm = Math.max(AUDIO.stepMinLift, this.liftPeak * AUDIO.stepArmFraction);
    const contact = Math.max(AUDIO.stepMinLift * 0.4, this.liftPeak * AUDIO.stepContactFraction);

    for (const name of FOOT_BONES) {
      const lift = this._lift[name];
      if (lift >= arm) this.footLifted[name] = true;      // arm on the way up
      else if (this.footLifted[name] && lift <= contact) { // ...fire on the way down
        this.footLifted[name] = false;
        if (walking && this.stepCooldown <= 0) {
          this.footstep();
          this.stepCooldown = AUDIO.stepMinInterval;
        }
      }
    }
  }
}
