const { ipcRenderer } = require('electron');
const stage = document.getElementById('stage');

window.vtsBridge = {
  loadToken:    () => ipcRenderer.invoke('vts-load-token'),
  saveToken:    (d) => ipcRenderer.invoke('vts-save-token', d),
  clearToken:   () => ipcRenderer.invoke('vts-clear-token'),
  onDiscovered: (cb) => ipcRenderer.on('vts-discovered', (_e, info) => cb(info))
};

var companionVRM = null;
window.dragCompanion = null;

const DPR = window.devicePixelRatio || 1;
let W = window.innerWidth;
let H = window.innerHeight;

window.addEventListener('resize', () => {
  W = window.innerWidth;
  H = window.innerHeight;
  actualizarY();
  reposicionarTorres();
});

// ============ HOJAS DE SPRITE ============
const img = new Image();       img.src = 'sprite.png';
const starImg = new Image();   starImg.src = 'star56.png';
img.onerror = () => console.error('Error cargando sprite.png');

// ═══ COIN TOWER ═══
const coinTowerImg = new Image(); coinTowerImg.src = 'coin_tower.png';
let coinTowerImgLoaded = false;
coinTowerImg.onload  = () => { coinTowerImgLoaded = true; console.log('[CoinTower] coin_tower.png cargado'); };
coinTowerImg.onerror = () => console.error('Error cargando coin_tower.png');

// ============ SPIDER ============
const spiderImg = new Image(); spiderImg.src = 'spider.png';
let spiderImgLoaded = false;
spiderImg.onload  = () => { spiderImgLoaded = true; console.log('[Spider] spider.png cargado'); };
spiderImg.onerror = () => console.error('Error cargando spider.png');

const FW = 256, FH = 256;
const SPRITE_W = FW / DPR;
const SPRITE_H = FH / DPR;
const SUELO = () => H - SPRITE_H;

const SIT_FEET_SINK = 2;

const SPEED_PX_S = 130;
const SPEED_CSS = SPEED_PX_S / DPR;
const FRAME_INTERVAL = 100;
const FRAME_MS = 1000 / 30;

const CUBE_LIFETIME_MS_VALUE = 10 * 60 * 1000;

// ═══ COIN TOWER ═══
const TOWER_W = 96;
const TOWER_H = 8;
const TOWER_CENTER_X = 120;

let loaded = { player: false, star: false };
let loopStarted = false;

img.onload = () => { loaded.player = true; actualizarY(); checkLoadedAndStart(); };
starImg.onload = () => { loaded.star = true; checkLoadedAndStart(); };
starImg.onerror = () => console.error('Error cargando star56.png');

function checkLoadedAndStart() {
  if (loaded.player && loaded.star && !loopStarted) {
    loopStarted = true;
    requestAnimationFrame(loop);
  }
}

function crearCanvasSprite(zIndex) {
  const canvas = document.createElement('canvas');
  canvas.width = FW; canvas.height = FH;
  canvas.className = 'sprite';
  canvas.style.width = SPRITE_W + 'px';
  canvas.style.height = SPRITE_H + 'px';
  canvas.style.zIndex = zIndex;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  stage.appendChild(canvas);
  return { canvas, ctx };
}

const SPRITE_Z_DEFAULT = 10000;

const playerSprite = crearCanvasSprite(String(SPRITE_Z_DEFAULT));
const playerCanvas = playerSprite.canvas;
const pctx = playerSprite.ctx;
const playerDrawn = { sx: -1, sy: -1, mirror: false };

function setSpriteZ(z) {
  const s = String(z);
  if (playerCanvas.style.zIndex !== s) playerCanvas.style.zIndex = s;
}

const Z_SWITCH_MARGIN = 40;

let sittingOnCube = null;

function spriteNearAnyCube(margin) {
  if (!window.cubeManager) return false;
  const sx1 = x - margin;
  const sx2 = x + SPRITE_W + margin;
  for (const c of window.cubeManager.cubes) {
    if (!c.visible || c.isCoin) continue;
    const cx1 = c.x;
    const cx2 = c.x + c.width;
    if (sx2 > cx1 && sx1 < cx2) return true;
  }
  return false;
}

function spriteWouldOverlapAt(px, margin, spriteW) {
  if (!window.cubeManager) return false;
  const sx1 = px - margin;
  const sx2 = px + spriteW + margin;
  for (const c of window.cubeManager.cubes) {
    if (!c.visible || c.isCoin) continue;
    const cx1 = c.x;
    const cx2 = c.x + c.width;
    if (sx2 > cx1 && sx1 < cx2) return true;
  }
  return false;
}

function findEmptyXForSprite(margin, spriteW) {
  const step = 20;
  const W_limit = W - spriteW;
  if (!spriteWouldOverlapAt(x, margin, spriteW)) return x;
  for (let d = step; d < W; d += step) {
    const lx = x - d;
    if (lx >= 0 && !spriteWouldOverlapAt(lx, margin, spriteW)) return lx;
    const rx = x + d;
    if (rx <= W_limit && !spriteWouldOverlapAt(rx, margin, spriteW)) return rx;
  }
  return null;
}

function findCubeUnderSprite() {
  if (!window.cubeManager) return null;
  const spriteCX = x + SPRITE_W / 2;
  const candidates = window.cubeManager.cubes
    .filter(c => c.visible && !c.isCoin)
    .filter(c => spriteCX >= c.x && spriteCX <= c.x + c.width);
  if (!candidates.length) return null;
  return candidates.sort((a, b) => a.y - b.y)[0];
}

function sitYOnCube(cube) {
  let topY;
  if (typeof cube.colliderTopY === 'number') {
    topY = cube.colliderTopY;
  } else {
    topY = cube.y + (cube.height || 0) * 0.19;
  }
  return topY - SPRITE_H + SIT_FEET_SINK;
}

function computeSitSpriteZ(topCube) {
  let maxZ = topCube.zIndex;
  const spriteCX = x + SPRITE_W / 2;
  if (window.cubeManager) {
    for (const c of window.cubeManager.cubes) {
      if (!c.visible) continue;
      if (spriteCX >= c.x && spriteCX <= c.x + c.width) {
        if (c.zIndex > maxZ) maxZ = c.zIndex;
      }
    }
  }
  return maxZ + 1;
}

function setSittingOnCube(cube) {
  if (sittingOnCube === cube) {
    if (cube) {
      y = sitYOnCube(cube);
      if (typeof cube._sitOffsetX === 'number') {
        const newX = cube.x + cube._sitOffsetX;
        x = Math.max(0, Math.min(W - SPRITE_W, newX));
      }
    }
    return;
  }
  if (sittingOnCube) sittingOnCube._sittingProtected = false;

  sittingOnCube = cube;

  if (cube) {
    cube._sittingProtected = true;
    cube._expiresAt = performance.now() + CUBE_LIFETIME_MS_VALUE;

    cube._sitOffsetX = x - cube.x;

    setSpriteZ(computeSitSpriteZ(cube));

    y = sitYOnCube(cube);
    state = 'sit';
    sitPhase = 'enter';
    currentAnim = 'sit';
    frame = 0;
    frameTimer = 0;
    stateTimer = 999999999;
    stateDuration = stateTimer;
  } else {
    setSpriteZ(SPRITE_Z_DEFAULT);
  }
}

let x = 20, y = 200, dir = 1;
let currentAnim = 'run', frame = 0, frameTimer = 0;
let state = 'walk';
let stateTimer = 0, stateDuration = 0, sitPhase = '';

let isDying = false;
let deathFrame = 0;
let deathFrameTimer = 0;
let lastDeathAt = 0;
const DEATH_FRAME_MS     = 100;
const DEATH_TOTAL_FRAMES = 6;
const DEATH_COOLDOWN_MS  = 1500;
const DEATH_MIN_VELOCITY = 300;

let revivePhase = 'off';
const REVIVE_SIT_LOOP_MS = 3000;

let deadHitActive = false;
let deadHitFrame = 0;
let deadHitFrameTimer = 0;
let deadHitCooldown = 0;
const DEAD_HIT_FRAME_MS = 100;
const DEAD_HIT_COOLDOWN_MS = 800;

let potionPhase = 'off';
let potionX = 0, potionY = 0;
let potionFrame = 0, potionFrameTimer = 0;
let potionCanvas = null, potionCtx = null;
let potionDrawnSx = -1, potionDrawnSy = -1, potionDrawnMirror = false;
const POTION_FALL_SPEED      = 2500;
const POTION_ANIM_FRAME_MS   = 50;
const POTION_REVIVE_FRAME_MS = 150;

const HEAD_RADIUS_FACTOR = 0.13;
const HEAD_POS_FACTOR    = 0.50;

const ANIMS = {
  idle:     { row: 0, frames: 4 },
  run:      { row: 1, frames: 6 },
  sit:      { row: 2, frames: 6 },
  stand:    { row: 3, frames: 6 },
  sit_loop: { row: 5, frames: 4 },
  idle_colgando: { row: 6, frames: 4 },
  izq_colgando:  { row: 7, frames: 2 },
  der_colgando:  { row: 8, frames: 2 },
  drag_right:    { row: 9, frames: 6 },
  push_prep:     { row: 10, frameIndices: [2, 4], oneShot: true },
  death:         { row: 11, frames: 6 },
  idle_colgado_muerto: { row: 12, frames: 1 },
  izq_colgando_muerto: { row: 13, frames: 1 },
  der_colgando_muerto: { row: 14, frames: 1 },
  sentado_muerto:      { row: 15, frames: 4 },
  golpear_muerto:      { row: 16, frames: 2 },
  pocion:              { row: 17, frames: 6 },
  pocion_beber:        { row: 18, frames: 4 },
  pocion_revivir:      { row: 19, frames: 6 },
  pocion_revivir_pre:  { row: 20, frames: 6 }
};
const STAR_ANIMS = {
  dropped:      { row: 0, frames: 2 },
  carried_idle: { row: 1, frames: 4 },
  carried_run:  { row: 2, frames: 6 }
};

function actualizarY() {
  if (isDying) {
    y = SUELO();
  } else if (sittingOnCube) {
    y = sitYOnCube(sittingOnCube);
  } else {
    y = SUELO();
  }
}
function setAnimation(animName, resetFrame = true) {
  if (currentAnim !== animName) {
    currentAnim = animName;
    if (resetFrame) { frame = 0; frameTimer = 0; }
  }
}
function nuevoEstado() {
  const r = Math.random();
  if (r < 0.5) { state = 'walk'; stateDuration = 3000 + Math.random()*3000; }
  else if (r < 0.8) { state = 'idle'; stateDuration = 2000 + Math.random()*2000; }
  else { state = 'sit'; stateDuration = 3000 + Math.random()*2000; sitPhase = 'enter'; setAnimation('sit'); }
  stateTimer = stateDuration;
}
function aplicarEstado() {
  if (state === 'walk') setAnimation('run');
  else if (state === 'idle') setAnimation('idle');
  else if (state === 'sit') setAnimation('sit');
  else if (state === 'stand') setAnimation('stand');
}
nuevoEstado(); aplicarEstado();

// ════════════════════════════════════════════════════════════
// COIN TOWER — UNA SOLA TORRE FIJA
// ════════════════════════════════════════════════════════════
const coinTower = { baseX: TOWER_CENTER_X, sprites: [] };

function crearSpriteTorre() {
  const canvas = document.createElement('canvas');
  canvas.width = 280;
  canvas.height = 23;
  canvas.className = 'sprite';
  canvas.style.width  = TOWER_W + 'px';
  canvas.style.height = TOWER_H + 'px';
  canvas.style.zIndex = '2';
  canvas.style.imageRendering = 'pixelated';
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  stage.appendChild(canvas);
  return { canvas, ctx };
}

function dibujarSpriteTorre(sprite) {
  if (!coinTowerImgLoaded) return;
  sprite.ctx.clearRect(0, 0, sprite.canvas.width, sprite.canvas.height);
  sprite.ctx.drawImage(coinTowerImg, 0, 0, 280, 23, 0, 0, 280, 23);
}

function posicionarTorre() {
  const baseLeft = coinTower.baseX - TOWER_W / 2;
  for (let i = 0; i < coinTower.sprites.length; i++) {
    const s = coinTower.sprites[i];
    const yPos = H - TOWER_H * (i + 1);
    s.canvas.style.transform = `translate3d(${baseLeft}px, ${yPos}px, 0)`;
    dibujarSpriteTorre(s);
  }
}

function reposicionarTorres() {
  posicionarTorre();
}

function spawnCoinTowerAt(_centerX) {
  const sprite = crearSpriteTorre();
  coinTower.sprites.push(sprite);
  posicionarTorre();
  console.log('[CoinTower] Altura=' + coinTower.sprites.length);
}

// ════════════════════════════════════════════════════════════

// ============================================================
// ESTRELLAS
// ============================================================
let stars = [];
let starPhase = 'off';
let targetX = null;
let activeFallingStar = null;

const STAR_FALL_GRAVITY   = 3000;
const STAR_FALL_MAX_SPEED = 3000;

function hasStar() { return stars.some(s => s.attached); }

function crearEstrellaCayendo(px) {
  const sprite = crearCanvasSprite('1');
  const star = {
    x: px, y: -SPRITE_H,
    falling: true,
    vy: 0,
    attached: false,
    droppedFrame: 0,
    canvas: sprite.canvas, ctx: sprite.ctx,
    drawn: { sx: -1, sy: -1, mirror: false }
  };
  stars.push(star);
  return star;
}

function eliminarEstrella(star) {
  star.canvas.remove();
  const i = stars.indexOf(star);
  if (i >= 0) stars.splice(i, 1);
}
function soltarEstrella(px, py) {
  for (let s of stars) {
    if (s.attached) {
      s.attached = false;
      s.x = px; s.y = SUELO();
      s.droppedFrame = Math.floor(Math.random() * 2);
      s.canvas.style.zIndex = '1';
      s.drawn.sx = -1;
      return true;
    }
  }
  return false;
}
function moverHacia(target, move) {
  if (x < target) { x += move; dir = 1; if (x > target) x = target; }
  else if (x > target) { x -= move; dir = -1; if (x < target) x = target; }
  return x === target;
}
function elegirZona() {
  const zonaAncho = W / 4;
  const r = Math.random();
  let zona;
  if (r < 0.25) zona = 0;
  else if (r < 0.50) zona = 1;
  else if (r < 0.75) zona = 2;
  else zona = 3;
  const minX = zona * zonaAncho;
  const maxX = (zona + 1) * zonaAncho - SPRITE_W;
  return minX + Math.random() * (maxX - minX);
}
let destinoX = null;

// 👇 Devuelve true si el sprite tiene una estrella en la mano (bloquea recogida de moneda)
function carryingStar() {
  return starPhase === 'on';
}

window.lanzarEstrellaVTS = function (notifyVTS = false) {
  if (!loaded.star) return;
  // (Eliminamos el 'if (isDying) return;' para que puedan caer aunque esté muerto)

  if (starPhase === 'on') {
    const maxX = (W / 4) - SPRITE_W;
    targetX = Math.random() * maxX;
    starPhase = 'going-left';
    if (coinPhase === 'off' && !isDying) {
      state = 'walk'; stateDuration = 999999; stateTimer = stateDuration;
      setAnimation('run'); destinoX = null;
    }
    if (notifyVTS && window.vts?.authenticated) {
      window.vts.triggerHotkey?.('STAR_DROP').catch(() => {});
    }
    return;
  }
  if (starPhase === 'going' || starPhase === 'going-left') {
    return;
  }

  if (pushPhase !== 'off') abortarEmpuje();
  if (sittingOnCube) setSittingOnCube(null);

  let spawnX;
  if (window.vtsModel && window.vtsModel.loaded) {
    spawnX = window.vtsModel.cx - SPRITE_W / 2;
  } else {
    spawnX = W / 2 - SPRITE_W / 2;
  }
  spawnX = Math.max(0, Math.min(W - SPRITE_W, spawnX));

  activeFallingStar = crearEstrellaCayendo(spawnX);
  starPhase = 'falling';

  if (coinPhase === 'off' && !isDying) {
    state = 'idle';
    stateDuration = 2000 + Math.random() * 2000;
    stateTimer = stateDuration;
    setAnimation('idle');
    destinoX = null;
  }

  if (notifyVTS && window.vts?.authenticated) {
    window.vts.triggerHotkey?.('STAR_SPAWN').catch(() => {});
  }
  console.log('[Star] ⭐ Cayendo desde arriba de VTS x=' + spawnX.toFixed(0));
};

// ============================================================
// EMPUJE
// ============================================================
let pushPhase = 'off';
let pushTargetSpriteX = null;
let pushDraggedDistance = 0;
let pushDragDistanceGoal = 0;
let pushPrepElapsed = 0;
let pushCube = null;
let pushZApplied = false;
let pushEmptyX = null;

const PUSH_CENTER_OFFSET = 120;
const PUSH_DIST_MIN = 200;
const PUSH_DIST_MAX = 700;
const PUSH_SPEED_FACTOR = 0.35;
const PUSH_PREP_FRAME_MS = 100;
const PUSH_PREP_TOTAL_MS = PUSH_PREP_FRAME_MS * 2;

function iniciarEmpuje() {
  if (isDying) return;
  if (!loaded.player) return;
  if (pushPhase !== 'off') return;
  if (starPhase === 'going' || starPhase === 'going-left') return;
  if (coinPhase !== 'off') return;
  if (isDragging && dragTarget === 'companion') return;
  if (!window.cubeManager) return;

  if (sittingOnCube) {
    setSittingOnCube(null);
    state = 'idle'; stateDuration = 2000 + Math.random()*2000;
    stateTimer = stateDuration; setAnimation('idle');
  }

  const target = window.cubeManager.findPushTarget(SPRITE_W, PUSH_CENTER_OFFSET);
  if (!target) { console.log('[Push] No hay cubo empujable'); return; }

  pushCube = target;
  const desiredSpriteX = target.cubeCx + PUSH_CENTER_OFFSET - SPRITE_W / 2;
  if (desiredSpriteX + SPRITE_W > W) { pushCube = null; return; }

  pushTargetSpriteX = Math.max(0, Math.min(W - SPRITE_W, desiredSpriteX));
  pushZApplied = false;
  pushEmptyX = null;

  state = 'walk';
  stateDuration = 999999;
  stateTimer = stateDuration;
  destinoX = null;
  setAnimation('run');

  if (!spriteNearAnyCube(Z_SWITCH_MARGIN)) {
    setSpriteZ(pushCube.zIndex + 1);
    pushZApplied = true;
    pushPhase = 'going';
    dir = (pushTargetSpriteX > x) ? 1 : -1;
    return;
  }

  const emptyX = findEmptyXForSprite(Z_SWITCH_MARGIN, SPRITE_W);
  if (emptyX === null || Math.abs(emptyX - x) < 2) {
    setSpriteZ(pushCube.zIndex + 1);
    pushZApplied = true;
    pushPhase = 'going';
    dir = (pushTargetSpriteX > x) ? 1 : -1;
    return;
  }

  pushEmptyX = emptyX;
  pushPhase = 'going-to-empty';
  dir = (emptyX > x) ? 1 : -1;
}

function abortarEmpuje() {
  if (pushCube && pushCube.stopBeingPushed) pushCube.stopBeingPushed();
  pushPhase = 'off';
  pushTargetSpriteX = null;
  pushPrepElapsed = 0;
  pushCube = null;
  pushZApplied = false;
  pushEmptyX = null;
  setSpriteZ(SPRITE_Z_DEFAULT);
  nuevoEstado();
  aplicarEstado();
}

// ============================================================
// POCIÓN
// ============================================================
function drawPotionFrame(frameIdx, row, mirror) {
  const sx = frameIdx * FW;
  const sy = row * FH;
  if (potionDrawnSx === sx && potionDrawnSy === sy && potionDrawnMirror === mirror) {
    potionCanvas.style.transform = `translate3d(${potionX}px, ${potionY}px, 0)`;
    return;
  }
  potionCtx.clearRect(0, 0, FW, FH);
  if (mirror) {
    potionCtx.save(); potionCtx.scale(-1, 1);
    potionCtx.drawImage(img, sx, sy, FW, FH, -FW, 0, FW, FH);
    potionCtx.restore();
  } else {
    potionCtx.drawImage(img, sx, sy, FW, FH, 0, 0, FW, FH);
  }
  potionDrawnSx = sx; potionDrawnSy = sy; potionDrawnMirror = mirror;
  potionCanvas.style.transform = `translate3d(${potionX}px, ${potionY}px, 0)`;
}

window.lanzarPocion = function () {
  if (!loaded.player) return;
  if (!isDying) return;
  if (deadHitActive) return;
  if (revivePhase !== 'off') return;
  if (potionPhase !== 'off') return;
  if (isDragging && dragTarget === 'player') return;
  if (frame < DEATH_TOTAL_FRAMES - 1) return;

  if (!potionCanvas) {
    const s = crearCanvasSprite('99999');
    potionCanvas = s.canvas;
    potionCtx = s.ctx;
    potionCanvas.style.display = 'none';
  }
  potionCanvas.style.display = '';
  potionCanvas.style.zIndex = '99999';

  potionX = x;
  potionY = -SPRITE_H;
  potionFrame = 0;
  potionFrameTimer = 0;
  potionDrawnSx = -1; potionDrawnSy = -1; potionDrawnMirror = false;
  potionPhase = 'falling';

  drawPotionFrame(0, ANIMS.pocion.row, dir === -1);
  console.log('[Potion] 🧪 Lanzada en x=' + potionX.toFixed(0));
};

function startPotionRevive() {
  if (window.cubeManager && window.cubeManager.clearDeadSpriteCollider) {
    window.cubeManager.clearDeadSpriteCollider();
  }
  if (window._deadHeadCube) {
    const c = window._deadHeadCube;
    if (c.visible && typeof window._deadHeadCubePrevZ === 'number') {
      c.zIndex = window._deadHeadCubePrevZ;
      c.canvas.style.zIndex = String(window._deadHeadCubePrevZ);
    }
    window._deadHeadCube = null;
    window._deadHeadCubePrevZ = null;
  }

  revivePhase = 'potion_revivir_pre';
  currentAnim = 'pocion_revivir_pre';
  frame = 0;
  frameTimer = 0;
  deadHitActive = false;
  console.log('[Potion] 🧪 Reviviendo fase 1 (row 20)...');
}

function updatePotion(delta) {
  if (potionPhase === 'off') return;

  if (potionPhase === 'falling') {
    potionX = x;
    potionY += POTION_FALL_SPEED * (delta / 1000);
    const targetY = y;

    if (potionY >= targetY) {
      potionY = targetY;
      potionPhase = 'anim18';
      potionFrame = 0;
      potionFrameTimer = 0;
      drawPotionFrame(0, ANIMS.pocion.row, dir === -1);
    } else {
      potionCanvas.style.transform = `translate3d(${potionX}px, ${potionY}px, 0)`;
    }
    return;
  }

  if (potionPhase === 'anim18') {
    potionFrameTimer += delta;
    if (potionFrameTimer >= POTION_ANIM_FRAME_MS) {
      potionFrameTimer = 0;
      potionFrame++;
      if (potionFrame >= ANIMS.pocion.frames) {
        potionFrame = 0;
        potionPhase = 'anim19';
        drawPotionFrame(0, ANIMS.pocion_beber.row, dir === -1);
      } else {
        drawPotionFrame(potionFrame, ANIMS.pocion.row, dir === -1);
      }
    }
    return;
  }

  if (potionPhase === 'anim19') {
    potionFrameTimer += delta;
    if (potionFrameTimer >= POTION_ANIM_FRAME_MS) {
      potionFrameTimer = 0;
      potionFrame++;
      if (potionFrame >= ANIMS.pocion_beber.frames) {
        potionPhase = 'off';
        potionCanvas.style.display = 'none';
        potionDrawnSx = -1;
        if (isDying && revivePhase === 'off') {
          startPotionRevive();
        }
      } else {
        drawPotionFrame(potionFrame, ANIMS.pocion_beber.row, dir === -1);
      }
    }
  }
}

function cancelarPocion() {
  if (potionPhase !== 'off') {
    potionPhase = 'off';
    if (potionCanvas) potionCanvas.style.display = 'none';
    potionDrawnSx = -1;
  }
}

// ============================================================
// COIN COLLECTION
// ============================================================
let coinPhase = 'off';
let carriedCoin = null;
let coinTargetX = null;
let coinPhaseElapsed = 0;
const COIN_CARRY_TIMEOUT_MS = 15000;
const COIN_GOTO_TIMEOUT_MS  = 15000;

// 👇 La moneda NO se puede empezar si el sprite lleva una estrella (starPhase === 'on').
// Primero tiene que dejar la estrella en el rincón.
function canStartCoinCollection() {
  if (isDying) return false;
  if (pushPhase !== 'off') return false;
  if (starPhase === 'going' || starPhase === 'going-left') return false;
  if (starPhase === 'on') return false;   // lleva estrella → debe soltarla antes
  if (coinPhase !== 'off') return false;
  if (sittingOnCube) return false;
  if (isDragging) return false;
  return true;
}

function findSettledCoinToCollect() {
  if (!window.cubeManager) return null;

  let best = null;
  let bestDist = Infinity;
  for (const c of window.cubeManager.cubes) {
    if (!c.isCoin || !c.visible) continue;
    if (c._beingCarried || c._targeted) continue;
    if (c._justDropped) continue;
    
    if (!c._hasLandedAt) continue;
    if (performance.now() - c._hasLandedAt < 1000) continue;
    if (c.cubeCy < H - 300) continue;

    const d = Math.abs(c.cubeCx - (x + SPRITE_W / 2));
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function startCoinCollection(coin) {
  carriedCoin = coin;
  coin._targeted = true;
  coinTargetX = coin.cubeCx;

  coinPhase = 'going-to-coin';
  coinPhaseElapsed = 0;
  state = 'walk';
  stateDuration = 999999;
  stateTimer = stateDuration;
  sitPhase = '';
  setAnimation('run');
  destinoX = null;
  dir = (coinTargetX > x + SPRITE_W / 2) ? 1 : -1;
}

function startCarryingCoin() {
  if (carriedCoin) {
    carriedCoin._targeted = false;
    carriedCoin._beingCarried = true;
    
    carriedCoin.canvas.style.zIndex = String(SPRITE_Z_DEFAULT + 1);

    if (window.cubeManager && window.cubeManager.removeBodyFromWorld) {
      window.cubeManager.removeBodyFromWorld(carriedCoin);
    }
    if (carriedCoin.body) {
      carriedCoin.body.type = CANNON.Body.KINEMATIC;
      carriedCoin.body.collisionResponse = false;
      carriedCoin.body.updateMassProperties();
      carriedCoin.body.velocity.setZero();
      carriedCoin.body.angularVelocity.setZero();
      carriedCoin.body.quaternion.set(0, 0, 0, 1);
    }
  }
  coinPhase = 'carrying';
  coinPhaseElapsed = 0;
  dir = -1;
  state = 'walk';
  stateDuration = 999999;
  stateTimer = stateDuration;
  setAnimation('run');
  destinoX = null;
}

function finishCarryingCoin() {
  if (carriedCoin) {
    if (carriedCoin.body) {
      carriedCoin.body.type = CANNON.Body.DYNAMIC;
      carriedCoin.body.collisionResponse = true;
      carriedCoin.body.updateMassProperties();
      carriedCoin.body.velocity.setZero();
      carriedCoin.body.angularVelocity.setZero();
      carriedCoin.body.wakeUp();
    }
    if (window.cubeManager && window.cubeManager.addBodyToWorld) {
      window.cubeManager.addBodyToWorld(carriedCoin);
    }
    carriedCoin._beingCarried = false;
    carriedCoin._targeted = false;
    carriedCoin._justDropped = true;
    carriedCoin._hasLandedAt = 0;
    const dropX = TOWER_CENTER_X - carriedCoin.width / 2;
    const dropY = H - carriedCoin.height;
    carriedCoin.x = dropX;
    carriedCoin.y = dropY;
    if (carriedCoin.body) {
      carriedCoin.body.position.set(TOWER_CENTER_X, -(dropY + carriedCoin.height / 2), 0);
      carriedCoin.body.aabbNeedsUpdate = true;
    }
    carriedCoin._expiresAt = performance.now() + 100;
    carriedCoin = null;
  }
  coinPhase = 'off';
  coinPhaseElapsed = 0;
  coinTargetX = null;

  state = 'walk';
  stateDuration = 2500 + Math.random() * 1500;
  stateTimer = stateDuration;
  sitPhase = '';
  setAnimation('run');
  destinoX = Math.random() * W * 0.5 + W * 0.3;
  dir = 1;

  if (starPhase === 'waiting') {
    resumeWaitingStar();
  }
}

// 👇 Suelta la moneda donde esté (sin torre, sin expirar). Útil al morir.
function dropCarriedCoin() {
  if (!carriedCoin) {
    coinPhase = 'off';
    coinPhaseElapsed = 0;
    coinTargetX = null;
    return;
  }
  const c = carriedCoin;
  c._targeted = false;
  c._beingCarried = false;
  c._justDropped = true;   // no la vuelve a coger inmediatamente
  c._hasLandedAt = 0;
  // No tocamos _expiresAt: la moneda cae y se queda tirada (sin torre).
  // c._expiresAt = 0;  <--- ESTA LÍNEA ESTABA ROMPIENDO TODO
  if (c.body) {
    c.body.type = CANNON.Body.DYNAMIC;
    c.body.collisionResponse = true;
    c.body.updateMassProperties();
    c.body.velocity.setZero();
    c.body.angularVelocity.setZero();
    c.body.wakeUp();
  }
  if (window.cubeManager && window.cubeManager.addBodyToWorld) {
    window.cubeManager.addBodyToWorld(c);
  }
  carriedCoin = null;
  coinPhase = 'off';
  coinPhaseElapsed = 0;
  coinTargetX = null;
}

function abortCoinCollection() {
  if (carriedCoin) {
    carriedCoin._targeted = false;
    carriedCoin._beingCarried = false;
    if (carriedCoin.body) {
      carriedCoin.body.type = CANNON.Body.DYNAMIC;
      carriedCoin.body.collisionResponse = true;
      carriedCoin.body.updateMassProperties();
      carriedCoin.body.velocity.setZero();
      carriedCoin.body.angularVelocity.setZero();
      carriedCoin.body.wakeUp();
    }
    if (window.cubeManager && window.cubeManager.addBodyToWorld) {
      window.cubeManager.addBodyToWorld(carriedCoin);
    }
    carriedCoin = null;
  }
  coinPhase = 'off';
  coinPhaseElapsed = 0;
  coinTargetX = null;

  if (starPhase === 'waiting') {
    resumeWaitingStar();
  }
}

function resumeWaitingStar() {
  if (starPhase !== 'waiting') return;
  let closest = null, minDist = Infinity;
  for (let s of stars) {
    if (!s.attached && !s.falling && s.y === SUELO()) {
      const d = Math.abs(s.x - x);
      if (d < minDist) { minDist = d; closest = s; }
    }
  }
  if (closest) {
    targetX = closest.x;
    starPhase = 'going';
    state = 'walk';
    stateDuration = 999999;
    stateTimer = stateDuration;
    setAnimation('run');
    destinoX = null;
    console.log('[Star] Reanudando búsqueda tras moneda');
  } else {
    starPhase = 'off';
  }
}

// 👇 Suelta la estrella que lleva en la mano (sin efectos extra)
function dropCarriedStar() {
  if (starPhase === 'on') {
    soltarEstrella(x, SUELO());
  }
  if (starPhase === 'on' || starPhase === 'going' || starPhase === 'going-left' || starPhase === 'waiting' || starPhase === 'falling') {
    starPhase = 'off';
    targetX = null;
  }
}

// ============================================================
// TECLADO
// ============================================================
document.addEventListener('keydown', (e) => {
  if (isDying) return;
  if (e.shiftKey && e.key === 'K') { e.preventDefault(); iniciarEmpuje(); return; }
  if (!(e.shiftKey && e.key === 'L')) return;
  e.preventDefault();

  if (starPhase === 'falling') return;

  if (starPhase === 'going' || starPhase === 'going-left') {
    if (starPhase === 'going') {
      if (activeFallingStar && !activeFallingStar.attached) {
        eliminarEstrella(activeFallingStar);
        activeFallingStar = null;
      }
    } else if (starPhase === 'going-left') {
      if (hasStar()) soltarEstrella(x, SUELO());
    }
    starPhase = 'off'; targetX = null; destinoX = null;
    nuevoEstado(); aplicarEstado();
    return;
  }

  lanzarEstrellaVTS(true);
});

let dragMoving = false;
let isDragging = false;
let dragTarget = null;
let dragStar = null;
let dragOffsetX = 0, dragOffsetY = 0;
let playerDragPrevX = 0;

// ============================================================
// UPDATE
// ============================================================
function update(delta) {
  const move = SPEED_CSS * (delta / 1000);

  for (let s of stars) {
    if (s.falling) {
      s.vy = Math.min(s.vy + STAR_FALL_GRAVITY * (delta / 1000), STAR_FALL_MAX_SPEED);
      s.y += s.vy * (delta / 1000);
      s.droppedFrame = Math.floor(performance.now() / 80) % 2;

      if (s.y >= SUELO()) {
        s.y = SUELO();
        s.falling = false;
        s.vy = 0;
        s.droppedFrame = Math.floor(Math.random() * 2);

        if (starPhase === 'falling') {
          if (isDying) {
            // Si está muerto, la estrella se queda esperando en el suelo
            starPhase = 'waiting';
            console.log('[Star] Estrella esperando (sprite muerto)');
          } else if (coinPhase !== 'off' || carryingStar()) {
            // El sprite está ocupado con moneda o ya lleva estrella: la nueva espera
            starPhase = 'waiting';
            console.log('[Star] Estrella esperando');
          } else {
            targetX = s.x;
            starPhase = 'going';
            state = 'walk';
            stateDuration = 999999;
            stateTimer = stateDuration;
            setAnimation('run');
            destinoX = null;
          }
        }
      }
    }
  }

  updateSpider(delta);
  updatePotion(delta);

  for (let s of stars) {
    if (!s.attached && !s.falling && !(isDragging && dragTarget === 'star' && dragStar === s)) {
      s.y = SUELO();
    }
  }
  if (window.cubeManager && window.cubeManager.update) window.cubeManager.update(delta);
  // Render de cubos con el renderer compartido (1 solo contexto WebGL)
  if (window.cubeManager) {
    for (const c of window.cubeManager.cubes) {
      if (c.renderToCanvas) {
        try { c.renderToCanvas(); } catch (e) { console.error('[Cube render]', e); }
      }
    }
  }
  checkCubeHitSprite();

  if (coinPhase !== 'off') {
    const abortar =
      isDying ||
      (isDragging && dragTarget === 'player') ||
      (isDragging && dragTarget === 'companion' && window.dragCompanion === carriedCoin);
    if (abortar) abortCoinCollection();
  }

  if (starPhase === 'going' || starPhase === 'going-left') {
    if (targetX === null) {
      if (starPhase === 'going-left' && hasStar()) soltarEstrella(x, SUELO());
      starPhase = 'off'; destinoX = null;
      nuevoEstado(); aplicarEstado();
    } else {
      if (state !== 'walk') {
        state = 'walk'; stateDuration = 999999; stateTimer = stateDuration;
        setAnimation('run');
      }
      if (moverHacia(targetX, move)) {
        if (starPhase === 'going') {
          let closest = null, minDist = Infinity;
          for (let s of stars) {
            if (!s.attached && !s.falling && s.y === SUELO()) {
              const d = Math.abs(s.x - x);
              if (d < minDist) { minDist = d; closest = s; }
            }
          }
          if (closest && minDist < 50) {
            closest.attached = true;
            closest.canvas.style.zIndex = String(SPRITE_Z_DEFAULT + 1);
            if (closest === activeFallingStar) activeFallingStar = null;
            starPhase = 'on'; targetX = null;
            const r = Math.random();
            if (r < 0.5) { state = 'walk'; stateDuration = 3000 + Math.random()*3000; setAnimation('run'); }
            else { state = 'idle'; stateDuration = 2000 + Math.random()*2000; setAnimation('idle'); }
            stateTimer = stateDuration; destinoX = null;
          } else {
            starPhase = 'off'; targetX = null; destinoX = null;
            nuevoEstado(); aplicarEstado();
          }
        } else if (starPhase === 'going-left') {
          if (hasStar()) soltarEstrella(x, SUELO());
          starPhase = 'off'; targetX = null; destinoX = null;
          nuevoEstado(); aplicarEstado();
        }
      }
    }
    
    frameTimer += delta;
    if (frameTimer >= FRAME_INTERVAL) {
      frameTimer = 0;
      const anim = ANIMS[currentAnim];
      if (anim && anim.frames) frame = (frame + 1) % anim.frames;
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return; 
  }

  if (coinPhase !== 'off') {
    coinPhaseElapsed += delta;

    const timeout = (coinPhase === 'going-to-coin') ? COIN_GOTO_TIMEOUT_MS : COIN_CARRY_TIMEOUT_MS;
    if (coinPhaseElapsed > timeout) {
      abortCoinCollection();
      return;
    }

    if (coinPhase === 'going-to-coin' && carriedCoin) {
      coinTargetX = carriedCoin.cubeCx;
      const targetSpriteX = Math.max(0, Math.min(W - SPRITE_W, coinTargetX - SPRITE_W / 2));
      state = 'walk';
      setAnimation('run');
      dir = (targetSpriteX > x) ? 1 : -1;
      if (moverHacia(targetSpriteX, move)) {
        startCarryingCoin();
      }
    } else if (coinPhase === 'carrying' && carriedCoin) {
      const targetSpriteX = Math.max(0, Math.min(W - SPRITE_W, TOWER_CENTER_X + 35 - SPRITE_W / 2));
      state = 'walk';
      setAnimation('run');
      dir = -1;

      const coinCenterX = (x + SPRITE_W / 2) - 25; 
      const coinCenterY = y + SPRITE_H - 50; 
      
      if (carriedCoin.body) {
        carriedCoin.body.position.set(coinCenterX, -coinCenterY, 0);
        carriedCoin.body.velocity.setZero();
        carriedCoin.body.angularVelocity.setZero();
        carriedCoin.body.quaternion.setFromEuler(0, Math.PI / -10, 0);
        carriedCoin.body.aabbNeedsUpdate = true;
      }
      carriedCoin.x = coinCenterX - carriedCoin.width / 2;
      carriedCoin.y = coinCenterY - carriedCoin.height / 2;
      
      carriedCoin.canvas.style.zIndex = String(SPRITE_Z_DEFAULT + 1);

      if (moverHacia(targetSpriteX, move)) {
        finishCarryingCoin();
      }
    }

    frameTimer += delta;
    if (frameTimer >= FRAME_INTERVAL) {
      frameTimer = 0;
      const anim = ANIMS[currentAnim];
      if (anim && anim.frames) frame = (frame + 1) % anim.frames;
    }

    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  // 👇 Si lleva una estrella ('on') y hay una moneda en el suelo → ir a dejar la estrella al rincón
  if (starPhase === 'on' && coinPhase === 'off' && !isDying) {
    const coin = findSettledCoinToCollect();
    if (coin) {
      const maxX = (W / 4) - SPRITE_W;
      targetX = Math.random() * maxX;
      starPhase = 'going-left';
      state = 'walk'; stateDuration = 999999; stateTimer = stateDuration;
      setAnimation('run'); destinoX = null;
      console.log('[Star] Dejando estrella en el rincón para poder recoger moneda');
      // No retornamos: dejamos que el bloque de 'going' del próximo frame lo maneje
    }
  }

  if (starPhase === 'waiting' && coinPhase === 'off' && !isDying) {
    resumeWaitingStar();
  }

  if (canStartCoinCollection()) {
    const coin = findSettledCoinToCollect();
    if (coin) startCoinCollection(coin);
  }

  if (isDragging && dragTarget === 'player') {
    frameTimer += delta;
    if (frameTimer >= FRAME_INTERVAL) {
      frameTimer = 0;
      const anim = ANIMS[currentAnim];
      if (anim && anim.frames > 1) frame = (frame + 1) % anim.frames;
    }
    if (!dragMoving) {
      if (isDying) {
        if (currentAnim !== 'idle_colgado_muerto') setAnimation('idle_colgado_muerto');
      } else {
        if (currentAnim !== 'idle_colgando') setAnimation('idle_colgando');
      }
    }
    dragMoving = false;
    setSpriteZ(SPRITE_Z_DEFAULT);
    return;
  }

  if (isDying && deadHitActive) {
    deadHitFrameTimer += delta;
    const totalMs = ANIMS.golpear_muerto.frames * DEAD_HIT_FRAME_MS;
    if (deadHitFrameTimer >= totalMs) {
      deadHitActive = false;
      deadHitFrameTimer = 0;
      currentAnim = 'death';
      frame = DEATH_TOTAL_FRAMES - 1;
      frameTimer = 0;
      deathFrameTimer = 0;
    } else {
      frame = Math.min(
        ANIMS.golpear_muerto.frames - 1,
        Math.floor(deadHitFrameTimer / DEAD_HIT_FRAME_MS)
      );
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  if (isDying && revivePhase === 'sit_muerto') {
    frameTimer += delta;
    if (frameTimer >= FRAME_INTERVAL) {
      frameTimer = 0;
      frame++;
      if (frame >= ANIMS.sentado_muerto.frames) {
        isDying = false;
        revivePhase = 'off';
        state = 'sit';
        sitPhase = 'loop';
        currentAnim = 'sit_loop';
        frame = 0;
        frameTimer = 0;
        stateTimer = REVIVE_SIT_LOOP_MS;
        stateDuration = stateTimer;

        // 👇 Despertar al sprite para que busque lo que quedó tirado
        if (window.cubeManager) {
          const coin = findSettledCoinToCollect();
          if (coin) {
            startCoinCollection(coin);
          } else {
            // Si no hay monedas, buscamos cualquier estrella que esté tirada en el suelo
            const star = stars.find(s => !s.attached && !s.falling);
            if (star) {
              targetX = star.x;
              starPhase = 'going';
              state = 'walk';
              stateDuration = 999999;
              stateTimer = stateDuration;
              setAnimation('run');
              destinoX = null;
            }
          }
        }
      }
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  if (isDying && revivePhase === 'potion_revivir_pre') {
    frameTimer += delta;
    if (frameTimer >= POTION_REVIVE_FRAME_MS) {
      frameTimer = 0;
      frame++;
      if (frame >= ANIMS.pocion_revivir_pre.frames) {
        revivePhase = 'potion_revivir';
        currentAnim = 'pocion_revivir';
        frame = 0;
        frameTimer = 0;
      }
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  if (isDying && revivePhase === 'potion_revivir') {
    frameTimer += delta;
    if (frameTimer >= POTION_REVIVE_FRAME_MS) {
      frameTimer = 0;
      frame++;
      if (frame >= ANIMS.pocion_revivir.frames) {
        isDying = false;
        revivePhase = 'off';
        state = 'idle';
        currentAnim = 'idle';
        frame = 0;
        frameTimer = 0;
        stateTimer = 2000 + Math.random() * 2000;
        stateDuration = stateTimer;
        destinoX = null;
        setSpriteZ(SPRITE_Z_DEFAULT);
        
        // 👇 Despertar al sprite para que busque lo que quedó tirado
        if (window.cubeManager) {
          const coin = findSettledCoinToCollect();
          if (coin) {
            startCoinCollection(coin); // Prioridad: Monedas
          } else {
            // Si no hay monedas, buscamos cualquier estrella tirada en el suelo
            const fallenStar = stars.find(s => !s.attached && !s.falling);
            if (fallenStar) {
              targetX = fallenStar.x;
              starPhase = 'going';
              state = 'walk';
              stateDuration = 999999;
              stateTimer = stateDuration;
              setAnimation('run');
              destinoX = null;
            }
          }
        }
      }
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  if (isDying) {
    if (frame < DEATH_TOTAL_FRAMES - 1) {
      deathFrameTimer += delta;
      while (deathFrameTimer >= DEATH_FRAME_MS && frame < DEATH_TOTAL_FRAMES - 1) {
        deathFrameTimer -= DEATH_FRAME_MS;
        frame++;
      }
    }
    if (frame >= DEATH_TOTAL_FRAMES - 1) {
      frame = DEATH_TOTAL_FRAMES - 1;
      deathFrameTimer = 0;
    }
    for (let s of stars) { if (s.attached) s.x = x; }
    return;
  }

  if (sittingOnCube) {
    if (!sittingOnCube.visible) {
      setSittingOnCube(null);
      state = 'idle'; stateDuration = 2000 + Math.random()*2000;
      stateTimer = stateDuration; setAnimation('idle');
    } else {
      if (typeof sittingOnCube._sitOffsetX === 'number') {
        const newX = sittingOnCube.x + sittingOnCube._sitOffsetX;
        x = Math.max(0, Math.min(W - SPRITE_W, newX));
      }
      y = sitYOnCube(sittingOnCube);
      setSpriteZ(computeSitSpriteZ(sittingOnCube));
      sittingOnCube._expiresAt = performance.now() + CUBE_LIFETIME_MS_VALUE;

      frameTimer += delta;
      if (frameTimer >= FRAME_INTERVAL) {
        frameTimer = 0;
        if (sitPhase === 'enter') {
          frame = (frame + 1) % ANIMS.sit.frames;
          if (frame === 5) { sitPhase = 'loop'; setAnimation('sit_loop'); frame = 0; }
        } else {
          frame = (frame + 1) % ANIMS.sit_loop.frames;
        }
      }
      for (let s of stars) { if (s.attached) s.x = x; }
      return;
    }
  }

  if (pushPhase !== 'off') {
    const c = pushCube;
    if (!c || !c.body || !c.visible) {
      abortarEmpuje();
    } else if (pushPhase === 'going-to-empty') {
      state = 'walk';
      setAnimation('run');
      dir = (pushEmptyX > x) ? 1 : -1;
      if (moverHacia(pushEmptyX, move)) {
        if (pushCube) setSpriteZ(pushCube.zIndex + 1);
        pushZApplied = true;
        pushEmptyX = null;
        pushPhase = 'going';
        dir = (pushTargetSpriteX > x) ? 1 : -1;
      }
    } else if (pushPhase === 'going') {
      state = 'walk';
      setAnimation('run');
      if (moverHacia(pushTargetSpriteX, move)) {
        pushPhase = 'preparing';
        pushPrepElapsed = 0;
        frame = 0; frameTimer = 0;
        setAnimation('push_prep');
        dir = -1;
      }
    } else if (pushPhase === 'preparing') {
      state = 'walk';
      setAnimation('push_prep');
      dir = -1;

      pushPrepElapsed += delta;
      const animPrep = ANIMS.push_prep;
      const totalFrames = animPrep.frameIndices.length;
      frame = Math.min(Math.floor(pushPrepElapsed / PUSH_PREP_FRAME_MS), totalFrames - 1);
      frameTimer = 0;

      if (pushPrepElapsed >= PUSH_PREP_TOTAL_MS) {
        pushPhase = 'dragging';
        pushDraggedDistance = 0;

        const cubeSpace   = Math.max(30, c.x - 20);
        const spriteSpace = Math.max(30, x - 20);
        const maxDist = Math.min(cubeSpace, spriteSpace);
        const desired = PUSH_DIST_MIN + Math.random() * (PUSH_DIST_MAX - PUSH_DIST_MIN);
        pushDragDistanceGoal = Math.max(30, Math.min(desired, maxDist));

        setAnimation('drag_right');
        frame = 0; frameTimer = 0;
        dir = -1;
        if (c.startBeingPushed) c.startBeingPushed();
      }
    } else if (pushPhase === 'dragging') {
      if (!c.beingPushed) {
        abortarEmpuje();
      } else {
        state = 'walk';
        setAnimation('drag_right');
        dir = -1;

        const dragMove = move * PUSH_SPEED_FACTOR;
        const newX = Math.max(0, x - dragMove);
        pushDraggedDistance += (x - newX);
        x = newX;

        const newCubeX = (x + SPRITE_W / 2) - PUSH_CENTER_OFFSET - c.width / 2;
        if (c.pushTo) c.pushTo(newCubeX);

        if (pushDraggedDistance >= pushDragDistanceGoal || newCubeX <= 0 || x <= 0) {
          if (c.stopBeingPushed) c.stopBeingPushed();
          pushPhase = 'off';
          pushTargetSpriteX = null;
          pushCube = null;
          pushZApplied = false;
          setSpriteZ(SPRITE_Z_DEFAULT);
          nuevoEstado();
          aplicarEstado();
        }
      }
    }
  }

  if (starPhase === 'on') {
    if (state === 'sit' || state === 'stand') {
      state = 'idle'; stateDuration = 2000 + Math.random()*2000;
      stateTimer = stateDuration; setAnimation('idle');
    }
    if (state !== 'stand') {
      stateTimer -= delta;
      if (stateTimer <= 0) {
        if (state === 'walk') { state = 'idle'; stateDuration = 2000 + Math.random()*2000; setAnimation('idle'); }
        else { state = 'walk'; stateDuration = 3000 + Math.random()*3000; setAnimation('run'); }
        stateTimer = stateDuration;
      }
    }
  } else if (starPhase === 'off' && pushPhase === 'off') {
    if (state !== 'stand') {
      if (state === 'sit' && sitPhase === 'enter') {}
      else {
        stateTimer -= delta;
        if (stateTimer <= 0) {
          if (state === 'sit') { state = 'stand'; setAnimation('stand'); sitPhase = ''; }
          else if (state === 'idle') {
            if (Math.random() < 0.4) {
              state = 'sit'; stateDuration = 3000 + Math.random()*2000;
              stateTimer = stateDuration; sitPhase = 'enter';
              setAnimation('sit'); destinoX = null;
            } else {
              state = 'walk'; stateDuration = 3000 + Math.random()*3000;
              stateTimer = stateDuration; setAnimation('run'); destinoX = elegirZona();
            }
          } else if (state === 'walk') {
            if (Math.random() < 0.3) {
              state = 'sit'; stateDuration = 3000 + Math.random()*2000;
              stateTimer = stateDuration; sitPhase = 'enter';
              setAnimation('sit'); destinoX = null;
            } else {
              state = 'idle'; stateDuration = 2000 + Math.random()*2000;
              stateTimer = stateDuration; setAnimation('idle'); destinoX = null;
            }
          }
        }
      }
    }
  }

  if (!(isDragging && dragTarget === 'player') && pushPhase !== 'preparing') {
    frameTimer += delta;
    if (frameTimer >= FRAME_INTERVAL) {
      frameTimer = 0;
      if (state === 'sit') {
        if (sitPhase === 'enter') {
          frame = (frame + 1) % ANIMS.sit.frames;
          if (frame === 5) { sitPhase = 'loop'; setAnimation('sit_loop'); frame = 0; }
        } else { frame = (frame + 1) % ANIMS.sit_loop.frames; }
      } else if (state === 'stand') {
        frame = (frame + 1) % ANIMS.stand.frames;
        if (frame === 5) {
          state = 'idle'; stateDuration = 2000 + Math.random()*2000;
          stateTimer = stateDuration; setAnimation('idle'); destinoX = null;
        }
      } else {
        const anim = ANIMS[currentAnim];
        if (anim && anim.frames) frame = (frame + 1) % anim.frames;
      }
    }
  }

  if (starPhase !== 'going' && starPhase !== 'going-left' && pushPhase === 'off' && state === 'walk') {
    if (destinoX === null || Math.abs(x - destinoX) < move) destinoX = elegirZona();
    if (x < destinoX) { x += move; dir = 1; if (x > destinoX) x = destinoX; }
    else if (x > destinoX) { x -= move; dir = -1; if (x < destinoX) x = destinoX; }
    if (x > W - SPRITE_W) { x = W - SPRITE_W; destinoX = elegirZona(); }
    if (x < 0) { x = 0; destinoX = elegirZona(); }
  }

  for (let s of stars) { if (s.attached) s.x = x; }

  if (pushPhase === 'off' && !sittingOnCube && !(isDragging && dragTarget === 'player')) {
    setSpriteZ(SPRITE_Z_DEFAULT);
  }
}

function draw() {
  if (loaded.player) {
    const anim = ANIMS[currentAnim];
    let sheetFrame;
    if (anim.frameIndices) {
      sheetFrame = anim.frameIndices[Math.min(frame, anim.frameIndices.length - 1)];
    } else {
      const safeFrame = anim.frames ? Math.min(frame, anim.frames - 1) : frame;
      sheetFrame = safeFrame + (anim.frameOffset || 0);
    }
    const sx = sheetFrame * FW;
    const sy = anim.row * FH;
    const isHanging = [
      'idle_colgando', 'izq_colgando', 'der_colgando',
      'idle_colgado_muerto', 'izq_colgando_muerto', 'der_colgando_muerto'
    ].includes(currentAnim);
    const mirror = (dir === -1) && !isHanging;

    const activeSheet = img;

    if (playerDrawn.sx !== sx || playerDrawn.sy !== sy || playerDrawn.mirror !== mirror) {
      pctx.clearRect(0, 0, FW, FH);
      if (mirror) {
        pctx.save(); pctx.scale(-1, 1);
        pctx.drawImage(activeSheet, sx, sy, FW, FH, -FW, 0, FW, FH);
        pctx.restore();
      } else {
        pctx.drawImage(activeSheet, sx, sy, FW, FH, 0, 0, FW, FH);
      }
      playerDrawn.sx = sx; playerDrawn.sy = sy; playerDrawn.mirror = mirror;
    }
    playerCanvas.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  if (loaded.star) {
    for (let s of stars) {
      let sx, sy, mirror = false;
      if (s.attached) {
        const key = (state === 'walk') ? 'carried_run' : 'carried_idle';
        const anim = STAR_ANIMS[key];
        const sf = frame % anim.frames;
        sx = sf * FW; sy = anim.row * FH;
        mirror = dir === -1;
      } else {
        const anim = STAR_ANIMS.dropped;
        sx = s.droppedFrame * FW; sy = anim.row * FH;
      }
      if (s.drawn.sx !== sx || s.drawn.sy !== sy || s.drawn.mirror !== mirror) {
        s.ctx.clearRect(0, 0, FW, FH);
        if (mirror) {
          s.ctx.save(); s.ctx.scale(-1, 1);
          s.ctx.drawImage(starImg, sx, sy, FW, FH, -FW, 0, FW, FH);
          s.ctx.restore();
        } else {
          s.ctx.drawImage(starImg, sx, sy, FW, FH, 0, 0, FW, FH);
        }
        s.drawn.sx = sx; s.drawn.sy = sy; s.drawn.mirror = mirror;
      }
      s.canvas.style.transform = `translate3d(${s.x}px, ${s.y}px, 0)`;
    }
  }

  if (window.cubeManager && window.cubeManager.draw) window.cubeManager.draw();

  drawSpider();
}

const PHIT_W = 128 / DPR, PHIT_H = 170 / DPR;
const SHIT_W = 128 / DPR, SHIT_H = 128 / DPR;

function triggerDeath(hitCube, hitDx) {
  if (isDying) return;
  isDying = true;
  deadHitActive = false;
  deadHitFrame = 0;
  deadHitFrameTimer = 0;
  revivePhase = 'off';
  lastDeathAt = performance.now();
  deathFrame = 0;
  deathFrameTimer = 0;

  cancelarPocion();

  // 👇 Soltar la moneda si la lleva
  if (coinPhase !== 'off') dropCarriedCoin();

  // 👇 Soltar la estrella de forma forzada para que caiga al suelo (sin importar qué lo mató)
  dropCarriedStar();
  // Forzar que cualquier estrella atada se caiga
  for (let s of stars) {
    if (s.attached) {
      s.attached = false;
      s.x = x;
      s.y = SUELO();
      s.canvas.style.zIndex = '1';
    }
  }
  starPhase = 'off';
  targetX = null;
  destinoX = null;

  if (pushPhase !== 'off') abortarEmpuje();
  if (sittingOnCube) setSittingOnCube(null);
  if (isDragging && dragTarget === 'player') {
    isDragging = false; dragTarget = null; dragMoving = false;
    ipcRenderer.send('set-ignore-mouse', true);
  }

  y = SUELO();
  state = 'death';
  currentAnim = 'death';
  frame = 0;
  frameTimer = 0;
  sitPhase = '';
  destinoX = null;
  targetX = null;
  setSpriteZ(SPRITE_Z_DEFAULT);

  if (typeof hitDx === 'number') {
    const THRESHOLD = SPRITE_W * 0.25;
    if (hitDx > THRESHOLD)       dir = -1;
    else if (hitDx < -THRESHOLD) dir =  1;
  }

  const headRadius = SPRITE_W * HEAD_RADIUS_FACTOR;
  const headCx = x + SPRITE_W * HEAD_POS_FACTOR;
  const headCy = y + SPRITE_H - headRadius;

  if (window.cubeManager && window.cubeManager.setDeadSpriteCollider) {
    window.cubeManager.setDeadSpriteCollider(headCx, headCy, headRadius);
  }

  if (hitCube && hitCube.body) {
    const b = hitCube.body;
    const cubeHalfH = (typeof hitCube.colliderHalfH === 'number' && hitCube.colliderHalfH > 0)
      ? hitCube.colliderHalfH
      : (hitCube.height || 180) / 2;

    const cylTopY = -headCy + headRadius;

    b.position.x = headCx;
    b.position.z = 0;
    b.position.y = cylTopY + cubeHalfH + 3;

    b.velocity.setZero();
    b.angularVelocity.setZero();

    b.previousPosition.copy(b.position);
    b.interpolatedPosition.copy(b.position);
    b.initPosition.copy(b.position);

    b.wakeUp();
    b.aabbNeedsUpdate = true;
    b.updateBoundingRadius();
    hitCube._lastSilKey = '';

    window._deadHeadCubePrevZ = hitCube.zIndex;
    hitCube.zIndex = SPRITE_Z_DEFAULT + 1;
    hitCube.canvas.style.zIndex = String(hitCube.zIndex);

    window._deadHeadCube = hitCube;

    console.log('[Death] Cubo reposicionado sobre la cabeza. dir=' + dir);
  } else {
    console.log('[Sprite] 💀 Muerto (sin cubo asociado) dir=' + dir);
  }
}

function checkCubeHitSprite() {
  if (isDragging && dragTarget === 'player') return;
  if (!window.cubeManager) return;

  if (isDying) {
    if (revivePhase !== 'off') return;
    if (potionPhase !== 'off') return;
    if (deadHitActive) return;

    const nowD = performance.now();
    if (nowD - deadHitCooldown < DEAD_HIT_COOLDOWN_MS) return;

    const offX = (SPRITE_W - PHIT_W) / 2;
    const offY = (SPRITE_H - PHIT_H);
    const sx1 = x + offX, sx2 = sx1 + PHIT_W;
    const sy1 = y + offY, sy2 = sy1 + PHIT_H;

    for (const c of window.cubeManager.cubes) {
      if (!c.visible || !c.body) continue;
      if (c.isCoin) continue;
      if (c === window._deadHeadCube) continue;

      c._ensureSilhouette();
      const sil = c.silhouette;
      if (!sil || sil.length < 3) continue;

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < sil.length; i++) {
        const p = sil[i];
        if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
      }
      if (sx2 <= minX || sx1 >= maxX || sy2 <= minY || sy1 >= maxY) continue;

      const v = c.body.velocity;
      const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      if (speed < DEATH_MIN_VELOCITY) continue;

      deadHitActive = true;
      deadHitFrame = 0;
      deadHitFrameTimer = 0;
      deadHitCooldown = nowD;
      currentAnim = 'golpear_muerto';
      frame = 0;
      frameTimer = 0;
      deathFrameTimer = 0;
      console.log('[Sprite] 💥 Golpe sobre sprite ya muerto (flinch)');
      return;
    }
    return;
  }

  const now = performance.now();
  if (now - lastDeathAt < DEATH_COOLDOWN_MS) return;

  const offX = (SPRITE_W - PHIT_W) / 2;
  const offY = (SPRITE_H - PHIT_H);
  const sx1 = x + offX, sx2 = sx1 + PHIT_W;
  const sy1 = y + offY, sy2 = sy1 + PHIT_H;
  const spriteCX = x + SPRITE_W / 2;

  for (const c of window.cubeManager.cubes) {
    if (!c.visible || !c.body) continue;
    if (c.isCoin) continue;

    c._ensureSilhouette();
    const sil = c.silhouette;
    if (!sil || sil.length < 3) continue;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < sil.length; i++) {
      const p = sil[i];
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
    }

    if (sx2 <= minX || sx1 >= maxX || sy2 <= minY || sy1 >= maxY) continue;

    const v = c.body.velocity;
    const speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    if (speed < DEATH_MIN_VELOCITY) continue;

    const hitDx = c.cubeCx - spriteCX;
    triggerDeath(c, hitDx);
    return;
  }
}

function startRevive() {
  revivePhase = 'sit_muerto';
  deadHitActive = false;
  frame = 0;
  frameTimer = 0;
  currentAnim = 'sentado_muerto';
  y = SUELO();
  x = Math.max(0, Math.min(W - SPRITE_W, x));
  sitPhase = '';
  console.log('[Sprite] 🩹 Reviviendo (sentado_muerto)...');
}

function isPointInPlayer(cx, cy) {
  const offX = (SPRITE_W - PHIT_W) / 2;
  const offY = (SPRITE_H - PHIT_H);
  return cx >= x + offX && cx <= x + offX + PHIT_W && cy >= y + offY && cy <= y + offY + PHIT_H;
}
function isPointInStar(cx, cy) {
  for (let s of stars) {
    if (s.falling) continue;
    if (!s.attached) {
      const offX = (SPRITE_W - SHIT_W) / 2;
      const offY = (SPRITE_H - SHIT_H);
      if (cx >= s.x + offX && cx <= s.x + offX + SHIT_W && cy >= s.y + offY && cy <= s.y + offY + SHIT_H) return s;
    }
  }
  return null;
}

document.addEventListener('mousedown', (e) => {
  e.preventDefault(); e.stopPropagation();
  const cx = e.clientX, cy = e.clientY;

  if (isPointInPlayer(cx, cy)) {
    if (isDying && (revivePhase !== 'off' || potionPhase !== 'off')) return;

    if (coinPhase !== 'off') abortCoinCollection();

    if (isDying) {
      if (window.cubeManager && window.cubeManager.clearDeadSpriteCollider) {
        window.cubeManager.clearDeadSpriteCollider();
      }
      if (window._deadHeadCube) {
        const c = window._deadHeadCube;
        if (c.visible && typeof window._deadHeadCubePrevZ === 'number') {
          c.zIndex = window._deadHeadCubePrevZ;
          c.canvas.style.zIndex = String(window._deadHeadCubePrevZ);
        }
        window._deadHeadCube = null;
        window._deadHeadCubePrevZ = null;
      }
      lastDeathAt = performance.now();
      console.log('[Sprite] 🖐️ Agarraron sprite muerto (revive pendiente)');
    }

    if (pushPhase !== 'off') abortarEmpuje();
    if (sittingOnCube) setSittingOnCube(null);
    setSpriteZ(SPRITE_Z_DEFAULT);
    isDragging = true; dragTarget = 'player';
    dragOffsetX = cx - x; dragOffsetY = cy - y;
    playerDragPrevX = x; dragMoving = false;
    if (isDying) {
      setAnimation('idle_colgado_muerto');
    } else {
      setAnimation('idle_colgando');
    }
    ipcRenderer.send('set-ignore-mouse', false);
    return;
  }

  const hitCube = window.cubeManager && window.cubeManager.hitTest(cx, cy);
  if (hitCube) {
    if (hitCube._beingCarried || hitCube._targeted) return;

    if (pushPhase !== 'off' && pushCube === hitCube) abortarEmpuje();
    isDragging = true; dragTarget = 'companion';
    window.dragCompanion = hitCube;
    dragOffsetX = cx - hitCube.x;
    dragOffsetY = cy - hitCube.y;
    ipcRenderer.send('set-ignore-mouse', false);
    return;
  }

  const star = isPointInStar(cx, cy);
  if (star) {
    isDragging = true; dragTarget = 'star'; dragStar = star;
    dragOffsetX = cx - star.x; dragOffsetY = cy - star.y;
    ipcRenderer.send('set-ignore-mouse', false);
    return;
  }
});

document.addEventListener('mousemove', (e) => {
  lastMousePos.x = e.clientX; lastMousePos.y = e.clientY;
  if (!isDragging) return;
  const cx = e.clientX, cy = e.clientY;
  if (dragTarget === 'player') {
    let newX = cx - dragOffsetX, newY = cy - dragOffsetY;
    newX = Math.max(0, Math.min(W - SPRITE_W, newX));
    newY = Math.max(0, Math.min(H - SPRITE_H, newY));
    const dx = newX - playerDragPrevX;
    if (dx > 0) {
      dir = 1;
      setAnimation(isDying ? 'der_colgando_muerto' : 'der_colgando');
      dragMoving = true;
    } else if (dx < 0) {
      dir = -1;
      setAnimation(isDying ? 'izq_colgando_muerto' : 'izq_colgando');
      dragMoving = true;
    } else {
      setAnimation(isDying ? 'idle_colgado_muerto' : 'idle_colgando');
      dragMoving = false;
    }
    playerDragPrevX = newX;
    x = newX; y = newY;
    for (let s of stars) if (s.attached) s.x = x;
    e.preventDefault();
  } else if (dragTarget === 'star' && dragStar) {
    let newX = cx - dragOffsetX, newY = cy - dragOffsetY;
    newX = Math.max(0, Math.min(W - SPRITE_W, newX));
    newY = Math.max(0, Math.min(H - SPRITE_H, newY));
    dragStar.x = newX; dragStar.y = newY;
    e.preventDefault();
  } else if (dragTarget === 'companion' && window.dragCompanion) {
    const c = window.dragCompanion;
    let newX = cx - dragOffsetX, newY = cy - dragOffsetY;

    const halfW = (typeof c.colliderHalfW === 'number') ? c.colliderHalfW : c.width / 2;
    const halfH = (typeof c.colliderHalfH === 'number') ? c.colliderHalfH : c.height / 2;
    const maxX = W - c.width / 2 - halfW;
    const minX = -(c.width / 2 - halfW);
    const maxY = H - c.height / 2 - halfH;
    const minY = -(c.height / 2 - halfH);

    newX = Math.max(minX, Math.min(maxX, newX));
    newY = Math.max(minY, Math.min(maxY, newY));
    c.x = newX; c.y = newY;
    e.preventDefault();
  }
});

function releaseDrag() {
  if (!isDragging) return;
  if (dragTarget === 'player') {
    if (isDying) {
      startRevive();
    } else {
      const cube = findCubeUnderSprite();
      if (cube) {
        setSittingOnCube(cube);
      } else {
        setSittingOnCube(null);
        y = SUELO();
        state = 'idle'; stateDuration = 2000 + Math.random()*2000;
        stateTimer = stateDuration; aplicarEstado();
      }
    }
    frameTimer = 0; playerDragPrevX = 0; dragMoving = false;
  } else if (dragTarget === 'star' && dragStar) {
    dragStar.y = SUELO(); dragStar = null;
  } else if (dragTarget === 'companion' && window.dragCompanion) {
    if (window.dragCompanion.onDragRelease) window.dragCompanion.onDragRelease();
    window.dragCompanion = null;
  }
  isDragging = false; dragTarget = null;
}

document.addEventListener('mouseup', (e) => {
  if (isDragging) { releaseDrag(); e.preventDefault(); }
});
document.addEventListener('mouseleave', () => {
  if (isDragging) { releaseDrag(); ipcRenderer.send('set-ignore-mouse', true); }
});

const lastMousePos = { x: -1, y: -1 };
let lastHoveringState = null;

function actualizarHover() {
  if (isDragging) return;
  const relX = lastMousePos.x, relY = lastMousePos.y;
  let hovering = false;
  if (relX >= 0 && relX <= W && relY >= 0 && relY <= H) {
    const offPX = (SPRITE_W - PHIT_W) / 2;
    const offPY = (SPRITE_H - PHIT_H);
    const inPlayer = (relX >= x + offPX && relX <= x + offPX + PHIT_W && relY >= y + offPY && relY <= y + offPY + PHIT_H);
    if (inPlayer) {
      hovering = true;
    } else {
      for (let s of stars) {
        if (!s.attached && !s.falling) {
          const offSX = (SPRITE_W - SHIT_W) / 2;
          const offSY = (SPRITE_H - SHIT_H);
          if (relX >= s.x + offSX && relX <= s.x + offSX + SHIT_W && relY >= s.y + offSY && relY <= s.y + offSY + SHIT_H) {
            hovering = true; break;
          }
        }
      }
      if (!hovering && window.cubeManager && window.cubeManager.hitTest(relX, relY)) hovering = true;
    }
  }
  if (lastHoveringState !== hovering) {
    lastHoveringState = hovering;
    ipcRenderer.send('set-ignore-mouse', !hovering);
  }
}

const SPIDER_SCALE = 0.60;
const SPIDER_W = SPRITE_W * SPIDER_SCALE;
const SPIDER_H = SPRITE_H * SPIDER_SCALE;

const SPIDER_ANIMS = {
  run:  { row: 0, frames: 6 },
  idle: { row: 1, frames: 4 }
};

const spiderSprite = crearCanvasSprite('500');
spiderSprite.canvas.style.width  = SPIDER_W + 'px';
spiderSprite.canvas.style.height = SPIDER_H + 'px';
const spiderCanvas = spiderSprite.canvas;
const sctx = spiderSprite.ctx;
const spiderDrawn = { sx: -1, sy: -1, mirror: false };

let spiderX = Math.random() * Math.max(1, W - SPIDER_W);
let spiderY = 0;
let spiderDir = 1;
let spiderAnim = 'run';
let spiderFrame = 0;
let spiderFrameTimer = 0;
let spiderState = 'walk';
let spiderStateTimer = 0;
let spiderStateDuration = 0;
let spiderDestinoX = null;

function spiderElegirZona() {
  const zonaAncho = W / 4;
  const r = Math.random();
  let zona;
  if (r < 0.25) zona = 0;
  else if (r < 0.50) zona = 1;
  else if (r < 0.75) zona = 2;
  else zona = 3;
  const minX = zona * zonaAncho;
  const maxX = (zona + 1) * zonaAncho - SPIDER_W;
  if (maxX <= minX) return minX;
  return minX + Math.random() * (maxX - minX);
}

function spiderSetAnim(name, resetFrame = true) {
  if (spiderAnim !== name) {
    spiderAnim = name;
    if (resetFrame) { spiderFrame = 0; spiderFrameTimer = 0; }
  }
}

function spiderNuevoEstado() {
  const r = Math.random();
  if (r < 0.65) {
    spiderState = 'walk';
    spiderStateDuration = 2500 + Math.random() * 3000;
    spiderDestinoX = spiderElegirZona();
    spiderSetAnim('run');
  } else {
    spiderState = 'idle';
    spiderStateDuration = 1500 + Math.random() * 2000;
    spiderDestinoX = null;
    spiderSetAnim('idle');
  }
  spiderStateTimer = spiderStateDuration;
}
spiderNuevoEstado();

function updateSpider(delta) {
  const move = SPEED_CSS * (delta / 1000);

  spiderStateTimer -= delta;
  if (spiderStateTimer <= 0) spiderNuevoEstado();

  if (spiderState === 'walk') {
    spiderSetAnim('run');
    if (spiderDestinoX === null || Math.abs(spiderX - spiderDestinoX) < move) {
      spiderDestinoX = spiderElegirZona();
    }
    if (spiderX < spiderDestinoX) {
      spiderX += move; spiderDir = 1;
      if (spiderX > spiderDestinoX) spiderX = spiderDestinoX;
    } else if (spiderX > spiderDestinoX) {
      spiderX -= move; spiderDir = -1;
      if (spiderX < spiderDestinoX) spiderX = spiderDestinoX;
    }
    if (spiderX > W - SPIDER_W) { spiderX = W - SPIDER_W; spiderDestinoX = spiderElegirZona(); }
    if (spiderX < 0)            { spiderX = 0;             spiderDestinoX = spiderElegirZona(); }
  } else {
    spiderSetAnim('idle');
  }

  spiderFrameTimer += delta;
  if (spiderFrameTimer >= FRAME_INTERVAL) {
    spiderFrameTimer = 0;
    const anim = SPIDER_ANIMS[spiderAnim];
    if (anim && anim.frames) spiderFrame = (spiderFrame + 1) % anim.frames;
  }
}

function drawSpider() {
  if (!spiderImgLoaded) return;
  const anim = SPIDER_ANIMS[spiderAnim];
  const sx = spiderFrame * FW;
  const sy = anim.row * FH;
  const mirror = spiderDir === -1;

  if (spiderDrawn.sx !== sx || spiderDrawn.sy !== sy || spiderDrawn.mirror !== mirror) {
    sctx.clearRect(0, 0, FW, FH);
    sctx.save();
    sctx.scale(mirror ? -1 : 1, -1);
    const dx = mirror ? -FW : 0;
    sctx.drawImage(spiderImg, sx, sy, FW, FH, dx, -FH, FW, FH);
    sctx.restore();
    spiderDrawn.sx = sx; spiderDrawn.sy = sy; spiderDrawn.mirror = mirror;
  }
  spiderCanvas.style.transform = `translate3d(${spiderX}px, ${spiderY}px, 0)`;
}

let lastDraw = 0;
function loop(t) {
  requestAnimationFrame(loop);
  if (t - lastDraw < FRAME_MS - 2) return;
  const dt = lastDraw ? Math.min(t - lastDraw, 100) : FRAME_MS;
  lastDraw = t;
  update(dt);
  actualizarHover();
  draw();
}

ipcRenderer.on('toggle-star-mode', () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'L', shiftKey: true }));
});

ipcRenderer.on('launch-companion', () => {
  if (window.cubeManager && window.cubeManager.launch) window.cubeManager.launch();
  if (window.vts?.authenticated) window.vts.triggerHotkey?.('CUBE_LAUNCH').catch(() => {});
});

ipcRenderer.on('push-cube', () => {
  iniciarEmpuje();
});

ipcRenderer.on('throw-potion', () => {
  if (window.lanzarPocion) window.lanzarPocion();
});

ipcRenderer.on('launch-coin', () => {
  if (window.lanzarMonedaVTS) window.lanzarMonedaVTS();
});
