import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import * as CANNON from 'cannon-es';
import { VTubeClient } from './vtube-client.js';

window.CANNON = CANNON;

const vts = new VTubeClient();
window.vts = vts;

const VTS_HULL_N = 24;
const HULL_LERP = 0.35;

const HIT_REACTION = {
  maxAngleX: 18,
  maxAngleY: 14,
  maxAngleZ: 10,
  minImpactVelocity: 200,
  maxImpactVelocity: 1500,
  strengthExponent: 0.85,
  punchMs: 180,
  releaseMs: 220,
  injectEveryMs: 25,
  perCubeCooldownMs: 500,
};

let hitReactionActive = false;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const loggedErrors = new Set();
function logErrorOnce(key, msg) {
  if (loggedErrors.has(key)) return;
  loggedErrors.add(key);
  console.warn('[Hit] ❌', msg);
}

async function injectParams(params) {
  if (!vts || !vts.authenticated) return;
  if (!params.length) return;
  try {
    return await vts.injectParameters(params, 'add', false);
  } catch (e) {
    logErrorOnce('inject:' + params[0].id, 'Error inyectando ' + params[0].id + ': ' + e.message);
  }
}

async function injectRamp(baseAngles, fromFactor, toFactor, durationMs) {
  const start = performance.now();
  const end = start + durationMs;
  while (performance.now() < end) {
    const t = Math.min(1, (performance.now() - start) / durationMs);
    const factor = fromFactor + (toFactor - fromFactor) * t;
    const params = baseAngles.map(a => ({ id: a.id, value: a.value * factor }));
    await injectParams(params);
    await wait(HIT_REACTION.injectEveryMs);
  }
  const finalParams = baseAngles.map(a => ({ id: a.id, value: a.value * toFactor }));
  await injectParams(finalParams);
}

function computeHitReaction(cube, impact) {
  const cubeCX = cube.x + CSSW / 2;
  const cubeCY = cube.y + CSSH / 2;
  const dx = cubeCX - vtsModel.cx;
  const dy = cubeCY - vtsModel.cy;
  const norm = 1.5;
  const nx = Math.max(-1, Math.min(1, dx / (modelHalfW_px * norm || 1)));
  const ny = Math.max(-1, Math.min(1, dy / (modelHalfH_px * norm || 1)));

  const minV = HIT_REACTION.minImpactVelocity;
  const maxV = HIT_REACTION.maxImpactVelocity;
  let t = (impact - minV) / (maxV - minV);
  t = Math.max(0, Math.min(1, t));
  const strength = Math.pow(t, HIT_REACTION.strengthExponent);

  const angleX = -nx * HIT_REACTION.maxAngleX * strength;
  const angleY =  ny * HIT_REACTION.maxAngleY * strength;
  const angleZ = -nx * HIT_REACTION.maxAngleZ * strength;

  return [
    { id: 'FaceAngleX', value: angleX },
    { id: 'FaceAngleY', value: angleY },
    { id: 'FaceAngleZ', value: angleZ },
  ];
}

async function triggerHitReaction(cube, impact) {
  if (hitReactionActive) return;
  if (!vts || !vts.authenticated) return;
  if (!cube) return;

  if (typeof impact !== 'number') {
    impact = (HIT_REACTION.minImpactVelocity + HIT_REACTION.maxImpactVelocity) / 2;
  }

  hitReactionActive = true;
  try {
    const baseAngles = computeHitReaction(cube, impact);
    await injectRamp(baseAngles, 0, 1, HIT_REACTION.punchMs);
    await injectRamp(baseAngles, 1, 0, HIT_REACTION.releaseMs);
  } finally {
    hitReactionActive = false;
  }
}
window.triggerHitReaction = triggerHitReaction;

vts.on('authenticated', async () => {
  try {
    const inputList = await vts.listInputParameters();
    const def = inputList?.defaultParameters || [];
    console.log('[VTS] Tracking params disponibles:', def.map(p => p.name).join(', '));
  } catch (e) {
    console.error('[VTS] listInputParameters falló:', e.message);
  }

  try { await vts.subscribeModelOutline(false); } catch (e) {}
  try { await vts.subscribeExpressionChanged(); } catch (e) {}
  try { await vts.subscribeHotkeyTriggered(); } catch (e) {}

  const CUBO_FILTER       = 'cubo';
  const POCION_FILTERS    = ['pocion', 'poción', 'potion'];
  const ESTRELLAS_FILTERS = ['estrellas'];
  const BITS_FILTERS      = ['moneda'];
  const GIFT_FILTERS      = ['gift'];
  let cuboExpressionActive      = false;
  let pocionExpressionActive    = false;
  let estrellasExpressionActive = false;
  let bitsExpressionActive      = false;
  let giftExpressionActive      = false;

  vts.on('Live2DCubismCoreExpressionChangedEvent', (msg) => {
    const d = msg.data || {};
    const candidates = [];
    const push = (v) => { if (v) candidates.push(String(v).toLowerCase()); };
    push(d.expressionName); push(d.expressionFile); push(d.activeExpression);
    push(d.name); push(d.file);
    [d.activeExpressions, d.expressions, d.expressionList].forEach(list => {
      if (!Array.isArray(list)) return;
      for (const it of list) {
        if (!it) continue;
        if (typeof it === 'string') push(it);
        else { push(it.name); push(it.file); }
      }
    });

    const cuboNowActive = candidates.some(s => s.includes(CUBO_FILTER));
    if (cuboNowActive && !cuboExpressionActive) {
      cuboExpressionActive = true;
      if (window.cubeManager?.launch) window.cubeManager.launch();
    } else if (!cuboNowActive) {
      cuboExpressionActive = false;
    }

    const pocionNowActive = candidates.some(s =>
      POCION_FILTERS.some(f => s.includes(f))
    );
    if (pocionNowActive && !pocionExpressionActive) {
      pocionExpressionActive = true;
      if (window.lanzarPocion) window.lanzarPocion();
    } else if (!pocionNowActive) {
      pocionExpressionActive = false;
    }

    const estrellasNowActive = candidates.some(s =>
      ESTRELLAS_FILTERS.some(f => s.includes(f))
    );
    if (estrellasNowActive && !estrellasExpressionActive) {
      estrellasExpressionActive = true;
      if (window.lanzarEstrellaVTS) window.lanzarEstrellaVTS(false);
    } else if (!estrellasNowActive) {
      estrellasExpressionActive = false;
    }

    const bitsNowActive = candidates.some(s =>
      BITS_FILTERS.some(f => s.includes(f))
    );
    if (bitsNowActive && !bitsExpressionActive) {
      bitsExpressionActive = true;
      if (window.lanzarMonedaVTS) window.lanzarMonedaVTS();
    } else if (!bitsNowActive) {
      bitsExpressionActive = false;
    }
        const giftNowActive = candidates.some(s =>
      GIFT_FILTERS.some(f => s.includes(f))
    );
    if (giftNowActive && !giftExpressionActive) {
      giftExpressionActive = true;
      if (window.lanzarGiftVTS) window.lanzarGiftVTS();
    } else if (!giftNowActive) {
      giftExpressionActive = false;
    }
  });
  

  vts.on('HotkeyTriggeredEvent', (msg) => {
    const name = String(msg.data?.hotkeyName || '').toLowerCase();
    const id   = String(msg.data?.hotkeyID   || '').toLowerCase();

    if ((name.includes(CUBO_FILTER) || id.includes(CUBO_FILTER)) && window.cubeManager?.launch) {
      window.cubeManager.launch();
    }

    if (POCION_FILTERS.some(f => name.includes(f) || id.includes(f))) {
      if (window.lanzarPocion) window.lanzarPocion();
    }

    if (ESTRELLAS_FILTERS.some(f => name.includes(f) || id.includes(f))) {
      if (window.lanzarEstrellaVTS) window.lanzarEstrellaVTS(false);
    }

    if (BITS_FILTERS.some(f => name.includes(f) || id.includes(f))) {
      if (window.lanzarMonedaVTS) window.lanzarMonedaVTS();
    }
        if (GIFT_FILTERS.some(f => name.includes(f) || id.includes(f))) {
      if (window.lanzarGiftVTS) window.lanzarGiftVTS();
    }
  });
});
vts.on('APIError', (msg) => {
  const id = msg.data?.errorID ?? 'unknown';
  logErrorOnce('api:' + id, `APIError ${id}: ${msg.data?.message || ''}`);
});
vts.init();

const VRM_CONFIG = {
  bufferSize: 320,
  displaySize: 300,
  fitMargin: 1.60,
  modelYRotation: Math.PI,
  pivotOffsetX: 0, pivotOffsetY: 0, pivotOffsetZ: 0,
  gravity: 1400,
  launchOffsetY: -450,
  angSpeedMin: 6.0,
  angSpeedMax: 11.0,
  airSpinXYMin: 2.0,
  airSpinXYMax: 4.5,
  friction: 0.35,
  restitution: 0.35,
  linearDamping: 0.22,
  angularDamping: 0.25,
  sleepSpeedLimit: 0.15, sleepTimeLimit: 0.4,
  mass: 0.35,
  throwStrength: 3,
  throwSpeed:    1,
  rotationSpeed: 1.0,
  aimAtModel: true,
  aimJitter: 0.02,
  aimModelOffsetY: 0,
  fallbackAimToCenter: true,
  physicsFixedDt: 1/60,
  physicsMaxSubsteps: 4
};

const BUF  = VRM_CONFIG.bufferSize;
const CSSW = VRM_CONFIG.displaySize / DPR;
const CSSH = VRM_CONFIG.displaySize / DPR;
const MAX_CUBES = 5;
const MAX_COINS = 5;
const MAX_GIFTS = 10;
const CUBE_LIFETIME_MS = 10 * 60 * 1000;

let globalCubeZCounter = 100;

let modelHalfW_px = 0, modelHalfH_px = 0, modelHalfD_px = 0;
let visibleWorldH = 1, visibleWorldW = 1, camYWorld = 0;
let sizesReady = false;

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();

function convexHull(points) {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const n = pts.length;
  if (n < 3) return pts;
  const cross = (o, a, b) => (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0]);
  const lower = [];
  for (let i = 0; i < n; i++) {
    while (lower.length >= 2 && cross(lower[lower.length-2], lower[lower.length-1], pts[i]) <= 0) lower.pop();
    lower.push(pts[i]);
  }
  const upper = [];
  for (let i = n - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length-2], upper[upper.length-1], pts[i]) <= 0) upper.pop();
    upper.push(pts[i]);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}
function pointInConvexPolygon(px, py, hull) {
  const n = hull.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const a = hull[i], b = hull[(i+1) % n];
    const cr = (b[0]-a[0])*(py-a[1]) - (b[1]-a[1])*(px-a[0]);
    if (cr === 0) continue;
    if (sign === 0) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -VRM_CONFIG.gravity, 0) });
world.broadphase = new CANNON.NaiveBroadphase();
world.solver.iterations = 10;
world.defaultContactMaterial.friction = VRM_CONFIG.friction;
world.defaultContactMaterial.restitution = VRM_CONFIG.restitution;
world.defaultContactMaterial.contactEquationStiffness = 1e8;
world.defaultContactMaterial.contactEquationRelaxation = 3;

const diceMaterial = new CANNON.Material('dice');
const surfaceMaterial = new CANNON.Material('surface');
world.addContactMaterial(new CANNON.ContactMaterial(diceMaterial, surfaceMaterial, {
  friction: VRM_CONFIG.friction,
  restitution: VRM_CONFIG.restitution,
  contactEquationStiffness: 1e8,
  contactEquationRelaxation: 3
}));

let floorBody = null, leftWallBody = null, rightWallBody = null;
function buildStaticColliders() {
  if (!floorBody) {
    floorBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: surfaceMaterial });
    floorBody.quaternion.setFromEuler(-Math.PI/2, 0, 0);
    world.addBody(floorBody);
  }
  floorBody.position.set(0, -H, 0);

  if (!leftWallBody) {
    leftWallBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: surfaceMaterial });
    leftWallBody.quaternion.setFromEuler(0, Math.PI/2, 0);
    world.addBody(leftWallBody);
  }
  leftWallBody.position.set(0, 0, 0);

  if (!rightWallBody) {
    rightWallBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: surfaceMaterial });
    rightWallBody.quaternion.setFromEuler(0, -Math.PI/2, 0);
    world.addBody(rightWallBody);
  }
  rightWallBody.position.set(W, 0, 0);
}
window.addEventListener('resize', () => {
  if (floorBody && rightWallBody) {
    floorBody.position.set(0, -window.innerHeight, 0);
    rightWallBody.position.set(window.innerWidth, 0, 0);
  }
});
buildStaticColliders();

const VTS_CALIB = {
  centerXFactor: 0.5, centerYFactor: 0.5,
  scaleX: 0.9, scaleY: 0.5,
  springOmega: 25,
};

const vtsModel = {
  loaded: false,
  cx: 0, cy: 0,
  vx: 0, vy: 0,
  targetCx: 0, targetCy: 0,
  hullTarget: [],
  hullCurrent: [],
  hullReady: false,
  lastEventAt: 0
};
window.vtsModel = vtsModel;

function vtsToScreenX(vx) { return W * VTS_CALIB.centerXFactor + vx * H * VTS_CALIB.scaleX; }
function vtsToScreenY(vy) { return H * VTS_CALIB.centerYFactor - vy * H * VTS_CALIB.scaleY; }

function sampleHullByAngle(rawHull, N) {
  let cx = 0, cy = 0;
  for (const p of rawHull) { cx += p.x; cy += p.y; }
  cx /= rawHull.length; cy /= rawHull.length;

  const n = rawHull.length;
  const edges = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = rawHull[i];
    const b = rawHull[(i + 1) % n];
    edges[i] = {
      ax: a.x - cx, ay: a.y - cy,
      ex: b.x - a.x, ey: b.y - a.y
    };
  }

  const result = new Array(N);
  for (let i = 0; i < N; i++) {
    const angle = (i * 2 * Math.PI) / N;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let bestT = Infinity;
    for (let j = 0; j < n; j++) {
      const e = edges[j];
      const denom = e.ex * dy - e.ey * dx;
      if (Math.abs(denom) < 1e-9) continue;
      const t = (-e.ax * e.ey + e.ex * e.ay) / denom;
      const s = (dx * e.ay - e.ax * dy) / denom;
      if (t > 1e-6 && s >= -0.001 && s <= 1.001 && t < bestT) bestT = t;
    }
    if (bestT === Infinity) bestT = 1;
    result[i] = { x: bestT * dx, y: bestT * dy };
  }
  return result;
}

function stepHullAnimation() {
  if (!vtsModel.hullReady) return false;
  const cur = vtsModel.hullCurrent;
  const tgt = vtsModel.hullTarget;
  if (cur.length !== tgt.length) return false;
  let moved = false;
  for (let i = 0; i < cur.length; i++) {
    const dx = tgt[i].x - cur[i].x;
    const dy = tgt[i].y - cur[i].y;
    if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) moved = true;
    cur[i].x += dx * HULL_LERP;
    cur[i].y += dy * HULL_LERP;
  }
  return moved;
}

function onModelOutline(msg) {
  if (!msg || !msg.data) return;
  const data = msg.data;
  const rawHull = data.convexHull;
  if (!rawHull || rawHull.length < 3) return;

  let cxVts, cyVts;
  if (data.convexHullCenter) {
    cxVts = data.convexHullCenter.x; cyVts = data.convexHullCenter.y;
  } else {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of rawHull) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    cxVts = (minX + maxX) / 2; cyVts = (minY + maxY) / 2;
  }

  vtsModel.targetCx = vtsToScreenX(cxVts);
  vtsModel.targetCy = vtsToScreenY(cyVts);
  if (!vtsModel.loaded) {
    vtsModel.cx = vtsModel.targetCx;
    vtsModel.cy = vtsModel.targetCy;
    vtsModel.vx = 0; vtsModel.vy = 0;
  }
  vtsModel.loaded = true;
  vtsModel.lastEventAt = performance.now();

  const sampled = sampleHullByAngle(rawHull, VTS_HULL_N);

  const scaleX = H * VTS_CALIB.scaleX;
  const scaleY = H * VTS_CALIB.scaleY;
  const targetHull = new Array(VTS_HULL_N);
  for (let i = 0; i < VTS_HULL_N; i++) {
    targetHull[i] = {
      x: sampled[i].x * scaleX,
      y: -sampled[i].y * scaleY
    };
  }
  vtsModel.hullTarget = targetHull;

  if (!vtsModel.hullReady || vtsModel.hullCurrent.length !== VTS_HULL_N) {
    vtsModel.hullCurrent = targetHull.map(p => ({ x: p.x, y: p.y }));
    vtsModel.hullReady = true;
  }
}
vts.on('ModelOutlineEvent', onModelOutline);

function springStep(cur, vel, target, dt, omega) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  return {
    cur: (f * cur + dt * vel + hhoo * target) * detInv,
    vel: (vel + hoo * (target - cur)) * detInv
  };
}
function interpolateVtsModel(dt) {
  const dtSec = Math.min(dt / 1000, 0.05);
  const omega = VTS_CALIB.springOmega;
  const sx = springStep(vtsModel.cx, vtsModel.vx, vtsModel.targetCx, dtSec, omega);
  vtsModel.cx = sx.cur; vtsModel.vx = sx.vel;
  const sy = springStep(vtsModel.cy, vtsModel.vy, vtsModel.targetCy, dtSec, omega);
  vtsModel.cy = sy.cur; vtsModel.vy = sy.vel;
}

let silhouetteBody = null;
let silhouetteShape = null;
let deadSpriteBody = null;

function buildPrismShape(hull2D, zHalf) {
  const n = hull2D.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = hull2D[i], b = hull2D[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  const pts = area > 0 ? hull2D : hull2D.slice().reverse();

  const vertices = [];
  for (let i = 0; i < n; i++) vertices.push(new CANNON.Vec3(pts[i].x, pts[i].y,  zHalf));
  for (let i = 0; i < n; i++) vertices.push(new CANNON.Vec3(pts[i].x, pts[i].y, -zHalf));

  const faces = [];
  const front = [];
  for (let i = 0; i < n; i++) front.push(i);
  faces.push(front);
  const back = [];
  for (let i = n - 1; i >= 0; i--) back.push(n + i);
  faces.push(back);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([i, n + i, n + j, j]);
  }
  return new CANNON.ConvexPolyhedron({ vertices, faces });
}

function updateSilhouetteBody() {
  stepHullAnimation();

  if (!vtsModel.loaded || !vtsModel.hullReady || vtsModel.hullCurrent.length < 3) {
    if (silhouetteBody) {
      world.removeBody(silhouetteBody);
      silhouetteBody = null;
      silhouetteShape = null;
    }
    return;
  }

  const N = vtsModel.hullCurrent.length;

  if (!silhouetteBody || !silhouetteShape || silhouetteShape.vertices.length !== N * 2) {
    if (silhouetteBody) world.removeBody(silhouetteBody);

    const pts = new Array(N);
    for (let i = 0; i < N; i++) {
      pts[i] = { x: vtsModel.hullCurrent[i].x, y: -vtsModel.hullCurrent[i].y };
    }
    const zHalf = Math.max(modelHalfD_px * 3, 200);
    const shape = buildPrismShape(pts, zHalf);

    silhouetteBody = new CANNON.Body({
      mass: 0, type: CANNON.Body.STATIC, material: surfaceMaterial
    });
    silhouetteBody.addShape(shape);
    world.addBody(silhouetteBody);
    silhouetteShape = shape;
  } else {
    const verts = silhouetteShape.vertices;
    for (let i = 0; i < N; i++) {
      const px =  vtsModel.hullCurrent[i].x;
      const py = -vtsModel.hullCurrent[i].y;
      verts[i].x = px;       verts[i].y = py;
      verts[N + i].x = px;   verts[N + i].y = py;
    }
    silhouetteShape.worldFaceNormalsNeedsUpdate = true;
    silhouetteShape.updateBoundingSphereRadius();
    silhouetteBody.updateBoundingRadius();
    silhouetteBody.aabbNeedsUpdate = true;
  }

  silhouetteBody.position.set(vtsModel.cx, -vtsModel.cy, 0);
  silhouetteBody.aabbNeedsUpdate = true;
}

// ════════════════════════════════════════════════════════════
// RENDERER WEBGL COMPARTIDO (1 solo contexto para todos los cubos)
// ════════════════════════════════════════════════════════════
const sharedRenderer = new THREE.WebGLRenderer({
  alpha: true,
  antialias: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,   // necesario para drawImage fiable
  powerPreference: 'high-performance'
});
sharedRenderer.setPixelRatio(1);
sharedRenderer.setSize(BUF, BUF, false);
sharedRenderer.setClearColor(0x000000, 0);
sharedRenderer.outputColorSpace = THREE.SRGBColorSpace;
sharedRenderer.domElement.style.position = 'absolute';
sharedRenderer.domElement.style.left = '-99999px';
sharedRenderer.domElement.style.top = '0';
sharedRenderer.domElement.style.pointerEvents = 'none';
document.body.appendChild(sharedRenderer.domElement);

// Helper de blit: renderiza una escena/cámara y la copia al canvas 2D destino
function renderSceneToCanvas2D(scene, camera, ctx2d) {
  if (!ctx2d) return;
  sharedRenderer.setRenderTarget(null);
  sharedRenderer.setViewport(0, 0, BUF, BUF);
  sharedRenderer.setScissor(0, 0, BUF, BUF);
  sharedRenderer.setScissorTest(true);
  sharedRenderer.clear(true, true, true);
  sharedRenderer.render(scene, camera);
  ctx2d.clearRect(0, 0, BUF, BUF);
  ctx2d.drawImage(sharedRenderer.domElement, 0, 0, BUF, BUF, 0, 0, BUF, BUF);
}

class Cube {
  constructor(isCoin = false, isGift = false) {
    this.isCoin = isCoin;
    this.isGift = isGift;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'vrm-sprite';
    this.canvas.style.zIndex = '9';
    this.canvas.style.width  = CSSW + 'px';
    this.canvas.style.height = CSSH + 'px';
    this.canvas.style.display = 'none';
    this.canvas.width  = BUF;
    this.canvas.height = BUF;
    stage.appendChild(this.canvas);

    this.ctx2d = this.canvas.getContext('2d');
    this.ctx2d.imageSmoothingEnabled = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    this.vrmPivot = new THREE.Group();
    this.scene.add(this.vrmPivot);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.55));
    const keyL  = new THREE.DirectionalLight(0xffffff, 1.6); keyL.position.set(1.5, 2.5, 2);
    const fillL = new THREE.DirectionalLight(0xffffff, 0.85); fillL.position.set(-2, 1, 1);
    const rimL  = new THREE.DirectionalLight(0xffffff, 0.85); rimL.position.set(0, 1.5, -2.5);
    this.scene.add(keyL); this.scene.add(fillL); this.scene.add(rimL);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.22));

    this.vrm = null;
    this.body = null;
    this.x = 0; this.y = 0;
    this.visible = false;
    this.settled = false;
    this.bobPhase = 0;
    this.width = CSSW; this.height = CSSH;
    this.silhouette = [];
    this._lastSilKey = '';
    this._lastHitAt = 0;
    this._hasHit = false;
    this._expiresAt = 0;
    this._sittingProtected = false;
    this.zIndex = 9;
    this.beingPushed = false;
    this._bones = {};
    this._bonesCached = false;
    this.ready = false;

    this.halfW_px = 50;
    this.halfH_px = 50;
    this.halfD_px = 50;
    this.visibleWorldH = 1;
    this.visibleWorldW = 1;

    this._targeted = false;
    this._beingCarried = false;
    this._hasLandedAt = 0;
    this._justDropped = false;
  }

  get cubeCx() { return this.x + CSSW / 2; }
  get cubeCy() { return this.y + CSSH / 2; }

  get colliderHalfW() { return this.halfW_px; }
  get colliderHalfH() { return this.halfH_px; }
  get colliderTopY()    { return this.y + CSSH / 2 - this.halfH_px; }
  get colliderBottomY() { return this.y + CSSH / 2 + this.halfH_px; }
  get colliderLeftX()   { return this.x + CSSW / 2 - this.halfW_px; }
  get colliderRightX()  { return this.x + CSSW / 2 + this.halfW_px; }

  _medirBBoxVisual(loaded) {
    const refBox = new THREE.Box3().setFromObject(loaded.scene);
    const refSize = refBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(refSize.x, refSize.y, refSize.z, 1);
    const prelimSize = maxDim * 4;

    const prevLeft = this.camera.left, prevRight = this.camera.right;
    const prevTop = this.camera.top, prevBottom = this.camera.bottom;
    const prevNear = this.camera.near, prevFar = this.camera.far;
    const prevPos = this.camera.position.clone();

    this.camera.left   = -prelimSize / 2; this.camera.right  =  prelimSize / 2;
    this.camera.top    =  prelimSize / 2; this.camera.bottom = -prelimSize / 2;
    this.camera.near   = 0.1; this.camera.far = prelimSize * 20;
    this.camera.position.set(0, 0, prelimSize * 5);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();

    // Render con el renderer compartido a un RT temporal (no cuenta como contexto)
    const rt = new THREE.WebGLRenderTarget(BUF, BUF, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
    });
    const prevTarget = sharedRenderer.getRenderTarget();
    sharedRenderer.setRenderTarget(rt);
    sharedRenderer.setClearColor(0x000000, 0);
    sharedRenderer.clear(true, true, true);
    sharedRenderer.render(this.scene, this.camera);

    const pixels = new Uint8Array(BUF * BUF * 4);
    sharedRenderer.readRenderTargetPixels(rt, 0, 0, BUF, BUF, pixels);
    sharedRenderer.setRenderTarget(prevTarget);
    rt.dispose();

    this.camera.left = prevLeft; this.camera.right = prevRight;
    this.camera.top = prevTop; this.camera.bottom = prevBottom;
    this.camera.near = prevNear; this.camera.far = prevFar;
    this.camera.position.copy(prevPos);
    this.camera.updateProjectionMatrix();

    let minPx = BUF, maxPx = -1, minPy = BUF, maxPy = -1, count = 0;
    for (let py = 0; py < BUF; py++) {
      for (let px = 0; px < BUF; px++) {
        const a = pixels[(py * BUF + px) * 4 + 3];
        if (a > 16) {
          if (px < minPx) minPx = px; if (px > maxPx) maxPx = px;
          if (py < minPy) minPy = py; if (py > maxPy) maxPy = py;
          count++;
        }
      }
    }
    if (maxPx < 0 || count < 20) return null;

    const worldPerPx = prelimSize / BUF;
    const wXL = -prelimSize / 2 + minPx * worldPerPx;
    const wXR = -prelimSize / 2 + (maxPx + 1) * worldPerPx;
    const wYB = -prelimSize / 2 + minPy * worldPerPx;
    const wYT = -prelimSize / 2 + (maxPy + 1) * worldPerPx;

    return {
      halfW: (wXR - wXL) / 2, halfH: (wYT - wYB) / 2,
      centerX: (wXL + wXR) / 2, centerY: (wYB + wYT) / 2
    };
  }

  _applyCamera() {
    const halfH = this.visibleWorldH / 2;
    const halfW = this.visibleWorldW / 2;
    this.camera.left = -halfW; this.camera.right = halfW;
    this.camera.top = halfH; this.camera.bottom = -halfH;
    const clipDist = Math.max(10, this.visibleWorldH * 2);
    this.camera.position.set(0, 0, clipDist);
    this.camera.near = 0.1; this.camera.far = clipDist * 4;
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  _cacheBones() {
    if (!this.vrm || !this.vrm.humanoid || this._bonesCached) return;
    const h = this.vrm.humanoid;
    ['hips','spine','chest','neck','head',
     'leftUpperArm','rightUpperArm','leftLowerArm','rightLowerArm',
     'leftUpperLeg','rightUpperLeg','leftLowerLeg','rightLowerLeg']
     .forEach(n => {
       try { this._bones[n] = h.getNormalizedBoneNode(n); }
       catch(_) { this._bones[n] = null; }
     });
    this._bonesCached = true;
  }

  _animateIdle(phase) {
    if (!this.vrm) return;
    this._cacheBones();
    const b = this._bones;
    const breath = Math.sin(phase);
    const sway   = Math.sin(phase * 0.6);
    const damp   = 0.15;
    const relax  = (n) => { const bn = b[n]; if (bn) bn.rotation.x += (0 - bn.rotation.x) * damp; };
    ['leftUpperLeg','rightUpperLeg','leftLowerLeg','rightLowerLeg'].forEach(relax);

    if (b.leftUpperArm)  b.leftUpperArm.rotation.x  += (-0.10 + breath*0.07 - b.leftUpperArm.rotation.x) * 0.18;
    if (b.rightUpperArm) b.rightUpperArm.rotation.x += (-0.10 + breath*0.07 - b.rightUpperArm.rotation.x) * 0.18;
    if (b.leftLowerArm)  b.leftLowerArm.rotation.x   = -0.10 + breath*0.03;
    if (b.rightLowerArm) b.rightLowerArm.rotation.x  = -0.10 + breath*0.03;

    if (b.hips) {
      b.hips.position.y += (0 - b.hips.position.y) * damp;
      b.hips.rotation.z += (0 - b.hips.rotation.z) * damp;
    }
    if (b.spine) {
      b.spine.rotation.y += ( sway * 0.06 - b.spine.rotation.y) * 0.12;
      b.spine.rotation.z += (-sway * 0.02 - b.spine.rotation.z) * 0.12;
    }
    if (b.chest) b.chest.rotation.z += (-sway * 0.015 - b.chest.rotation.z) * 0.12;
    if (b.head) {
      b.head.rotation.y += ( sway * 0.10 - b.head.rotation.y) * 0.10;
      b.head.rotation.z += (-sway * 0.03 - b.head.rotation.z) * 0.10;
    }
  }

  load(url, onReady) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const useShared = !this.isCoin && sizesReady && window._cubeOffsets;

    loader.load(url, (gltf) => {
      const loaded = gltf.userData.vrm;

      try { VRMUtils.removeUnnecessaryVertices(gltf.scene); } catch(_) {}
      try { VRMUtils.removeUnnecessaryJoints(gltf.scene); }   catch(_) {}
      try { VRMUtils.combineSkeletons(gltf.scene); }          catch(_) {}

      loaded.scene.rotation.set(0, VRM_CONFIG.modelYRotation, 0);
      loaded.scene.position.set(0, 0, 0);
      loaded.scene.scale.set(1, 1, 1);
      loaded.scene.traverse(o => { o.frustumCulled = false; });

      this.vrmPivot.add(loaded.scene);
      this.vrm = loaded;

      loaded.scene.updateMatrixWorld(true);
      for (let i = 0; i < 15; i++) {
        this._animateIdle(i * 0.033);
        try { loaded.update(1 / 30); } catch(_) {}
      }
      loaded.scene.updateMatrixWorld(true);

      if (useShared) {
        loaded.scene.position.x = window._cubeOffsets.x;
        loaded.scene.position.y = window._cubeOffsets.y;
        loaded.scene.position.z = window._cubeOffsets.z;
        loaded.scene.updateMatrixWorld(true);

        this.halfW_px = window._cubeHalfW_px;
        this.halfH_px = window._cubeHalfH_px;
        this.halfD_px = window._cubeHalfD_px;
        this.visibleWorldH = window._cubeVisibleWorldH;
        this.visibleWorldW = window._cubeVisibleWorldW;
      } else {
        let visFinal = null;
        for (let iter = 0; iter < 2; iter++) {
          const vis = this._medirBBoxVisual(loaded);
          if (!vis) break;
          visFinal = vis;
          const dx = vis.centerX, dy = vis.centerY;
          if (Math.abs(dx) < 0.005 && Math.abs(dy) < 0.005) break;
          loaded.scene.position.x -= dx;
          loaded.scene.position.y -= dy;
          loaded.scene.updateMatrixWorld(true);
        }

        loaded.scene.position.x += VRM_CONFIG.pivotOffsetX;
        loaded.scene.position.y += VRM_CONFIG.pivotOffsetY;
        loaded.scene.position.z += VRM_CONFIG.pivotOffsetZ;
        loaded.scene.updateMatrixWorld(true);

        if (!visFinal) {
          const bbox = new THREE.Box3().setFromObject(loaded.scene);
          const s = bbox.getSize(new THREE.Vector3());
          const c = bbox.getCenter(new THREE.Vector3());
          visFinal = { halfW: s.x/2, halfH: s.y/2 };
          loaded.scene.position.x -= c.x;
          loaded.scene.position.y -= c.y;
          loaded.scene.updateMatrixWorld(true);
        }

        const modelHalfW = visFinal.halfW;
        const modelHalfH = visFinal.halfH;

        const geoBox = new THREE.Box3().setFromObject(loaded.scene);
        const geoSize = geoBox.getSize(new THREE.Vector3());
        const ratioX = (geoSize.x > 1e-6) ? (modelHalfW / (geoSize.x / 2)) : 1;
        const ratioY = (geoSize.y > 1e-6) ? (modelHalfH / (geoSize.y / 2)) : 1;
        const avgRatio = (ratioX + ratioY) / 2;
        const modelHalfD = Math.max((geoSize.z / 2) * avgRatio, 1e-4);

        const maxRotExtent = Math.max(modelHalfW, modelHalfH, modelHalfD,
          (modelHalfW + modelHalfH + modelHalfD) / Math.sqrt(3));
        const minSafeFitMargin = (2 * maxRotExtent) / (2 * modelHalfH);
        const effectiveFitMargin = Math.max(VRM_CONFIG.fitMargin, minSafeFitMargin * 1.02);

        const visWorldH = (2 * modelHalfH) * effectiveFitMargin;
        const visWorldW = visWorldH * (CSSW / CSSH);

        this.halfW_px = CSSW * modelHalfW / visWorldW;
        this.halfH_px = CSSH * modelHalfH / visWorldH;

        if (this.isCoin) {
          this.halfD_px = Math.max(CSSW * modelHalfD / visWorldW, 2);
        } else {
          this.halfD_px = Math.max(CSSW * modelHalfD / visWorldW, 25);
        }

        this.visibleWorldH = visWorldH;
        this.visibleWorldW = visWorldW;

        if (!this.isCoin) {
          window._cubeOffsets = {
            x: loaded.scene.position.x,
            y: loaded.scene.position.y,
            z: loaded.scene.position.z
          };
          window._cubeHalfW_px = this.halfW_px;
          window._cubeHalfH_px = this.halfH_px;
          window._cubeHalfD_px = this.halfD_px;
          window._cubeVisibleWorldH = this.visibleWorldH;
          window._cubeVisibleWorldW = this.visibleWorldW;
          sizesReady = true;
        }
      }

      if (this.isCoin) {
        const COIN_SCALE = 0.5;
        loaded.scene.position.multiplyScalar(COIN_SCALE);
        loaded.scene.scale.setScalar(COIN_SCALE);
        loaded.scene.updateMatrixWorld(true);
        this.halfW_px *= COIN_SCALE;
        this.halfH_px *= COIN_SCALE;
        this.halfD_px *= COIN_SCALE;
      }
      if (this.isGift) {
        const GIFT_SCALE = 0.5;
        loaded.scene.position.multiplyScalar(GIFT_SCALE);
        loaded.scene.scale.setScalar(GIFT_SCALE);
        loaded.scene.updateMatrixWorld(true);
        this.halfW_px *= GIFT_SCALE;
        this.halfH_px *= GIFT_SCALE;
        this.halfD_px *= GIFT_SCALE;
      }
      this._applyCamera();

      let shape;
      if (this.isCoin) {
        const radius    = Math.max(this.halfW_px, this.halfH_px);
        const thickness = Math.max(this.halfD_px * 2, 12);
        shape = new CANNON.Box(new CANNON.Vec3(radius, radius, thickness / 2));
      } else {
        shape = new CANNON.Box(new CANNON.Vec3(this.halfW_px, this.halfH_px, this.halfD_px));
      }

      const bodyOptions = {
        mass: VRM_CONFIG.mass,
        material: diceMaterial,
        linearDamping: VRM_CONFIG.linearDamping,
        angularDamping: VRM_CONFIG.angularDamping,
        allowSleep: true,
        sleepSpeedLimit: VRM_CONFIG.sleepSpeedLimit,
        sleepTimeLimit: VRM_CONFIG.sleepTimeLimit,
        position: new CANNON.Vec3(0, -100000, 0) // <--- Fuera de pantalla al nacer
      };

      if (this.isCoin) {
        this.body = new CANNON.Body(bodyOptions);
        this.body.addShape(shape);
      } else {
        bodyOptions.shape = shape;
        this.body = new CANNON.Body(bodyOptions);
      }

      world.addBody(this.body);

      this.body.addEventListener('collide', (e) => {
        if (!silhouetteBody || e.body !== silhouetteBody) return;
        if (this._hasHit) return;

        let impact = 0;
        try { impact = Math.abs(e.contact.getImpactVelocityAlongNormal()); } catch (_) {}
        if (impact < HIT_REACTION.minImpactVelocity) return;

        const now = performance.now();
        if (now - this._lastHitAt < HIT_REACTION.perCubeCooldownMs) return;
        this._lastHitAt = now;
        this._hasHit = true;

        triggerHitReaction(this, impact);
      });

      this.ready = true;
      if (onReady) onReady(this);
    },
    undefined,
    (err) => console.error('[VRM] Error cargando ' + (this.isCoin ? 'moneda' : 'cubo') + ':', err));
  }

  launch() {
    if (!this.ready || !this.body) return;
    const b = this.body;

    b.wakeUp();
    b.type = CANNON.Body.DYNAMIC;
    b.collisionResponse = true;
    b.updateMassProperties();

    this.beingPushed = false;
    this._lastSilKey = '';
    this._hasHit = false;
    this._expiresAt = this.isGift ? (performance.now() + 999999999) : (performance.now() + CUBE_LIFETIME_MS);
    this._sittingProtected = false;
    this._targeted = false;
    this._beingCarried = false;
    this._hasLandedAt = 0;
    this._justDropped = false;

    this.zIndex = ++globalCubeZCounter;
    this.canvas.style.zIndex = String(this.zIndex);

    const maxX = Math.max(0, W - CSSW);
    let startX;
    if (this.isGift) {
      // Solo mitad izquierda
      const leftLimit = Math.max(0, W / 2 - CSSW);
      startX = Math.random() * leftLimit;
    } else if (vtsModel.loaded) {
      const jitter = (Math.random() - 0.5) * CSSW * 1.5;
      startX = vtsModel.cx - CSSW / 2 + jitter;
    } else {
      startX = W * 0.5 - CSSW / 2 + (Math.random() - 0.5) * W * 0.3;
    }
    startX = Math.min(maxX, Math.max(0, startX));
    const startY = VRM_CONFIG.launchOffsetY;

    b.position.set(startX + CSSW / 2, -(startY + CSSH / 2), 0);
    b.quaternion.set(0, 0, 0, 1);
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.force.setZero();
    b.torque.setZero();
    b.previousPosition.copy(b.position);
    b.interpolatedPosition.copy(b.position);
    b.initPosition.copy(b.position);

    let targetCX, targetCY, aimOk = false;
    if (VRM_CONFIG.aimAtModel && vtsModel.loaded) {
      targetCX = vtsModel.cx;
      targetCY = -vtsModel.cy + VRM_CONFIG.aimModelOffsetY;
      aimOk = true;
    } else if (VRM_CONFIG.fallbackAimToCenter) {
      targetCX = W * (0.25 + Math.random() * 0.5);
      targetCY = -H * 0.65;
      aimOk = true;
    }
    if (aimOk) {
      const startCX = b.position.x, startCY = b.position.y;
      const dx = targetCX - startCX, dy = targetCY - startCY;
      const dist = Math.hypot(dx, dy);
      const g = VRM_CONFIG.gravity;
      const velMult = VRM_CONFIG.throwStrength * VRM_CONFIG.throwSpeed;
      const baseT = 0.8 + dist / 1500;
      const t = Math.max(0.15, Math.min(2.5, baseT / velMult));
      let vx = dx / t;
      let vy = (dy + 0.5 * g * t * t) / t;
      const j = VRM_CONFIG.aimJitter;
      vx += (Math.random() - 0.5) * j * Math.abs(vx);
      vy += (Math.random() - 0.5) * j * Math.abs(vy);
      if (this.isGift) {
        vx *= 0.15;   // casi sin desplazamiento horizontal → caída vertical
      }
      b.velocity.set(vx, vy, 0);
    }

    const rotMult = VRM_CONFIG.rotationSpeed;
    const spinMult = this.isGift ? 0.35 : 1.0;   // gifts giran menos en el aire
    const signZ = Math.random() < 0.5 ? -1 : 1;
    const magZ = VRM_CONFIG.angSpeedMin + Math.random() * (VRM_CONFIG.angSpeedMax - VRM_CONFIG.angSpeedMin);
    b.angularVelocity.z = signZ * magZ * rotMult * spinMult;
    const signX = Math.random() < 0.5 ? -1 : 1;
    const signY = Math.random() < 0.5 ? -1 : 1;
    b.angularVelocity.x = signX * (VRM_CONFIG.airSpinXYMin + Math.random() * (VRM_CONFIG.airSpinXYMax - VRM_CONFIG.airSpinXYMin)) * rotMult * spinMult;
    b.angularVelocity.y = signY * (VRM_CONFIG.airSpinXYMin + Math.random() * (VRM_CONFIG.airSpinXYMax - VRM_CONFIG.airSpinXYMin)) * rotMult * spinMult;

    // Gifts: menos velocidad horizontal y más damping para que no rueden lejos
    if (this.isGift) {
      b.velocity.x *= 0.35;
      b.linearDamping  = 0.5
      b.angularDamping = 0.85;
    } else {
      b.linearDamping  = VRM_CONFIG.linearDamping;
      b.angularDamping = VRM_CONFIG.angularDamping;
    }

    this.x = b.position.x - CSSW / 2;
    this.y = -b.position.y - CSSH / 2;
    this.visible = true;
    this.settled = false;
    this.bobPhase = 0;

    this.canvas.style.transform = `translate3d(${this.x}px, ${this.y}px, 0)`;
    this.canvas.style.display = '';

    b.wakeUp();
  }

  retire() {
    this.visible = false;
    this.beingPushed = false;
    this._expiresAt = 0;
    this._sittingProtected = false;
    this._targeted = false;
    this._beingCarried = false;
    this._justDropped = false;
    this.canvas.style.display = 'none';
    this.canvas.style.transform = 'translate3d(-9999px, -9999px, 0)';
    if (this.body) {
      this.body.velocity.setZero();
      this.body.angularVelocity.setZero();
      this.body.position.set(0, -100000, 0);
      this.body.sleep();
    }
  }

  onDragRelease() {
    if (!this.body) return;
    const b = this.body;
    b.type = CANNON.Body.DYNAMIC;
    b.collisionResponse = true;
    b.updateMassProperties();
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.wakeUp();
    this._hasHit = false;
  }

  startBeingPushed() {
    if (!this.body) return;
    this.beingPushed = true;
    this.body.type = CANNON.Body.KINEMATIC;
    this.body.updateMassProperties();
    this.body.velocity.setZero();
    this.body.angularVelocity.setZero();
    this.body.wakeUp();
  }

  pushTo(newX) {
    if (!this.body) return;
    this.body.position.x = newX + CSSW / 2;
    this.body.velocity.setZero();
    this.body.angularVelocity.setZero();
    this.x = newX;
    this._lastSilKey = '';
  }

  stopBeingPushed() {
    if (!this.body) return;
    this.beingPushed = false;
    const isDragged = typeof isDragging !== 'undefined' && isDragging &&
                      dragTarget === 'companion' && window.dragCompanion === this;
    if (!isDragged) {
      this.body.type = CANNON.Body.DYNAMIC;
      this.body.updateMassProperties();
      this.body.velocity.setZero();
      this.body.angularVelocity.setZero();
      this.body.wakeUp();
    }
  }

  preStep() {
    if (!this.visible || !this.body) return;
    const b = this.body;

    if (this._beingCarried) return;

    const isDragged = typeof isDragging !== 'undefined' && isDragging &&
                      dragTarget === 'companion' && window.dragCompanion === this;

    if (isDragged) {
      if (b.type !== CANNON.Body.KINEMATIC) {
        b.type = CANNON.Body.KINEMATIC;
        b.updateMassProperties();
      }
      b.velocity.setZero();
      b.angularVelocity.setZero();
      b.position.set(this.x + CSSW / 2, -(this.y + CSSH / 2), 0);
      b.wakeUp();
      return;
    }

    if (this.beingPushed) {
      b.velocity.setZero();
      b.angularVelocity.setZero();
      return;
    }

    if (b.type !== CANNON.Body.DYNAMIC) {
      b.type = CANNON.Body.DYNAMIC;
      b.updateMassProperties();
      b.wakeUp();
    }
  }

  postStep(delta) {
    if (!this.visible || !this.body) return;
    const b = this.body;

    const isDragged = typeof isDragging !== 'undefined' && isDragging &&
                      dragTarget === 'companion' && window.dragCompanion === this;
    if (isDragged) return;

    if (this._beingCarried) return;

    if (this.beingPushed) {
      this.x = b.position.x - CSSW / 2;
      this.y = -b.position.y - CSSH / 2;
      return;
    }

    this.x = b.position.x - CSSW / 2;
    this.y = -b.position.y - CSSH / 2;

    const sleeping = b.sleepState === CANNON.Body.SLEEPING;
    this.settled = sleeping ||
                   (b.velocity.lengthSquared() < 0.5 &&
                    b.angularVelocity.lengthSquared() < 0.05);
    this.bobPhase += delta * 0.003;

    if (this.isCoin && this.y + this.height >= H - 5 && !this._hasLandedAt) {
      this._hasLandedAt = performance.now();
    }
  }

  computeSilhouette() {
    if (!this.body) { this.silhouette = []; return; }

    const q = this.body.quaternion;
    _quat.set(q.x, q.y, q.z, q.w);
    _mat4.makeRotationFromQuaternion(_quat);
    const e = _mat4.elements;

    const cx = this.cubeCx, cy = this.cubeCy;
    const pts = [];

    if (this.isCoin) {
      const radius = Math.max(this.halfW_px || 50, this.halfH_px || 50);
      const halfT  = Math.max(this.halfD_px || 3, 1.5);
      const N = 16;
      for (let face = 0; face < 2; face++) {
        const lz = face === 0 ? -halfT : halfT;
        for (let i = 0; i < N; i++) {
          const a = (i / N) * Math.PI * 2;
          const lx = Math.cos(a) * radius;
          const ly = Math.sin(a) * radius;
          const wx = e[0]*lx + e[4]*ly + e[8]*lz;
          const wy = e[1]*lx + e[5]*ly + e[9]*lz;
          pts.push([cx + wx, cy - wy]);
        }
      }
      this.silhouette = convexHull(pts);
      return;
    }

    const a = this.halfW_px || 50;
    const h = this.halfH_px || 50;
    const d = this.halfD_px || Math.max(a, h);
    const signs = [
      [-1,-1,-1],[ 1,-1,-1],[ 1, 1,-1],[-1, 1,-1],
      [-1,-1, 1],[ 1,-1, 1],[ 1, 1, 1],[-1, 1, 1]
    ];
    for (let i = 0; i < 8; i++) {
      const s = signs[i];
      const lx = s[0] * a, ly = s[1] * h, lz = s[2] * d;
      const wx = e[0]*lx + e[4]*ly + e[8]*lz;
      const wy = e[1]*lx + e[5]*ly + e[9]*lz;
      pts.push([cx + wx, cy - wy]);
    }
    this.silhouette = convexHull(pts);
  }

  _ensureSilhouette() {
    if (!this.body) return;
    const q = this.body.quaternion;
    const p = this.body.position;
    const key =
      ((q.x * 100) | 0) + ',' + ((q.y * 100) | 0) + ',' +
      ((q.z * 100) | 0) + ',' + ((q.w * 100) | 0) + '|' +
      ((p.x * 4) | 0) + ',' + ((p.y * 4) | 0);
    if (key === this._lastSilKey) return;
    this._lastSilKey = key;
    this.computeSilhouette();
  }

  draw() {
    if (!this.vrm || !this.visible || !this.body) return;

    if (!this.isCoin) {
      this._animateIdle(this.bobPhase);
    }
    this.vrm.update(1 / 30);

    const q = this.body.quaternion;
    this.vrmPivot.quaternion.set(q.x, q.y, q.z, q.w);
    this.vrmPivot.position.set(0, 0, 0);

    this.canvas.style.transform = `translate3d(${this.x}px, ${this.y}px, 0)`;
  }

  renderToCanvas() {
    if (!this.visible || !this.ready) return;
    if (this.canvas.style.display === 'none') return;
    renderSceneToCanvas2D(this.scene, this.camera, this.ctx2d);
  }

  hitTest(cx, cy) {
    if (!this.visible) return false;
    this._ensureSilhouette();
    if (!this.silhouette || this.silhouette.length < 3) {
      if (!this.body) return false;
      const q = this.body.quaternion;
      const rotZ = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
      const dx = cx - this.cubeCx, dy = cy - this.cubeCy;
      const c = Math.cos(rotZ), s = Math.sin(rotZ);
      const rdx =  dx * c - dy * s;
      const rdy =  dx * s + dy * c;
      return Math.abs(rdx) <= this.halfW_px && Math.abs(rdy) <= this.halfH_px;
    }
    return pointInConvexPolygon(cx, cy, this.silhouette);
  }
}

const allCubes = [];
const allCoins = [];
const allGifts = [];
const activeCubes = [];

for (let i = 0; i < MAX_CUBES; i++) allCubes.push(new Cube(false, false));
for (let i = 0; i < MAX_COINS; i++) allCoins.push(new Cube(true, false));
for (let i = 0; i < MAX_GIFTS; i++) allGifts.push(new Cube(false, true));

const allBodies = allCubes.concat(allCoins).concat(allGifts);

let loadedCount = 0;
function queueNextLoad(i) {
  if (i >= MAX_CUBES) return;
  allCubes[i].load('cubo_companion.vrm', () => {
    loadedCount++;
    console.log(`[VRM] Slot ${i} listo (${loadedCount}/${MAX_CUBES})`);
        if (i === 0) {
      for (let j = 1; j < MAX_CUBES; j++) queueNextLoad(j);
    }
    if (loadedCount === MAX_CUBES) {
      queueNextCoinLoad(0);
    }
  });
}

let coinsLoadedCount = 0;
function queueNextCoinLoad(i) {
  if (i >= MAX_COINS) return;
  allCoins[i].load('coin.vrm', () => {
    coinsLoadedCount++;
    console.log(`[Coin] Slot ${i} listo (${coinsLoadedCount}/${MAX_COINS})`);
    if (i + 1 < MAX_COINS) {
      setTimeout(() => queueNextCoinLoad(i + 1), 100);
    } else {
      queueNextGiftLoad(0);
    }
  });
}
let giftsLoadedCount = 0;
function queueNextGiftLoad(i) {
  if (i >= MAX_GIFTS) return;
  allGifts[i].load('Gift.vrm', () => {
    giftsLoadedCount++;
    console.log(`[Gift] Slot ${i} listo (${giftsLoadedCount}/${MAX_GIFTS})`);
    setTimeout(() => queueNextGiftLoad(i + 1), 100);
  });
}

const cubeManager = {
  get cubes() { return activeCubes; },

  launch() {
    const idle = allCubes.find(c => c.ready && !activeCubes.includes(c));
    let cube;
    if (idle) {
      cube = idle;
    } else {
      const activeCubeList = activeCubes.filter(c => !c.isCoin);
      if (activeCubeList.length === 0) return null;
      cube = activeCubeList[0];
      activeCubes.splice(activeCubes.indexOf(cube), 1);
    }
    if (!cube) return null;
    cube.launch();
    activeCubes.push(cube);
    window.companionVRM = cube;
    companionVRM = cube;
    return cube;
  },

  launchCoin() {
    const idle = allCoins.find(c => c.ready && !activeCubes.includes(c));
    let coin;
    if (idle) {
      coin = idle;
    } else {
      const activeCoinList = activeCubes.filter(c => c.isCoin);
      if (activeCoinList.length === 0) return null;
      coin = activeCoinList[0];
      activeCubes.splice(activeCubes.indexOf(coin), 1);
    }
    if (!coin) return null;
    coin.launch();
    activeCubes.push(coin);
    return coin;
  },
    launchGift() {
    const idle = allGifts.find(c => c.ready && !activeCubes.includes(c));
    let gift;
    if (idle) {
      gift = idle;
    } else {
      const activeGiftList = activeCubes.filter(c => c.isGift);
      if (activeGiftList.length === 0) return null;
      gift = activeGiftList[0];
      activeCubes.splice(activeCubes.indexOf(gift), 1);
    }
    if (!gift) return null;
    gift.launch();
    activeCubes.push(gift);
    return gift;
  },

  hitTest(cx, cy) {
    for (let i = activeCubes.length - 1; i >= 0; i--) {
      const c = activeCubes[i];
      if (c.visible && c.hitTest(cx, cy)) return c;
    }
    return null;
  },

  findPushTarget(spriteW, pushOffset) {
    const candidates = activeCubes
      .filter(c => c.visible && c.settled && !c.beingPushed && !c.isCoin && !c.isGift)
      .sort((a, b) => a.x - b.x);
    for (const c of candidates) {
      const desired = c.cubeCx + pushOffset - spriteW / 2;
      if (desired + spriteW > W) continue;
      if (c.x < 30) continue;
      return c;
    }
    return null;
  },

  removeBodyFromWorld(coin) {
    if (!coin || !coin.body) return;
    try { world.removeBody(coin.body); } catch (e) {}
  },

  addBodyToWorld(coin) {
    if (!coin || !coin.body) return;
    try {
      if (world.bodies.indexOf(coin.body) < 0) world.addBody(coin.body);
    } catch (e) {}
  },

  setDeadSpriteCollider(screenCx, screenCy, radius) {
    if (deadSpriteBody) {
      world.removeBody(deadSpriteBody);
      deadSpriteBody = null;
    }
    const DEPTH_LENGTH = 600;
    const shape = new CANNON.Cylinder(radius, radius, DEPTH_LENGTH, 12);
    const body = new CANNON.Body({
      mass: 0, type: CANNON.Body.STATIC, material: surfaceMaterial, shape,
      position: new CANNON.Vec3(screenCx, -screenCy, 0)
    });
    body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(body);
    deadSpriteBody = body;
  },

  clearDeadSpriteCollider() {
    if (deadSpriteBody) {
      world.removeBody(deadSpriteBody);
      deadSpriteBody = null;
    }
  },

  update(delta) {
    const now = performance.now();
    for (let i = activeCubes.length - 1; i >= 0; i--) {
      const c = activeCubes[i];
      const isDragged = typeof isDragging !== 'undefined' && isDragging &&
                        dragTarget === 'companion' && window.dragCompanion === c;
      if (c._sittingProtected || c._beingCarried || c._targeted) continue;
      if (!isDragged && c._expiresAt > 0 && now >= c._expiresAt) {
        
        // Si es una moneda y el sprite está muerto, NO la borramos. Se queda en el suelo esperando.
        if (c.isCoin && window.getIsDying && window.getIsDying()) {
          continue; 
        }

        // Si es una moneda, dibujamos el PNG de la torre antes de borrarla
        if (c.isCoin && coinTowerImgLoaded) {
          spawnCoinTowerAt(c.cubeCx);
        }
        
        // Retiramos el objeto (cubos, regalos y monedas que ya tocaron la torre)
        c.retire();
        activeCubes.splice(i, 1);
        if (window._deadHeadCube === c) {
          window._deadHeadCube = null;
          window._deadHeadCubePrevZ = null;
        }
      }
    }

    updateSilhouetteBody();
    for (const c of allBodies) c.preStep();
    world.step(VRM_CONFIG.physicsFixedDt, Math.min(delta / 1000, 0.05), VRM_CONFIG.physicsMaxSubsteps);
        for (const c of allBodies) c.postStep(delta);
  },

  draw() {
    for (const c of activeCubes) c.draw();
  }
};

window.cubeManager = cubeManager;

window.lanzarMonedaVTS = function () {
  if (!window.cubeManager || !window.cubeManager.launchCoin) return;
  return window.cubeManager.launchCoin();
};
window.lanzarGiftVTS = function () {
  if (!window.cubeManager || !window.cubeManager.launchGift) return;
  return window.cubeManager.launchGift();
};

queueNextLoad(0);
// queueNextCoinLoad(0);  // se arranca al terminar los cubos
// queueNextGiftLoad(0);  // se arranca al terminar las monedas

let lastVtsInterp = performance.now();
let lastInterpProcess = 0;
const INTERP_MIN_MS = 1000 / 30;

// ════════════════════════════════════════════════════════════
// DEBUG: visualizador de colliders (CANNON → canvas 2D)
// ════════════════════════════════════════════════════════════
const debugCanvas = document.createElement('canvas');
debugCanvas.style.position = 'absolute';
debugCanvas.style.top = '0';
debugCanvas.style.left = '0';
debugCanvas.style.pointerEvents = 'none';
debugCanvas.style.zIndex = '99999999'; // Más z-index
debugCanvas.style.display = '';
document.getElementById('stage').appendChild(debugCanvas); // Meterlo dentro del stage
const debugCtx = debugCanvas.getContext('2d');

function resizeDebugCanvas() {
  debugCanvas.width  = window.innerWidth;
  debugCanvas.height = window.innerHeight;
  debugCanvas.style.width  = window.innerWidth + 'px';
  debugCanvas.style.height = window.innerHeight + 'px';
}
resizeDebugCanvas();
window.addEventListener('resize', resizeDebugCanvas);

let debugCollidersOn = false;

function toggleDebugColliders() {
  debugCollidersOn = !debugCollidersOn;
  debugCanvas.style.display = debugCollidersOn ? '' : 'none';
  if (!debugCollidersOn) debugCtx.clearRect(0, 0, debugCanvas.width, debugCanvas.height);
  console.log('[Debug] Colliders', debugCollidersOn ? 'ON' : 'OFF');
}

// Tecla para toggle: F9
window.addEventListener('keydown', (e) => {
  if (e.key === 'F9') { e.preventDefault(); toggleDebugColliders(); }
});
window.toggleDebugColliders = toggleDebugColliders;

// Dibuja todos los cuerpos de CANNON
window.drawDebugColliders = function() {
  if (!debugCollidersOn) return;

  const ctx = debugCtx;
  ctx.clearRect(0, 0, debugCanvas.width, debugCanvas.height);

  for (const body of world.bodies) {
    const bx = body.position.x;
    const by = -body.position.y;   // world y → screen y

    // Color según tipo
    let color;
    if (body.mass === 0) {
      color = body === silhouetteBody ? 'rgba(0, 200, 255, 0.9)'   // silueta VTS
            : body === deadSpriteBody ? 'rgba(255, 0, 255, 0.9)'   // sprite muerto
            : 'rgba(120, 120, 120, 0.8)';                          // suelo/paredes
    } else if (body.shapes[0] instanceof CANNON.Box) {
      // ¿Es gift/coin/cube? Buscamos en allBodies
      const owner = allBodies.find(c => c.body === body);
      color = owner?.isGift ? 'rgba(255, 165, 0, 0.9)'      // gift naranja
            : owner?.isCoin ? 'rgba(255, 215, 0, 0.9)'      // coin dorado
            : 'rgba(0, 255, 100, 0.9)';                     // cube verde
    } else {
      color = 'rgba(255, 255, 255, 0.9)';
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;

    for (const shape of body.shapes) {
      if (shape instanceof CANNON.Box) {
        // Proyectar los 8 vértices y dibujar el AABB en pantalla (simple)
        const hw = shape.halfExtents.x;
        const hh = shape.halfExtents.y;
        // Rotación en Z del cuerpo (para ver el giro)
        const q = body.quaternion;
        const rotZ = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));

        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rotZ);
        ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);
        ctx.restore();

      } else if (shape instanceof CANNON.Plane) {
        // Paredes y suelo: dibujar una línea larga
        const q = body.quaternion;
        const rotZ = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(rotZ);
        ctx.beginPath();
        ctx.moveTo(-2000, 0);
        ctx.lineTo( 2000, 0);
        ctx.stroke();
        ctx.restore();

      } else if (shape instanceof CANNON.Cylinder) {
        // Cilindro del sprite muerto: círculo en pantalla
        const r = shape.radiusTop;
        ctx.beginPath();
        ctx.arc(bx, by, r, 0, Math.PI * 2);
        ctx.stroke();

      } else if (shape instanceof CANNON.ConvexPolyhedron) {
        // Silueta VTS: proyectar vértices
        ctx.beginPath();
        const verts = shape.vertices;
        // La silueta es un prisma: los primeros N son la cara frontal
        const half = Math.floor(verts.length / 2);
        for (let i = 0; i < half; i++) {
          const v = verts[i];
          const sx = bx + v.x;
          const sy = by - v.y;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }

    // Punto en el centro del cuerpo
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(bx, by, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Hook al loop de física: dibujar después de world.step
const _origCubeManagerUpdate = cubeManager.update.bind(cubeManager);
cubeManager.update = function(delta) {
  _origCubeManagerUpdate(delta);
  drawDebugColliders();
};

function vtsInterpLoop() {
  requestAnimationFrame(vtsInterpLoop);
  const now = performance.now();
  if (vtsModel.loaded && now - vtsModel.lastEventAt > 2000) vtsModel.loaded = false;
  if (now - lastInterpProcess < INTERP_MIN_MS) return;
  const dt = now - lastVtsInterp;
  lastVtsInterp = now;
  lastInterpProcess = now;
  if (vtsModel.loaded) interpolateVtsModel(dt);
}
requestAnimationFrame(vtsInterpLoop);
