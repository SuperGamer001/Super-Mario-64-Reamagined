// =============================================================================
//  CONFIG — camera feel. No physics config yet (Mario doesn't move/fall).
// =============================================================================
export const MARIO = {
  // Mario64.glb and TestWorld.glb were exported at different unit scales
  // (raw Mario loads in at ~129 units tall — over 3x the whole world's
  // height). Rather than hand-tune a magic scale factor, normalize Mario's
  // height to this sensible human-scale figure (world units ~= meters,
  // matching the sibling hand-built test level) every time he loads.
  targetHeight: 1.6,
};

export const CAMERA = {
  sensitivity: 0.0032,   // radians per pixel of mouse drag
  zoomSpeed: 0.0018,     // distance change per wheel-delta unit
  pitchMin: -0.15,       // radians (looking up)
  pitchMax: 1.35,        // radians (looking down)
  follow: 14,            // position/lookAt smoothing rate
  wallMargin: 0.35,      // how far to pull the camera in front of a hit wall
  minDistanceFactor: 1.6, // * Mario radius — camera never gets closer than this
};
