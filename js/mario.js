// =============================================================================
//  Mario — loads Mario64.glb and exposes a clean rig for the rest of the game.
//
//  Transform hierarchy (each layer owned by exactly one system):
//
//      object   (Group)  <- physics: world position (at his FEET) + facing yaw
//        `- tilt (Group) <- animation: whole-body pitch/roll (e.g. belly slide)
//             `- model   <- the glTF scene, uniformly scaled & feet-aligned
//
//  Keeping these separate means the animator can flop him onto his belly
//  without ever disturbing the collision capsule's position or heading.
//
//  The .glb is rigged (20 joints) but ships NO animation clips, so every pose
//  is authored procedurally in animation.js against the bones collected here.
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MARIO } from './config.js';

const loader = new GLTFLoader();

// Bones animation.js is allowed to pose. Names come straight from the armature.
export const BONE_NAMES = [
  'Lower_Body', 'Upper_Body', 'Head',
  'Right_Shoulder', 'Right_Arm', 'Right_Elbo', 'Right_Wrist',
  'Left_Shoulder', 'Left_Arm', 'Left_Elbo', 'Left_Wrist',
  'Right_Hip', 'Right_Knee', 'Right_Leg', 'Right_Foot',
  'Left_Hip', 'Left_Knee', 'Left_Leg', 'Left_Foot',
];

export function loadMario(scene, url = '/assets/models/characters/Mario64.glb') {
  return new Promise((resolve, reject) => {
    loader.load(url, (gltf) => {
      const model = gltf.scene;
      model.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          // Skinned bounds are computed from the bind pose, so a heavily posed
          // frame can be culled incorrectly. Cheaper to just never cull him.
          if (obj.isSkinnedMesh) obj.frustumCulled = false;
        }
      });

      // --- normalize scale: the raw model is ~129 units tall ----------------
      model.updateMatrixWorld(true);
      const rawBox = new THREE.Box3().setFromObject(model);
      const rawHeight = rawBox.getSize(new THREE.Vector3()).y || 1;
      model.scale.setScalar(MARIO.targetHeight / rawHeight);

      // --- align his feet to y = 0 within the tilt group ---------------------
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      model.position.y -= box.min.y;
      model.rotation.y = MARIO.modelYawOffset;

      const tilt = new THREE.Group();
      tilt.add(model);
      const object = new THREE.Group();
      object.add(tilt);
      scene.add(object);

      // --- collect bones + remember their bind rotations ---------------------
      // Poses are authored as deltas from the bind pose, so animation.js never
      // has to know the armature's baked rest orientations.
      const bones = {};
      const rest = {};
      for (const name of BONE_NAMES) {
        const bone = model.getObjectByName(name);
        if (!bone) continue;
        bones[name] = bone;
        rest[name] = bone.quaternion.clone();
      }

      // Bind-pose foot height, so the animator can keep whichever foot is
      // lowest pinned to the floor and let the BODY rise and fall instead.
      object.updateMatrixWorld(true);
      const probe = new THREE.Vector3();
      let footRestY = Infinity;
      for (const name of ['Right_Foot', 'Left_Foot']) {
        if (!bones[name]) continue;
        footRestY = Math.min(footRestY, bones[name].getWorldPosition(probe).y - object.position.y);
      }
      if (!Number.isFinite(footRestY)) footRestY = 0;

      resolve({
        object, tilt, model, bones, rest,
        height: MARIO.targetHeight,
        modelBaseY: model.position.y,
        footRestY,
      });
    }, undefined, reject);
  });
}
