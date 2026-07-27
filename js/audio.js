// =============================================================================
//  Audio engine — Web Audio, with a 3D bus and a background bus.
//
//  Signal flow:
//
//      buffer source ─▶ [filter chain] ─▶ voice gain ─┬─▶ panner ─▶ sfx bus ─┐
//                                                     │   (3D only)          ├─▶ master ─▶ out
//                                                     └─────────▶ music bus ─┘
//
//  * 3D voices (footsteps, character voices, world SFX) go through a
//    PannerNode and are positioned in world space; the listener is driven
//    from the camera each frame.
//  * Background voices (music, UI) skip the panner entirely, so they sit
//    dead centre at constant volume no matter where the camera is.
//
//  Every voice can carry one of the filters in FILTERS. They are ordinary
//  node graphs built by createFilterChain(), which is exported so it can be
//  rendered and measured offline.
// =============================================================================

export const FILTERS = {
  NONE: 'none',     // straight through
  WONKY: 'wonky',   // pitch flings up and down — warped-tape warble
  RECORD: 'record', // band-limited, saturated, with surface crackle
  JET: 'jet',       // heavily muffled: low cutoff, NOT sped up
};

export const BUS = { SFX: 'sfx', MUSIC: 'music' };

// Tunables per filter, all in one place.
export const FILTER_SETTINGS = {
  wonky: {
    rate: 5.5,        // Hz — how fast the pitch swings
    depth: 0.22,      // ± this fraction of normal playback rate
    wobbleRate: 0.7,  // a slower drift layered underneath
    wobbleDepth: 0.06,
    vibratoDelay: 0.0045, // seconds — adds pitch smear for sources without rate
    vibratoDepth: 0.0022,
  },
  record: {
    highpass: 260,    // kills the deep end — small horn speaker
    lowpass: 4200,    // and the sparkle
    midFreq: 1600,    // nasal midrange honk
    midGain: 6,
    drive: 0.35,      // gentle saturation
    crackleGain: 0.06,
    crackleDensity: 0.0022, // chance per sample of a pop
    wowRate: 0.6,     // slow speed drift of a worn record
    wowDepth: 0.014,
  },
  jet: {
    cutoff: 420,      // Hz — the muffling. Playback rate is untouched.
    resonance: 0.9,
    stages: 2,        // cascaded lowpass = steeper roll-off
    makeupGain: 2.2,  // claw back some level lost to the filtering
  },
};

// Build one filter chain. Returns { input, output, dispose, nodes }.
//  - `source` is optional; filters that bend pitch use its playbackRate when
//    it is an AudioBufferSourceNode, and fall back to a modulated delay line
//    (true vibrato) when it is not.
export function createFilterChain(kind, ctx, source = null, noiseBuffer = null) {
  const nodes = [];
  const started = [];
  const track = (n) => { nodes.push(n); return n; };

  const startOsc = (n) => { try { n.start(); } catch { /* already started */ } started.push(n); return n; };

  if (kind === FILTERS.WONKY) {
    const S = FILTER_SETTINGS.wonky;
    // Vibrato via a modulated delay line: works on any input, and gives the
    // pitch smear even when the source has no playbackRate to bend.
    const delay = track(ctx.createDelay(0.2));
    delay.delayTime.value = S.vibratoDelay;
    const lfo = track(ctx.createOscillator());
    lfo.frequency.value = S.rate;
    const lfoGain = track(ctx.createGain());
    lfoGain.gain.value = S.vibratoDepth;
    lfo.connect(lfoGain).connect(delay.delayTime);
    startOsc(lfo);

    // ...and, when we own a buffer source, fling its actual playback rate
    // around too. That is what makes it read as properly *wonky* rather than
    // as a subtle chorus.
    if (source && source.playbackRate) {
      const rateLfo = track(ctx.createOscillator());
      rateLfo.frequency.value = S.rate;
      const rateDepth = track(ctx.createGain());
      rateDepth.gain.value = S.depth * (source.playbackRate.value || 1);
      rateLfo.connect(rateDepth).connect(source.playbackRate);
      startOsc(rateLfo);

      const drift = track(ctx.createOscillator());
      drift.frequency.value = S.wobbleRate;
      const driftDepth = track(ctx.createGain());
      driftDepth.gain.value = S.wobbleDepth * (source.playbackRate.value || 1);
      drift.connect(driftDepth).connect(source.playbackRate);
      startOsc(drift);
    }
    return { input: delay, output: delay, nodes, dispose: () => stopAll(started) };
  }

  if (kind === FILTERS.RECORD) {
    const S = FILTER_SETTINGS.record;
    const hp = track(ctx.createBiquadFilter());
    hp.type = 'highpass'; hp.frequency.value = S.highpass;
    const lp = track(ctx.createBiquadFilter());
    lp.type = 'lowpass'; lp.frequency.value = S.lowpass;
    const mid = track(ctx.createBiquadFilter());
    mid.type = 'peaking'; mid.frequency.value = S.midFreq; mid.Q.value = 1.1; mid.gain.value = S.midGain;
    const shaper = track(ctx.createWaveShaper());
    shaper.curve = saturationCurve(S.drive);
    shaper.oversample = '2x';
    const mix = track(ctx.createGain());

    hp.connect(lp).connect(mid).connect(shaper).connect(mix);

    // Surface noise: sparse pops through a band-pass, running underneath.
    if (noiseBuffer) {
      const crackle = track(ctx.createBufferSource());
      crackle.buffer = noiseBuffer;
      crackle.loop = true;
      const band = track(ctx.createBiquadFilter());
      band.type = 'bandpass'; band.frequency.value = 2600; band.Q.value = 0.8;
      const cg = track(ctx.createGain());
      cg.gain.value = S.crackleGain;
      crackle.connect(band).connect(cg).connect(mix);
      try { crackle.start(); } catch { /* ignore */ }
      started.push(crackle);
    }

    // Worn-record wow: a slow speed drift, unlike wonky's fast flinging.
    if (source && source.playbackRate) {
      const wow = track(ctx.createOscillator());
      wow.frequency.value = S.wowRate;
      const wowDepth = track(ctx.createGain());
      wowDepth.gain.value = S.wowDepth * (source.playbackRate.value || 1);
      wow.connect(wowDepth).connect(source.playbackRate);
      startOsc(wow);
    }
    return { input: hp, output: mix, nodes, dispose: () => stopAll(started) };
  }

  if (kind === FILTERS.JET) {
    const S = FILTER_SETTINGS.jet;
    // Cascaded lowpass only. Playback rate is deliberately NOT touched — this
    // is a muffling effect, not a speed-up.
    let head = null, tail = null;
    for (let i = 0; i < S.stages; i++) {
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = S.cutoff;
      lp.Q.value = i === 0 ? S.resonance : 0.7;
      if (!head) head = lp; else tail.connect(lp);
      tail = lp;
    }
    const makeup = track(ctx.createGain());
    makeup.gain.value = S.makeupGain;
    tail.connect(makeup);
    return { input: head, output: makeup, nodes, dispose: () => stopAll(started) };
  }

  // FILTERS.NONE — a unity gain node, so callers always have a node to wire.
  const pass = track(ctx.createGain());
  pass.gain.value = 1;
  return { input: pass, output: pass, nodes, dispose: () => stopAll(started) };
}

function stopAll(list) {
  for (const n of list) { try { n.stop(); } catch { /* already stopped */ } }
}

// Soft-clip curve for the record filter's valve-ish grit.
function saturationCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  const k = amount * 40;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

// A short buffer of sparse clicks, looped as record surface noise.
function makeCrackleBuffer(ctx, seconds = 2.5, density = 0.0022) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    d[i] = Math.random() < density ? (Math.random() * 2 - 1) : 0;
    d[i] += (Math.random() * 2 - 1) * 0.006;   // faint hiss floor
  }
  return buf;
}

// -----------------------------------------------------------------------------
//  A single playing sound.
// -----------------------------------------------------------------------------
class Voice {
  constructor(engine, source, chain, gain, panner, bus) {
    this.engine = engine;
    this.source = source;
    this.chain = chain;
    this.gain = gain;
    this.panner = panner;
    this.bus = bus;
    this.stopped = false;
    source.onended = () => this.dispose();
  }

  get is3D() { return !!this.panner; }

  setVolume(v, ramp = 0.02) {
    const t = this.engine.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setTargetAtTime(v, t, Math.max(0.001, ramp));
    return this;
  }

  setPosition(x, y, z) {
    if (!this.panner) return this;
    if (this.panner.positionX) {
      const t = this.engine.ctx.currentTime;
      this.panner.positionX.setValueAtTime(x, t);
      this.panner.positionY.setValueAtTime(y, t);
      this.panner.positionZ.setValueAtTime(z, t);
    } else {
      this.panner.setPosition(x, y, z);
    }
    return this;
  }

  stop(fade = 0.05) {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.engine.ctx.currentTime;
    try {
      this.gain.gain.cancelScheduledValues(t);
      this.gain.gain.setTargetAtTime(0, t, fade / 3);
      this.source.stop(t + fade);
    } catch { this.dispose(); }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    try { this.chain.dispose(); } catch { /* ignore */ }
    try { this.source.disconnect(); } catch { /* ignore */ }
    this.engine._voices.delete(this);
  }
}

// -----------------------------------------------------------------------------
//  The engine.
// -----------------------------------------------------------------------------
export class AudioEngine {
  constructor({ masterVolume = 1, musicVolume = 0.6, sfxVolume = 1 } = {}) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();

    this.master = this.ctx.createGain();
    this.master.gain.value = masterVolume;
    this.master.connect(this.ctx.destination);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = musicVolume;
    this.musicBus.connect(this.master);

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = sfxVolume;
    this.sfxBus.connect(this.master);

    this.buffers = new Map();
    this._voices = new Set();
    this._noise = makeCrackleBuffer(this.ctx, 2.5, FILTER_SETTINGS.record.crackleDensity);

    // Browsers start the context suspended until a real user gesture.
    this._installGestureResume();
  }

  get running() { return this.ctx.state === 'running'; }
  get voices() { return [...this._voices]; }

  _installGestureResume() {
    const resume = () => {
      this.resume();
      if (this.ctx.state === 'running') {
        for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
          window.removeEventListener(ev, resume);
        }
      }
    };
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
      window.addEventListener(ev, resume);
    }
  }

  resume() {
    if (this.ctx.state !== 'running') return this.ctx.resume().catch(() => {});
    return Promise.resolve();
  }

  async load(name, url) {
    if (this.buffers.has(name)) return this.buffers.get(name);
    const res = await fetch(encodeURI(url));
    if (!res.ok) throw new Error(`audio: ${url} -> HTTP ${res.status}`);
    const bytes = await res.arrayBuffer();
    const buffer = await this.ctx.decodeAudioData(bytes);
    this.buffers.set(name, buffer);
    return buffer;
  }

  loadAll(map) {
    return Promise.all(Object.entries(map).map(([n, u]) => this.load(n, u)));
  }

  // Play a loaded buffer.
  //   filter   — one of FILTERS
  //   bus      — BUS.SFX (default) or BUS.MUSIC
  //   position — [x,y,z] to make it a 3D voice; omit for background
  //   loop, volume, rate, refDistance, maxDistance, rolloff
  play(name, opts = {}) {
    const buffer = this.buffers.get(name);
    if (!buffer) throw new Error(`audio: "${name}" is not loaded`);

    const {
      filter = FILTERS.NONE, bus = BUS.SFX, position = null,
      loop = false, volume = 1, rate = 1,
      refDistance = 4, maxDistance = 90, rolloff = 1.1,
    } = opts;

    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;

    const chain = createFilterChain(filter, ctx, source, this._noise);
    const gain = ctx.createGain();
    gain.gain.value = volume;

    source.connect(chain.input);
    chain.output.connect(gain);

    let panner = null;
    if (position) {
      panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = refDistance;
      panner.maxDistance = maxDistance;
      panner.rolloffFactor = rolloff;
      gain.connect(panner);
      panner.connect(bus === BUS.MUSIC ? this.musicBus : this.sfxBus);
    } else {
      gain.connect(bus === BUS.MUSIC ? this.musicBus : this.sfxBus);
    }

    const voice = new Voice(this, source, chain, gain, panner, bus);
    if (position) voice.setPosition(position[0], position[1], position[2]);
    this._voices.add(voice);
    source.start();
    return voice;
  }

  // Convenience: a 3D one-shot at a world position.
  playAt(name, position, opts = {}) {
    const p = position.isVector3 ? [position.x, position.y, position.z] : position;
    return this.play(name, { ...opts, position: p, bus: BUS.SFX });
  }

  // Convenience: background music. Loops by default and never gets panned.
  playMusic(name, opts = {}) {
    if (this.music) this.music.stop(0.4);
    this.music = this.play(name, { loop: true, ...opts, bus: BUS.MUSIC, position: null });
    return this.music;
  }

  // Point the listener wherever the camera is looking.
  updateListener(camera) {
    const l = this.ctx.listener;
    const p = camera.position;
    // forward = -Z of the camera's world matrix; up = +Y
    const e = camera.matrixWorld.elements;
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const ux = e[4], uy = e[5], uz = e[6];

    if (l.positionX) {
      const t = this.ctx.currentTime;
      l.positionX.setValueAtTime(p.x, t);
      l.positionY.setValueAtTime(p.y, t);
      l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(fy, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upX.setValueAtTime(ux, t);
      l.upY.setValueAtTime(uy, t);
      l.upZ.setValueAtTime(uz, t);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  setMasterVolume(v) { this.master.gain.value = v; }
  setMusicVolume(v) { this.musicBus.gain.value = v; }
  setSfxVolume(v) { this.sfxBus.gain.value = v; }

  stopAll(fade = 0.05) { for (const v of this.voices) v.stop(fade); }
}
