// =============================================================================
//  Input — drag-to-orbit + wheel-to-zoom mouse controls (no pointer lock,
//  no keyboard movement — there's no player physics yet, just a camera).
// =============================================================================
export class Input {
  constructor(domElement) {
    this.dom = domElement;
    this.dragging = false;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelDelta = 0;

    domElement.addEventListener('mousedown', (e) => {
      this.dragging = true;
    });
    window.addEventListener('mouseup', () => { this.dragging = false; });
    window.addEventListener('mouseleave', () => { this.dragging = false; });

    domElement.addEventListener('mousemove', (e) => {
      if (!this.dragging) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });

    domElement.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheelDelta += e.deltaY;
    }, { passive: false });

    // avoid the native drag-ghost / text-selection cursor while orbiting
    domElement.addEventListener('dragstart', (e) => e.preventDefault());
    domElement.style.cursor = 'grab';
    domElement.addEventListener('mousedown', () => { domElement.style.cursor = 'grabbing'; });
    window.addEventListener('mouseup', () => { domElement.style.cursor = 'grab'; });
  }

  // call at end of frame
  endFrame() { this.mouseDX = 0; this.mouseDY = 0; this.wheelDelta = 0; }
}
