// =============================================================================
//  main.js — boot: renderer, scene, lights, load Mario + the test world,
//  then run the render loop. No physics yet — this is camera + asset wiring.
// =============================================================================
import * as THREE from 'three';
import { loadWorld } from './world.js';
import { loadMario, placeOnGround } from './mario.js';
import { Input } from './input.js';
import { CameraRig } from './camera.js';

const app = document.getElementById('app');
const loading = document.getElementById('loading');

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87b7e8);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 1000);

scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x4a5a3a, 0.9));
const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
sun.position.set(18, 30, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
scene.add(sun);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

async function boot() {
  const [world, mario] = await Promise.all([loadWorld(scene), loadMario(scene)]);

  // frame the shadow camera and fog around the loaded level's actual size
  const size = world.bounds.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.z, 20);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = radius * 3;
  sun.shadow.camera.left = -radius;
  sun.shadow.camera.right = radius;
  sun.shadow.camera.top = radius;
  sun.shadow.camera.bottom = -radius;
  sun.shadow.camera.updateProjectionMatrix();
  scene.fog = new THREE.Fog(0x87b7e8, radius * 1.5, radius * 4);

  // spawn Mario under the top-center of the world, dropped to the floor
  const center = world.bounds.getCenter(new THREE.Vector3());
  const fromY = world.bounds.max.y + 5;
  placeOnGround(mario, world.meshes, center.x, center.z, fromY);

  const input = new Input(renderer.domElement);
  const rig = new CameraRig(camera, world.meshes);
  rig.focusOn(mario);
  rig.yaw = Math.PI * 0.25;
  // snap camera to its resting spot immediately so it doesn't fly in from the origin
  rig.update(0, { mouseDX: 0, mouseDY: 0, wheelDelta: 0 }, mario.root);

  loading.classList.add('hidden');

  // devtools inspection hook
  window.__wonderWorld = { scene, camera, renderer, world, mario, rig, THREE };

  let last = performance.now();
  function frame(now) {
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 1 / 30);

    rig.update(dt, input, mario.root);
    input.endFrame();

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  loading.textContent = 'Failed to load — check the console (F12).';
});
