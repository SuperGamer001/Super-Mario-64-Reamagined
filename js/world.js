// =============================================================================
//  World — loads the level .glb, adds it to the scene, and feeds every mesh
//  into the CollisionWorld. Any future course goes through this same path.
// =============================================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CollisionWorld } from './collision.js';

const loader = new GLTFLoader();

export function loadWorld(scene, url = '/assets/models/worlds/TestWorld.glb') {
  return new Promise((resolve, reject) => {
    loader.load(url, (gltf) => {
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

      const collision = new CollisionWorld();
      for (const mesh of meshes) collision.addMesh(mesh);
      collision.build();

      const bounds = new THREE.Box3().setFromObject(root);
      resolve({ root, meshes, bounds, collision });
    }, undefined, reject);
  });
}
