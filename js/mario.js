// =============================================================================
//  Mario — loads Mario64.glb, adds it to the scene, and drops him onto the
//  world's floor with a downward raycast (so he works regardless of the
//  model's export scale/origin). No physics/movement yet — he just stands.
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { raycastWorld } from './world.js';
import { MARIO } from './config.js';

const loader = new GLTFLoader();
const DOWN = new THREE.Vector3(0, -1, 0);

// Measure the model's current world-space bounding box and derive the
// figures the camera rig / ground placement need from it.
function measure(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const height = size.y || 1;
  const radius = Math.max(size.x, size.z) * 0.5 || 0.3;
  // feetOffset: distance from the model's origin down to the bottom of its
  // bounding box, so placing `root.position.y = groundY + feetOffset` puts
  // his feet on the floor regardless of where the model's pivot is.
  const feetOffset = root.position.y - box.min.y;
  return { height, radius, feetOffset };
}

export function loadMario(scene, url = '/assets/models/characters/Mario64.glb') {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        scene.add(root);

        const raw = measure(root);
        const scale = MARIO.targetHeight / raw.height;
        root.scale.setScalar(scale);

        resolve({ root, ...measure(root) });
      },
      undefined,
      (err) => reject(err),
    );
  });
}

// Drop Mario onto the nearest floor below (x, fromY, z) using the world's
// collision meshes. Falls back to y = feetOffset (i.e. resting at world
// origin height) if no floor is found under the given point.
export function placeOnGround(mario, worldMeshes, x, z, fromY) {
  const hit = raycastWorld(worldMeshes, new THREE.Vector3(x, fromY, z), DOWN);
  const groundY = hit ? hit.point.y : 0;
  mario.root.position.set(x, groundY + mario.feetOffset, z);
  return groundY;
}
