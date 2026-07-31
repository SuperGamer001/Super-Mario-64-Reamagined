// =============================================================================
//  StarShow — the little ceremony that plays when Mario grabs a Star.
//
//  Grabbing one:  duck the course theme -> play the fanfare -> he dances the
//  moment he lands -> a card congratulates the player -> everything unwinds and
//  the theme comes back up where it left off.
//
//  The theme is ducked by ramping the MUSIC VOICE, not the music bus, so the
//  fanfare (which is also on the music bus, being a musical cue rather than an
//  effect) still comes through at full level over the top of it. Ducking the
//  bus would quietly duck the fanfare with it.
//
//  The show lasts as long as the fanfare actually is — read off the decoded
//  buffer rather than hard-coded, so replacing the file retimes the dance to
//  match it — up to a sane ceiling.
// =============================================================================
import { AUDIO } from './config.js';
import { BUS } from './audio.js';

export class StarShow {
  constructor({ audio, player, card, cardText, stats }) {
    this.audio = audio;
    this.player = player;
    this.card = card;          // the popup element
    this.cardText = cardText;  // the line inside it we rewrite per star
    this.stats = stats;

    this.time = 0;
    this.duration = 0;
    this.fanfare = null;
    this.shown = false;
  }

  get active() { return this.duration > 0; }

  // Called the frame a Star is collected.
  start() {
    // Grab another one mid-ceremony and it simply restarts, rather than
    // stacking two fanfares and two dances on top of each other.
    if (this.fanfare) this.fanfare.stop(0.2);

    const buffer = this.audio.buffers.get('music.starFanfare');
    this.duration = Math.min(buffer ? buffer.duration : AUDIO.starShowMax, AUDIO.starShowMax);
    this.time = 0;
    this.shown = false;

    this.audio.duckMusic(AUDIO.music.duckVolume, AUDIO.music.duckRamp);
    if (buffer) {
      this.fanfare = this.audio.play('music.starFanfare', {
        bus: BUS.MUSIC, position: null, volume: AUDIO.starFanfareVolume,
      });
    }
    // He finishes whatever he was in the air doing first; the player queues the
    // dance until his feet are back down.
    this.player.queueDance(this.duration);
  }

  update(dt) {
    if (!this.active) return;
    this.time += dt;

    // The card goes up when the dance actually starts, not when the Star was
    // touched — grabbing one at the top of a jump should not caption the fall.
    if (!this.shown && this.player.state === 'dance') {
      this.shown = true;
      this.cardText.textContent = this.stats.stars === 1
        ? 'You got your first Star!'
        : `You got Star ${this.stats.stars}!`;
      this.card.classList.add('show');
    }

    if (this.time < this.duration) return;
    this.finish();
  }

  finish() {
    this.duration = 0;
    this.card.classList.remove('show');
    // Fade rather than cut: if the fanfare is longer than the ceiling we
    // clamped to, stopping it dead would chop it off mid-phrase.
    if (this.fanfare) { this.fanfare.stop(0.5); this.fanfare = null; }
    this.audio.duckMusic(AUDIO.music.volume, AUDIO.music.restoreRamp);
  }
}
