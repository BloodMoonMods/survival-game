// Last Rot - a 3D survival game (Three.js running inside Electron).
import * as THREE from 'three';

// ---------- Constants ----------
const SEED = 1337;
const WORLD_HALF = 90;          // world spans -90..90 on X and Z
const DAY_LENGTH = 420;         // seconds per full day/night cycle
const EYE = 1.7;                // camera height above feet
const SPAWN = { x: 0, z: 0 };
const POND = { x: 34, z: -26, r: 13 };
const WATER_Y = -3;
const MAX_ROTTERS = 10;
const MAX_FIRES = 5;
const SAVE_KEY = 'last-rot-save';

const RECIPES = [
  { id: 'axe', name: 'Axe', cost: { wood: 3 }, desc: 'Chops trees 3x faster' },
  { id: 'pickaxe', name: 'Pickaxe', cost: { wood: 3, stone: 2 }, desc: 'Needed to break rocks' },
  { id: 'campfire', name: 'Campfire', cost: { wood: 5, stone: 2 }, desc: 'Warmth; drives rotters away' },
];

// ---------- Deterministic helpers ----------
function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, z) {
  const h = Math.sin(x * 127.1 + z * 311.7 + SEED) * 43758.5453;
  return h - Math.floor(h);
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Terrain height at (x, z). The pond is a basin blended toward a floor at y = -6.
function groundY(x, z) {
  const h = vnoise(x * 0.03, z * 0.03) * 14 + vnoise(x * 0.11, z * 0.11) * 3.5 - 2;
  const t = clamp(1 - Math.hypot(x - POND.x, z - POND.z) / POND.r, 0, 1);
  const s = t * t * (3 - 2 * t);
  return h * (1 - s) + -6 * s;
}

// ---------- Renderer, scene, lights ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const DAY_SKY = new THREE.Color('#8cbfe6');
const NIGHT_SKY = new THREE.Color('#0a0f22');
const skyColor = DAY_SKY.clone();
scene.background = skyColor;
scene.fog = new THREE.Fog(skyColor.clone(), 35, 120);

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 300);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x3a2e1f, 0.5);
const sun = new THREE.DirectionalLight(0xfff0d0, 1.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, near: 1, far: 220 });
sun.shadow.camera.updateProjectionMatrix();
scene.add(hemi, sun, sun.target);

// ---------- Terrain and water ----------
function buildTerrain() {
  const seg = 140;
  const geo = new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const grass = new THREE.Color('#4f7d3a');
  const dry = new THREE.Color('#8a8f4a');
  const sand = new THREE.Color('#b9a46e');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = groundY(x, z);
    pos.setY(i, y);
    if (y < WATER_Y + 0.5) c.copy(sand);
    else c.copy(grass).lerp(dry, vnoise(x * 0.07 + 100, z * 0.07));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.receiveShadow = true;
  return mesh;
}
scene.add(buildTerrain());

const waterGeo = new THREE.CircleGeometry(POND.r * 0.8, 40);
waterGeo.rotateX(-Math.PI / 2);
const water = new THREE.Mesh(waterGeo, new THREE.MeshLambertMaterial({ color: '#2b6fa8', transparent: true, opacity: 0.8 }));
water.position.set(POND.x, WATER_Y, POND.z);
scene.add(water);

// ---------- Resources (trees, rocks, berry bushes) ----------
const resources = []; // { id, type, x, z, r, hp, alive, obj, shake, regrowAt }
const solids = [];    // circles the player can't walk through

function makeTree(g) {
  const grp = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 3, 6), new THREE.MeshLambertMaterial({ color: '#6b4a2b' }));
  trunk.position.y = 1.5;
  const leaves = new THREE.Mesh(new THREE.ConeGeometry(1.7, 4, 7), new THREE.MeshLambertMaterial({ color: '#2f6b35' }));
  leaves.position.y = 4.6;
  trunk.castShadow = leaves.castShadow = true;
  grp.add(trunk, leaves);
  grp.position.y = g;
  return grp;
}
function makeRock(g, r) {
  const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(1.1 * (0.8 + r() * 0.5)), new THREE.MeshLambertMaterial({ color: '#7d7f86', flatShading: true }));
  mesh.position.y = g + 0.4;
  mesh.rotation.set(r() * 3, r() * 3, r() * 3);
  mesh.castShadow = true;
  return mesh;
}
function makeBush(g) {
  const grp = new THREE.Group();
  const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), new THREE.MeshLambertMaterial({ color: '#2d5a2a' }));
  leaves.position.y = 0.6;
  grp.add(leaves);
  const berryMat = new THREE.MeshLambertMaterial({ color: '#c8283c' });
  for (let i = 0; i < 6; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 4), berryMat);
    const a = (i / 6) * Math.PI * 2;
    b.position.set(Math.cos(a) * 0.7, 0.7 + (i % 2) * 0.25, Math.sin(a) * 0.7);
    grp.add(b);
  }
  grp.position.y = g;
  return grp;
}

function spawnWorld() {
  const r = mulberry(SEED);
  for (let i = 0; i < 300; i++) {
    const x = (r() * 2 - 1) * WORLD_HALF * 0.92;
    const z = (r() * 2 - 1) * WORLD_HALF * 0.92;
    const g = groundY(x, z);
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7) continue;
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 2) continue;
    if (g < WATER_Y + 0.5) continue;
    const roll = r();
    const type = roll < 0.5 ? 'tree' : roll < 0.8 ? 'rock' : 'bush';
    const obj = type === 'tree' ? makeTree(g) : type === 'rock' ? makeRock(g, r) : makeBush(g);
    const res = { id: resources.length, type, x, z, r: type === 'tree' ? 0.6 : type === 'rock' ? 0.9 : 0,
      hp: type === 'tree' ? 5 : type === 'rock' ? 4 : 1, alive: true, obj, shake: 0, regrowAt: 0 };
    scene.add(obj);
    resources.push(res);
    if (res.r > 0) solids.push({ x, z, r: res.r });
  }
  // Pond itself is solid.
  solids.push({ x: POND.x, z: POND.z, r: POND.r * 0.8 });
}

// ---------- Campfires ----------
const fires = []; // { x, z, obj, light, flame }
function buildFire(x, z) {
  const grp = new THREE.Group();
  const logMat = new THREE.MeshLambertMaterial({ color: '#5a3b22' });
  for (let i = 0; i < 4; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.2, 5), logMat);
    log.rotation.set(Math.PI / 2, 0, (i / 4) * Math.PI);
    log.position.y = 0.1;
    grp.add(log);
  }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.9, 6),
    new THREE.MeshBasicMaterial({ color: '#ff8a2a' }));
  flame.position.y = 0.6;
  grp.add(flame);
  const light = new THREE.PointLight(0xff8a2a, 1.6, 14, 1.5);
  light.position.y = 1.2;
  grp.add(light);
  grp.position.set(x, groundY(x, z), z);
  scene.add(grp);
  const fire = { x, z, obj: grp, light, flame };
  fires.push(fire);
  return fire;
}
function clearFires() {
  for (const f of fires) scene.remove(f.obj);
  fires.length = 0;
}

// ---------- Player ----------
const keys = {};
const player = { x: SPAWN.x, y: 0, z: SPAWN.z, vy: 0, yaw: 0, pitch: 0, onGround: true };
let attackCool = 0;

function movePlayer(dt) {
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  const speed = sprint ? 6.5 : 4.2;
  let mx = 0, mz = 0;
  if (keys.KeyW) mz -= 1;
  if (keys.KeyS) mz += 1;
  if (keys.KeyA) mx -= 1;
  if (keys.KeyD) mx += 1;
  if (mx || mz) {
    const len = Math.hypot(mx, mz);
    mx /= len; mz /= len;
    const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
    const wx = mx * c + mz * s;
    const wz = -mx * s + mz * c;
    player.x += wx * speed * dt;
    player.z += wz * speed * dt;
  }
  // Keep out of trees, rocks and the pond.
  for (const so of solids) {
    const dx = player.x - so.x, dz = player.z - so.z;
    const d = Math.hypot(dx, dz);
    const min = so.r + 0.45;
    if (d < min && d > 0.0001) {
      player.x = so.x + (dx / d) * min;
      player.z = so.z + (dz / d) * min;
    }
  }
  player.x = clamp(player.x, -WORLD_HALF + 2, WORLD_HALF - 2);
  player.z = clamp(player.z, -WORLD_HALF + 2, WORLD_HALF - 2);

  if (keys.Space && player.onGround) {
    player.vy = 6.5;
    player.onGround = false;
  }
  player.vy -= 18 * dt;
  player.y += player.vy * dt;
  const g = groundY(player.x, player.z);
  if (player.y <= g) {
    player.y = g;
    player.vy = 0;
    player.onGround = true;
  }
  return !!sprint;
}

function forward() {
  return { x: -Math.sin(player.yaw), z: -Math.cos(player.yaw) };
}

// ---------- Game state ----------
function freshState() {
  return {
    time: 0, health: 100, hunger: 100, thirst: 100, hotbar: 0,
    inv: { wood: 0, stone: 0, berries: 0, axe: 0, pickaxe: 0, campfire: 0 },
    fires: [], harvested: [],
  };
}
let state = freshState();
let mode = 'menu'; // menu | play | paused | craft | dead
let autosaveTimer = 0;

// ---------- Rotters (night enemies) ----------
const rotters = []; // { obj, arms, x, z, hp, cool, phase }
const rotterMat = new THREE.MeshLambertMaterial({ color: '#5b7a4a' });
const headMat = new THREE.MeshLambertMaterial({ color: '#a8b58a' });
const armMat = new THREE.MeshLambertMaterial({ color: '#4a6239' });

function makeRotter() {
  const grp = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.4), rotterMat);
  body.position.y = 1.2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), headMat);
  head.position.y = 2.0;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.8, 0.16), armMat);
  armL.position.set(-0.4, 1.3, 0.25);
  const armR = armL.clone();
  armR.position.x = 0.4;
  body.castShadow = head.castShadow = true;
  grp.add(body, head, armL, armR);
  return { grp, arms: [armL, armR] };
}

function spawnRotter() {
  const a = Math.random() * Math.PI * 2;
  const d = 28 + Math.random() * 10;
  const x = clamp(player.x + Math.cos(a) * d, -WORLD_HALF + 2, WORLD_HALF - 2);
  const z = clamp(player.z + Math.sin(a) * d, -WORLD_HALF + 2, WORLD_HALF - 2);
  const { grp, arms } = makeRotter();
  grp.position.set(x, groundY(x, z), z);
  scene.add(grp);
  rotters.push({ obj: grp, arms, x, z, hp: 20, cool: 0, phase: Math.random() * 6 });
}
function clearRotters() {
  for (const r of rotters) scene.remove(r.obj);
  rotters.length = 0;
}

let spawnTimer = 0;
function updateRotters(dt, daylight) {
  const night = daylight < -0.05;
  if (night && rotters.length < MAX_ROTTERS) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnRotter();
      spawnTimer = 3 + Math.random() * 3;
    }
  }
  for (let i = rotters.length - 1; i >= 0; i--) {
    const r = rotters[i];
    const dx = player.x - r.x, dz = player.z - r.z;
    const d = Math.hypot(dx, dz);
    if (d > 90) { scene.remove(r.obj); rotters.splice(i, 1); continue; }

    if (d > 1.2) {
      r.x += (dx / d) * 2.3 * dt;
      r.z += (dz / d) * 2.3 * dt;
    }
    r.obj.position.set(r.x, groundY(r.x, r.z), r.z);
    r.obj.rotation.y = Math.atan2(dx, dz);
    r.phase += dt * 6;
    r.arms[0].rotation.x = Math.sin(r.phase) * 0.6;
    r.arms[1].rotation.x = -Math.sin(r.phase) * 0.6;

    r.cool -= dt;
    if (d < 1.5 && r.cool <= 0) {
      r.cool = 1.2;
      damagePlayer(10);
    }
    // Campfires burn rotters that wander too close.
    for (const f of fires) {
      if (Math.hypot(r.x - f.x, r.z - f.z) < 6) r.hp -= 4 * dt;
    }
    if (r.hp <= 0) {
      scene.remove(r.obj);
      rotters.splice(i, 1);
      msg('Rotter destroyed');
    }
  }
}

function damagePlayer(amount) {
  if (mode !== 'play') return;
  state.health -= amount;
  const flash = document.getElementById('flash');
  flash.style.opacity = '1';
  setTimeout(() => { flash.style.opacity = '0'; }, 120);
}

// ---------- Combat and harvesting ----------
function attack() {
  if (attackCool > 0) return;
  attackCool = 0.45;
  const tool = state.hotbar;                 // 0 hands, 1 axe, 2 pickaxe
  const f = forward();
  let best = null, bestDist = Infinity;

  for (const r of rotters) {
    const dx = r.x - player.x, dz = r.z - player.z;
    const d = Math.hypot(dx, dz);
    if (d > 3 || d < 0.01) continue;
    if ((dx * f.x + dz * f.z) / d < 0.7) continue;
    if (d < bestDist) { bestDist = d; best = { kind: 'rotter', ref: r }; }
  }
  for (const res of resources) {
    if (!res.alive) continue;
    const dx = res.x - player.x, dz = res.z - player.z;
    const d = Math.hypot(dx, dz);
    if (d > 3 + res.r || d < 0.01) continue;
    if ((dx * f.x + dz * f.z) / d < 0.6) continue;
    if (d < bestDist) { bestDist = d; best = { kind: 'res', ref: res }; }
  }
  if (!best) return;

  if (best.kind === 'rotter') {
    const dmg = tool === 1 ? 8 : tool === 2 ? 6 : 4;
    best.ref.hp -= dmg;
    return;
  }
  const res = best.ref;
  if (res.type === 'rock') {
    if (!state.inv.pickaxe || tool !== 2) { msg('You need a pickaxe for rock.'); return; }
    res.hp -= 3;
  } else if (res.type === 'tree') {
    res.hp -= tool === 1 ? 3 : 1;
  } else {
    res.hp -= 1;
  }
  res.shake = 0.15;
  if (res.hp <= 0) harvest(res);
}

function harvest(res) {
  res.alive = false;
  res.obj.visible = false;
  if (res.type === 'tree') { state.inv.wood += 3; msg('+3 wood'); state.harvested.push(res.id); }
  if (res.type === 'rock') { state.inv.stone += 2; msg('+2 stone'); state.harvested.push(res.id); }
  if (res.type === 'bush') { state.inv.berries += 2; msg('+2 berries'); res.regrowAt = state.time + 150; }
  if (res.r > 0) {
    const i = solids.findIndex(s => s.x === res.x && s.z === res.z);
    if (i >= 0) solids.splice(i, 1);
  }
}

// Bushes regrow after a while; trees and rocks stay gone.
function updateResources(dt) {
  for (const res of resources) {
    if (res.shake > 0) {
      res.shake -= dt;
      res.obj.rotation.z = Math.sin(res.shake * 60) * 0.05;
      if (res.shake <= 0) res.obj.rotation.z = 0;
    }
    if (res.type === 'bush' && !res.alive && state.time >= res.regrowAt) {
      res.alive = true;
      res.hp = 1;
      res.obj.visible = true;
    }
  }
}

// ---------- Actions ----------
function placeFire() {
  if (state.inv.campfire <= 0) { msg('Craft a campfire first (E)'); return; }
  if (fires.length >= MAX_FIRES) { msg('Too many campfires'); return; }
  const f = forward();
  const x = player.x + f.x * 2.2, z = player.z + f.z * 2.2;
  buildFire(x, z);
  state.inv.campfire--;
  msg('Campfire placed');
}

function interact() {
  if (Math.hypot(player.x - POND.x, player.z - POND.z) < POND.r + 2) {
    state.thirst = Math.min(100, state.thirst + 40);
    msg('You drink from the pond.');
    return;
  }
  if (state.inv.berries > 0) {
    state.inv.berries--;
    state.hunger = Math.min(100, state.hunger + 25);
    msg('You eat a berry.');
    return;
  }
  msg('Nothing to use here.');
}

function craft(id) {
  const recipe = RECIPES.find(r => r.id === id);
  if (!recipe || !canCraft(recipe)) return;
  for (const [item, n] of Object.entries(recipe.cost)) state.inv[item] -= n;
  state.inv[id] = (state.inv[id] || 0) + 1;
  msg(`Crafted ${recipe.name}`);
  if (id === 'axe' || id === 'pickaxe') state.inv[id] = Math.min(state.inv[id], 1);
  renderRecipes();
  updateHud();
}

function canCraft(recipe) {
  if ((recipe.id === 'axe' || recipe.id === 'pickaxe') && state.inv[recipe.id] > 0) return false;
  return Object.entries(recipe.cost).every(([item, n]) => state.inv[item] >= n);
}

// ---------- HUD and messages ----------
let msgTimer = 0;
function msg(text) {
  const el = document.getElementById('msg');
  el.textContent = text;
  el.style.opacity = '1';
  msgTimer = 2.5;
}

function updateHud() {
  const hud = document.getElementById('hud');
  hud.classList.toggle('hidden', mode === 'menu');
  if (mode === 'menu') return;
  const pct = (v) => clamp(v, 0, 100) + '%';
  document.getElementById('fill-health').style.width = pct(state.health);
  document.getElementById('fill-hunger').style.width = pct(state.hunger);
  document.getElementById('fill-thirst').style.width = pct(state.thirst);
  const i = state.inv;
  document.getElementById('inv').innerHTML =
    `Wood: ${i.wood}<br>Stone: ${i.stone}<br>Berries: ${i.berries}<br>Campfires: ${i.campfire}`;
  const hour = ((state.time / DAY_LENGTH) * 24 + 6) % 24;
  const hh = String(Math.floor(hour)).padStart(2, '0');
  const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
  const isNight = Math.sin((state.time / DAY_LENGTH) * Math.PI * 2) < -0.05;
  document.getElementById('clock').textContent =
    `Day ${Math.floor(state.time / DAY_LENGTH) + 1} · ${hh}:${mm} ${isNight ? '(night)' : ''}`;
  document.querySelectorAll('.slot').forEach((el) => {
    const slot = Number(el.dataset.slot);
    const owned = slot === 0 || (slot === 1 && i.axe > 0) || (slot === 2 && i.pickaxe > 0);
    el.classList.toggle('locked', !owned);
    el.classList.toggle('active', slot === state.hotbar);
  });
}

function renderRecipes() {
  const box = document.getElementById('recipes');
  box.innerHTML = '';
  for (const r of RECIPES) {
    const btn = document.createElement('button');
    btn.className = 'recipe';
    const cost = Object.entries(r.cost).map(([k, v]) => `${v} ${k}`).join(', ');
    btn.innerHTML = `<span>${r.name}<small>${r.desc}</small></span><span>${cost}</span>`;
    btn.disabled = !canCraft(r);
    btn.onclick = () => craft(r.id);
    box.appendChild(btn);
  }
}

// ---------- Screens ----------
function show(id) {
  for (const el of ['menu', 'pause', 'craft', 'dead']) {
    document.getElementById(el).classList.toggle('hidden', el !== id);
  }
}
function lockPointer() {
  renderer.domElement.requestPointerLock();
}

function startNewGame() {
  state = freshState();
  resetWorldObjects();
  player.x = SPAWN.x; player.z = SPAWN.z;
  player.y = groundY(SPAWN.x, SPAWN.z); player.vy = 0; player.yaw = 0; player.pitch = 0;
  enterPlay();
}
function continueGame() {
  const data = loadGame();
  if (!data) return;
  state = freshState();
  Object.assign(state, {
    time: data.time, health: data.health, hunger: data.hunger, thirst: data.thirst,
    hotbar: data.hotbar || 0, inv: { ...state.inv, ...data.inv }, harvested: data.harvested || [],
  });
  resetWorldObjects();
  for (const f of data.fires || []) buildFire(f.x, f.z);
  state.fires = fires;
  player.x = data.pos[0]; player.z = data.pos[2];
  player.y = groundY(player.x, player.z); player.vy = 0;
  player.yaw = data.yaw || 0; player.pitch = 0;
  enterPlay();
}
function enterPlay() {
  mode = 'play';
  show(null);
  document.getElementById('hud').classList.remove('hidden');
  renderRecipes();
  lockPointer();
}
function resetWorldObjects() {
  clearFires();
  clearRotters();
  spawnTimer = 0;
  for (const res of resources) {
    res.alive = true; res.hp = res.type === 'tree' ? 5 : res.type === 'rock' ? 4 : 1;
    res.obj.visible = true; res.obj.rotation.z = 0;
  }
  // Re-add solids for trees and rocks, and drop the ones that were harvested.
  solids.length = 0;
  for (const res of resources) {
    if (res.r > 0) solids.push({ x: res.x, z: res.z, r: res.r });
  }
  solids.push({ x: POND.x, z: POND.z, r: POND.r * 0.8 });
  for (const id of state.harvested) {
    const res = resources[id];
    if (!res) continue;
    res.alive = false;
    res.obj.visible = false;
    const i = solids.findIndex(s => s.x === res.x && s.z === res.z);
    if (i >= 0) solids.splice(i, 1);
  }
}

// ---------- Save / load ----------
function saveGame() {
  if (mode === 'menu') return;
  const data = {
    v: 1,
    time: state.time, health: state.health, hunger: state.hunger, thirst: state.thirst,
    hotbar: state.hotbar, inv: state.inv, harvested: state.harvested,
    fires: fires.map(f => ({ x: f.x, z: f.z })),
    pos: [player.x, player.y, player.z], yaw: player.yaw,
  };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch (e) { /* storage unavailable */ }
}
function loadGame() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

// ---------- Input ----------
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  if (mode === 'play') {
    if (e.code === 'Digit1') state.hotbar = 0;
    if (e.code === 'Digit2' && state.inv.axe) state.hotbar = 1;
    if (e.code === 'Digit3' && state.inv.pickaxe) state.hotbar = 2;
    if (e.code === 'KeyF') interact();
    if (e.code === 'KeyE') openCraft();
    updateHud();
  } else if (mode === 'craft' && (e.code === 'KeyE' || e.code === 'Escape')) {
    closeCraft();
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

document.addEventListener('mousemove', (e) => {
  if (mode !== 'play' || document.pointerLockElement !== renderer.domElement) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch = clamp(player.pitch - e.movementY * 0.0022, -1.5, 1.5);
});
renderer.domElement.addEventListener('mousedown', (e) => {
  if (mode !== 'play') return;
  if (document.pointerLockElement !== renderer.domElement) { lockPointer(); return; }
  if (e.button === 0) attack();
  if (e.button === 2) placeFire();
});
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && mode === 'play') {
    mode = 'paused';
    saveGame();
    show('pause');
  }
});

function openCraft() {
  mode = 'craft';
  document.exitPointerLock();
  renderRecipes();
  show('craft');
}
function closeCraft() {
  mode = 'play';
  show(null);
  lockPointer();
}

function die() {
  mode = 'dead';
  document.exitPointerLock();
  show('dead');
}
function respawn() {
  state.health = 100; state.hunger = 60; state.thirst = 60;
  player.x = SPAWN.x; player.z = SPAWN.z;
  player.y = groundY(SPAWN.x, SPAWN.z); player.vy = 0;
  clearRotters();
  enterPlay();
}

// Menu buttons
const continueBtn = document.getElementById('btn-continue');
function refreshMenu() {
  continueBtn.disabled = !loadGame();
}
document.getElementById('btn-new').onclick = () => startNewGame();
continueBtn.onclick = () => continueGame();
document.getElementById('btn-quit').onclick = () => window.close();
document.getElementById('btn-quit2').onclick = () => window.close();
document.getElementById('btn-resume').onclick = () => { mode = 'play'; show(null); lockPointer(); };
document.getElementById('btn-save-menu').onclick = () => {
  saveGame();
  mode = 'menu';
  show('menu');
  refreshMenu();
};
document.getElementById('btn-craft-close').onclick = () => closeCraft();
document.getElementById('btn-respawn').onclick = () => respawn();

// ---------- Main loop ----------
function update(dt) {
  state.time += dt;
  const phase = (state.time / DAY_LENGTH) * Math.PI * 2;
  const daylight = Math.sin(phase);

  // Sky, fog and lighting follow the sun.
  const k = clamp((daylight + 0.15) / 0.35, 0, 1);
  skyColor.copy(NIGHT_SKY).lerp(DAY_SKY, k);
  scene.fog.color.copy(skyColor);
  sun.intensity = Math.max(0, daylight) * 1.2;
  hemi.intensity = 0.3 + Math.max(0, daylight) * 0.5;
  const sunDir = new THREE.Vector3(Math.cos(phase), Math.max(0.15, Math.sin(phase)), 0.35).normalize();
  sun.position.set(player.x + sunDir.x * 80, sunDir.y * 80, player.z + sunDir.z * 80);
  sun.target.position.set(player.x, 0, player.z);

  const sprinting = movePlayer(dt);
  attackCool -= dt;

  // Hunger and thirst drain (faster while sprinting). Starving hurts.
  const mult = sprinting ? 1.5 : 1;
  state.hunger = clamp(state.hunger - 0.08 * mult * dt, 0, 100);
  state.thirst = clamp(state.thirst - 0.12 * mult * dt, 0, 100);
  if (state.hunger <= 0 || state.thirst <= 0) {
    state.health -= 1.5 * dt;
  } else if (state.hunger > 40 && state.thirst > 40) {
    state.health += 0.6 * dt;
  }
  // Campfire warmth.
  for (const f of fires) {
    if (Math.hypot(player.x - f.x, player.z - f.z) < 4) {
      state.health = Math.min(100, state.health + 2 * dt);
      break;
    }
  }
  state.health = clamp(state.health, -1, 100);

  for (const f of fires) {
    const t = performance.now() / 1000;
    f.light.intensity = 1.5 + Math.sin(t * 17 + f.x) * 0.25 + Math.sin(t * 7.3 + f.z) * 0.2;
    f.flame.scale.set(1, 0.85 + Math.sin(t * 11 + f.z) * 0.15, 1);
  }

  updateRotters(dt, daylight);
  updateResources(dt);

  if (msgTimer > 0) {
    msgTimer -= dt;
    if (msgTimer <= 0) document.getElementById('msg').style.opacity = '0';
  }

  autosaveTimer += dt;
  if (autosaveTimer > 30) { autosaveTimer = 0; saveGame(); }

  if (state.health <= 0) die();
  updateHud();
}

function placeCamera() {
  camera.position.set(player.x, player.y + EYE, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (mode === 'play') update(dt);
  placeCamera();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- Boot ----------
spawnWorld();
player.y = groundY(player.x, player.z);
refreshMenu();
show('menu');
requestAnimationFrame(frame);
