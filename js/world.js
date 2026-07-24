// =============================================================================
//  World — loads the TestWorld.glb level, adds it to the scene, and collects
//  its meshes so the camera rig can raycast against them (wall collision).
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const _raycaster = new THREE.Raycaster();

// Cast a ray against a set of meshes (world geometry). Returns the nearest
// hit ({ point, distance, ... }) or null. Used both to drop Mario onto the
// floor and to keep the camera from poking through walls.
export function raycastWorld(meshes, origin, direction, far = Infinity) {
  _raycaster.set(origin, direction);
  _raycaster.far = far;
  _raycaster.near = 0.001;
  const hits = _raycaster.intersectObjects(meshes, false);
  return hits.length ? hits[0] : null;
}

export function loadWorld(scene, url = '/assets/models/worlds/TestWorld.glb') {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        const meshes = [];
        root.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            meshes.push(obj);
          }
        });
        scene.add(root);

        const bounds = new THREE.Box3().setFromObject(root);
        resolve({ root, meshes, bounds });
      },
      undefined,
      (err) => reject(err),
    );
  });
}
