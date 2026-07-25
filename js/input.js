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
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.pressedThisFrame.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());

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

  // call at end of frame
  endFrame() {
    this.pressedThisFrame.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;
  }
}
