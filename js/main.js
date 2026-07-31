// =============================================================================
//  main.js — boot: renderer, scene, lights, load Mario + the test world,
//  then run the fixed-order game loop.
//
//  Loop order matters: input -> player simulation -> visual rig -> animation
//  -> camera. The camera reads the player's *final* position each frame, so it
//  never lags a frame behind him.
// =============================================================================
import * as THREE from 'three';
import { loadWorld } from './world.js';
import { loadMario } from './mario.js';
import { Input } from './input.js';
import { CameraRig } from './camera.js';
import { Player } from './player.js';
import { Animator } from './animation.js';
import { AudioEngine } from './audio.js';
import { SoundDirector, MUSIC } from './sfx.js';
import { Pickups } from './pickups.js';
import { StarShow } from './starshow.js';
import { AUDIO, CAMERA } from './config.js';

const app = document.getElementById('app');
const loading = document.getElementById('loading');
const overlay = document.getElementById('overlay');
const hudDebug = document.getElementById('hud-debug');
const hudState = document.getElementById('hud-state');
const hudSub = document.getElementById('hud-sub');

// The player's visible tally. Nothing collects any of these yet — this is the
// counter the pickups will drive, kept in one place so they only have to write
// to it. Values are pushed to the DOM only when they actually change.
export const STATS = { lives: 4, coins: 0, stars: 0 };
const hudFields = {
  lives: document.getElementById('hud-lives'),
  coins: document.getElementById('hud-coins'),
  stars: document.getElementById('hud-stars'),
};
const hudShown = { lives: null, coins: null, stars: null };
function refreshStats() {
  for (const key in hudShown) {
    if (hudShown[key] === STATS[key]) continue;
    hudShown[key] = STATS[key];
    hudFields[key].textContent = STATS[key];
  }
}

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

  const input = new Input(renderer.domElement);
  const player = new Player(world.collision);
  const animator = new Animator(mario);
  const rig = new CameraRig(camera, world.collision, mario.height);

  // spawn him on the floor under the middle of the level
  const center = world.bounds.getCenter(new THREE.Vector3());
  player.spawn(center.x, center.z, world.bounds.max.y + 5);
  player.applyTo(mario, 1);
  rig.yaw = Math.PI * 0.25;
  rig.update(0, { mouseDX: 0, mouseDY: 0, wheelDelta: 0 }, player.pos);

  // --- audio ---------------------------------------------------------------
  const audio = new AudioEngine({
    masterVolume: AUDIO.masterVolume,
    musicVolume: AUDIO.musicVolume,
    sfxVolume: AUDIO.sfxVolume,
  });
  audio.updateListener(camera);
  const sfx = new SoundDirector(audio, mario);
  // Mario's own sounds are small and load fast; the 5MB track decodes in the
  // background. Booting the game must not wait on either, and the context
  // stays suspended until the click below anyway.
  sfx.load().catch((err) => console.warn('sfx failed to load:', err));
  audio.load('music.course', MUSIC['music.course'])
    .then(() => audio.playMusic('music.course', {
      volume: AUDIO.music.volume,
      filter: AUDIO.music.filter,
      pitch: AUDIO.music.pitch,
    }))
    .catch((err) => console.warn('music failed to load:', err));
  // The fanfare is small; it just needs to be decoded before the first Star.
  audio.load('music.starFanfare', MUSIC['music.starFanfare'])
    .catch((err) => console.warn('star fanfare failed to load:', err));

  // --- collectables ---------------------------------------------------------
  const pickups = new Pickups(scene, world.collision).scatter(world.bounds);
  const starShow = new StarShow({
    audio, player, stats: STATS,
    card: document.getElementById('star-card'),
    cardText: document.getElementById('star-card-text'),
  });

  // --- pointer lock --------------------------------------------------------
  overlay.addEventListener('click', () => {
    input.requestLock();
    audio.resume();   // the click is the user gesture that unblocks playback
  });
  document.addEventListener('pointerlockchange', () => {
    overlay.classList.toggle('hidden', document.pointerLockElement === renderer.domElement);
  });

  loading.classList.add('hidden');
  window.__wonderWorld = {
    scene, camera, renderer, world, mario, player, rig, animator,
    audio, sfx, pickups, starShow, stats: STATS, THREE,
  };

  let debugShown = false;   // F3
  let clock = 0;            // total elapsed, for the pickups' spin and bob
  let shotPhase = '';       // last dance phase the camera was aimed for
  let last = performance.now();
  function frame(now) {
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 1 / 30);   // clamp hitches so physics stays stable
    clock += dt;

    player.update(dt, input, rig.yaw);
    player.applyTo(mario, dt);
    animator.update(dt, player);
    // after the animator: footstep detection reads the posed foot bones
    sfx.update(dt, player);

    // --- collectables -------------------------------------------------------
    const got = pickups.update(dt, player, clock);
    if (got) {
      if (got.coins) {
        STATS.coins += got.coins;
        sfx.coin();
      }
      if (got.star) {
        STATS.stars += 1;
        sfx.star();
        starShow.start();   // ducks the music, cues the fanfare, queues the dance
      }
    }
    starShow.update(dt);

    // --- the Star shot ------------------------------------------------------
    // Setting yaw to his FACING puts the camera in front of him: the rig sits
    // at target + dir*distance with dir = (sin yaw, _, cos yaw), and normal
    // play has facing = yaw + PI (camera behind him), so matching the two
    // swings it round to look him in the face.
    //
    // Re-aimed on each phase change: it turns while he spins, then pushes in
    // the moment he drops onto the knee.
    const phase = player.dancePhase;
    if (phase !== shotPhase) {
      if (phase === 'spin') rig.frame(player.facing, 1);
      else if (phase === 'pose') rig.frame(player.facing, CAMERA.shotZoom);
      else rig.release();
      shotPhase = phase;
    }

    rig.update(dt, input, player.pos);
    // mic to the camera, and drag any following voices along with Mario
    audio.update(dt, camera);

    refreshStats();

    // F3 toggles the state readout. Only formatted while it is up — building
    // those strings every frame for a hidden element is pure waste.
    if (input.debugPressed) {
      debugShown = !debugShown;
      hudDebug.classList.toggle('hidden', !debugShown);
    }
    if (debugShown) {
      hudState.textContent = player.state;
      hudSub.textContent =
        `speed ${player.speed.toFixed(1)}   ` +
        `grounded ${player.grounded ? 'yes' : 'no'}   ` +
        `slope n.y ${player.groundNormal.y.toFixed(2)}   ` +
        `jump ${player.jumpChain}   combo ${player.comboStep}`;
    }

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
