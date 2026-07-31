// =============================================================================
//  Input — keyboard (with edge detection) + pointer-locked mouse look.
//
//  Movement keys are exposed as an intent object (forward/right in the range
//  -1..1) so the player never touches raw key codes, and rebinding is a
//  one-line change to KEYS.
// =============================================================================

export const KEYS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  crouch: ['ShiftLeft', 'ShiftRight'],
  // Mouse buttons are fed into the same key set as synthetic 'Mouse<n>' codes,
  // so a binding can mix the two without anything downstream caring.
  attack: ['KeyE', 'Mouse0'],
  debug: ['F3'],
};

export class Input {
  constructor(domElement) {
    this.dom = domElement;
    this.down = new Set();
    this.pressedThisFrame = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
    this.locked = false;

    window.addEventListener('keydown', (e) => {
      // F3 is Firefox's quick-find; the arrows and Space scroll the page.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressedThisFrame.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());

    // --- mouse buttons, as pseudo-keys ---------------------------------------
    // Only once pointer-locked: the very click that ASKS for the lock arrives
    // before the lock exists, and counting it would throw a punch every time
    // you clicked back into the game.
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      const code = `Mouse${e.button}`;
      if (!this.down.has(code)) this.pressedThisFrame.add(code);
      this.down.add(code);
    });
    document.addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));

    // --- vanilla pointer lock ------------------------------------------------
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('wheel', (e) => {
      if (!this.locked) return;
      e.preventDefault();
      this.wheelDelta += e.deltaY;
    }, { passive: false });
  }

  requestLock() { this.dom.requestPointerLock(); }

  isDown(code) { return this.down.has(code); }
  justPressed(code) { return this.pressedThisFrame.has(code); }
  anyDown(codes) { return codes.some((c) => this.down.has(c)); }
  anyPressed(codes) { return codes.some((c) => this.pressedThisFrame.has(c)); }

  // -1..1 on each axis, in "camera space": forward is away from the camera.
  get moveForward() { return (this.anyDown(KEYS.forward) ? 1 : 0) - (this.anyDown(KEYS.back) ? 1 : 0); }
  get moveRight() { return (this.anyDown(KEYS.right) ? 1 : 0) - (this.anyDown(KEYS.left) ? 1 : 0); }

  get jumpHeld() { return this.anyDown(KEYS.jump); }
  get jumpPressed() { return this.anyPressed(KEYS.jump); }

  // Held vs pressed matters for the crouch: HELD is the stance, and the
  // PRESS is what starts a ground pound in mid-air. Reading only the held
  // state there would pound the instant he left the ground with Shift down.
  get crouchHeld() { return this.anyDown(KEYS.crouch); }
  get crouchPressed() { return this.anyPressed(KEYS.crouch); }

  get attackPressed() { return this.anyPressed(KEYS.attack); }
  get debugPressed() { return this.anyPressed(KEYS.debug); }

  // call at end of frame
  endFrame() {
    this.pressedThisFrame.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
  }
}
