import { ART, GAME_CONFIG as CONFIG } from "./config.js";
import { activeDropLimit, chooseClearSpawnX, fallingSpeed, itemScale, nextDropKind, openingFallSettings, shouldSpawnHeart, shouldSpawnSlowTime, spawnIntervalMs } from "./spawnRules.mjs";

const launcherOrigins = new Set([
  "https://iainmannix.com",
  "https://www.iainmannix.com",
  "https://preview.iainmannix.com",
  "https://eyepod-smoke.iainmannix.com",
]);

function getLauncherOrigin() {
  if (window.parent === window || new URLSearchParams(window.location.search).get("embed") !== "eyepod") return null;
  try {
    const { origin } = new URL(document.referrer);
    return launcherOrigins.has(origin) ? origin : null;
  } catch {
    return null;
  }
}

const launcherOrigin = getLauncherOrigin();

function returnToLauncher() {
  if (!launcherOrigin) return false;
  window.parent.postMessage({ type: "eyepod:back" }, launcherOrigin);
  return true;
}

const canvas = document.querySelector("#game-canvas");
const context = canvas.getContext("2d");
const field = document.querySelector("#game-field");
const startOverlay = document.querySelector("#start-overlay");
const controlsOverlay = document.querySelector("#controls-overlay");
const pauseOverlay = document.querySelector("#pause-overlay");
const gameOverOverlay = document.querySelector("#game-over-overlay");
const startButton = document.querySelector("#start-button");
let selectedMenuButton = null;
const hud = document.querySelector("#hud");
const livesLabel = document.querySelector("#lives");
const scoreLabel = document.querySelector("#score");
const slowIndicator = document.querySelector("#slow-indicator");

const state = {
  mode: "loading",
  width: 1,
  height: 1,
  playerX: 0.5,
  playerTargetX: null,
  playerVelocity: 0,
  playerFacing: 1,
  keys: { left: false, right: false },
  items: [],
  score: 0,
  lives: CONFIG.startingLives,
  raf: 0,
  lastHudLives: -1,
  lastHudScore: -1,
  lastDamageAt: -Infinity,
  sparkleUntil: 0,
  heartBurstUntil: 0,
  lastTimeDrop: 0,
  lastHeartDrop: 0,
  slowTimeRemainingMs: 0,
  pausedAt: 0,
  pausedByMenu: false,
  previousFrame: performance.now(),
  lastSpawn: 0,
  openingScale: 1,
  openingTargetY: 0,
  glitchesSinceEye: 2,
  nextHazardVariant: 0,
  hazardCount: ART.hazards.length,
  nextBlinkAt: 0,
  blinkUntil: 0,
};

const images = {};

// Draw filled HUD hearts once from a tiny palette-matched pixel pattern.
const HEART_ROWS = [
  ".....####.....####.....",
  "...########.########...",
  "..###################..",
  ".#####################.",
  "#######################",
  "#######################",
  "#######################",
  ".#####################.",
  "..###################..",
  "...#################...",
  "....###############....",
  ".....#############.....",
  "......###########......",
  ".......#########.......",
  "........#######........",
  ".........#####.........",
  "..........###..........",
  "...........#...........",
];
// Reuse the same pixel grid for both filled hearts and transparent outlines.
// The lost-life sprite only draws rim pixels; its position and size never change.
function makeHeartSprite(outline = false) {
  const sprite = document.createElement("canvas");
  sprite.width = 23;
  sprite.height = HEART_ROWS.length;
  sprite.className = "heart-pixel";
  const ctx = sprite.getContext("2d");
  HEART_ROWS.forEach((row, y) => [...row].forEach((pixel, x) => {
    if (pixel !== "#") return;
    if (outline && HEART_ROWS[y].slice(x - 2, x + 3) === "#####" &&
        HEART_ROWS[y - 2]?.[x] === "#" && HEART_ROWS[y + 2]?.[x] === "#") return;
    ctx.fillStyle = outline ? "#ad8ca1" :
      y === 3 && (x === 4 || x === 17) ? "#d0bdc9" : "#783d63";
    ctx.fillRect(x, y, 1, 1);
  }));
  return sprite;
}
function makeFullHeart() {
  return makeHeartSprite(false);
}

const heartSprite = makeFullHeart();
const lostHeartSprite = makeHeartSprite(true);
function makeLifeSlot(lost) {
  const slot = document.createElement("span");
  slot.className = "heart-slot" + (lost ? " is-lost" : "");
  const sprite = document.createElement("canvas");
  sprite.width = heartSprite.width;
  sprite.height = heartSprite.height;
  sprite.className = "heart-pixel";
  sprite.getContext("2d").drawImage(lost ? lostHeartSprite : heartSprite, 0, 0);
  slot.appendChild(sprite);
  return slot;
}
function renderLives() {
  livesLabel.replaceChildren();
  livesLabel.setAttribute("aria-label", state.lives + " lives remaining");
  for (let index = 0; index < CONFIG.startingLives; index++) {
    livesLabel.appendChild(makeLifeSlot(index >= state.lives));
  }
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Unable to load ${source}`));
    image.src = source;
  });
}

const glitchFont = '700 24px "EyePod Pixel"';

function makeWordGlitch(word) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  ctx.font = glitchFont;
  const width = Math.ceil(ctx.measureText(word).width) + 8;
  canvas.width = width;
  canvas.height = 24;
  ctx.font = glitchFont;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#783d63";
  ctx.fillText(word, 4, 12);
  return canvas;
}

async function loadWordGlitches() {
  if (!document.fonts?.load) return [];
  await document.fonts.load(glitchFont);
  return ART.glitchWords.map(makeWordGlitch);
}

async function loadArt() {
  const entries = [
    ["playerOpen", ART.playerOpen],
    ["playerBlink", ART.playerBlink],
    ["collectible", ART.collectible],
    ["time", ART.slowTime],
    ["heart", ART.heart],
    ...ART.hazards.map((source, index) => ["hazard" + index, source]),
  ];
  // Start can render while the font loads.
  const wordGlitches = loadWordGlitches().catch(() => []);
  const loaded = await Promise.all(entries.map(async ([key, source]) => {
    const image = await loadImage(source);
    return [key, image];
  }));
  Object.assign(images, Object.fromEntries(loaded));
  state.hazardCount = ART.hazards.length;
  state.mode = "ready";
  state.nextBlinkAt = performance.now() + 1800;
  startButton.disabled = false;
  startButton.textContent = "START";
  if (launcherOrigin && !startOverlay.inert) selectMenuButton(startButton);
  void wordGlitches.then(words => {
    words.forEach((sprite, index) => { images["hazard" + (ART.hazards.length + index)] = sprite; });
    state.hazardCount = ART.hazards.length + words.length;
  });
}

function hideOverlays() {
  selectMenuButton(null);
  startOverlay.inert = false;
  [startOverlay, controlsOverlay, pauseOverlay, gameOverOverlay].forEach((overlay) => overlay.classList.add("hidden"));
}

function updateHud() {
  if (state.lastHudLives !== state.lives) {
    state.lastHudLives = state.lives;
    renderLives();
  }
  if (state.lastHudScore !== state.score) {
    state.lastHudScore = state.score;
    scoreLabel.textContent = String(state.score).padStart(2, "0");
  }
  hud.classList.toggle("is-hidden", state.mode !== "running");
  const seconds = Math.ceil(state.slowTimeRemainingMs / 1000);
  slowIndicator.classList.toggle("hidden", seconds === 0 || state.mode !== "running");
  if (seconds > 0) {
    const label = "SLOW " + seconds + "s";
    if (slowIndicator.textContent !== label) slowIndicator.textContent = label;
  }
}

function resetGame() {
  cancelAnimationFrame(state.raf);
  state.mode = "running";
  state.playerX = 0.5;
  state.playerTargetX = null;
  state.playerVelocity = 0;
  state.playerFacing = 1;
  state.keys.left = false;
  state.keys.right = false;
  state.items = [];
  state.score = 0;
  state.lives = CONFIG.startingLives;
  state.lastHudLives = -1;
  state.lastDamageAt = -Infinity;
  field.classList.remove("glitch-hit");
  state.sparkleUntil = 0;
  state.heartBurstUntil = 0;
  const now = performance.now();
  state.lastTimeDrop = state.lastHeartDrop = now;
  state.slowTimeRemainingMs = 0;
  state.lastSpawn = now;
  state.glitchesSinceEye = 2; // Start with one glitch, then the first eye.
  state.nextHazardVariant = Math.floor(Math.random() * state.hazardCount);
  const opening = openingFallSettings(state.width, state.height);
  state.openingScale = opening.scale;
  state.openingTargetY = opening.targetY;
  // The first drop appears on PLAY, not after waiting one spawn interval.
  state.lastSpawn = now - spawnIntervalMs(0, state.width, state.height);
  spawnItem(now);
  state.previousFrame = 0;
  hideOverlays();
  updateHud();
  canvas.focus({ preventScroll: true });
  state.raf = requestAnimationFrame(frame);
}

function pauseGame(byMenu = false) {
  if (state.mode !== "running") return;
  state.mode = "paused";
  state.pausedAt = performance.now();
  state.pausedByMenu = byMenu;
  cancelAnimationFrame(state.raf);
  state.keys.left = false;
  state.keys.right = false;
  pauseOverlay.classList.remove("hidden");
  if (launcherOrigin) selectMenuButton(document.querySelector("#resume-button"));
  updateHud();
}

function resumeGame() {
  if (state.mode !== "paused") return;
  state.mode = "running";
  state.previousFrame = 0;
  const pausedMs = performance.now() - state.pausedAt;
  for (const key of ["lastSpawn", "lastDamageAt", "lastTimeDrop", "lastHeartDrop",
    "sparkleUntil", "heartBurstUntil", "nextBlinkAt", "blinkUntil"]) {
    state[key] += pausedMs;
  }
  pauseOverlay.classList.add("hidden");
  selectMenuButton(null);
  updateHud();
  canvas.focus({ preventScroll: true });
  state.raf = requestAnimationFrame(frame);
}

function exitToStart() {
  if (state.mode !== "paused" && state.mode !== "game-over") return;
  if (returnToLauncher()) return;
  cancelAnimationFrame(state.raf);
  state.mode = "ready";
  state.items = [];
  // Cancelling the loop doesn't erase the last painted frame. Explicitly
  // clear it before showing the translucent Start overlay, so no paused
  // glitches, pickups, or player sprites remain visible behind the menu.
  context.clearRect(0, 0, state.width, state.height);
  field.classList.remove("glitch-hit");
  state.keys.left = false;
  state.keys.right = false;
  state.playerTargetX = null;
  state.playerVelocity = 0;
  state.slowTimeRemainingMs = 0;
  state.sparkleUntil = 0;
  state.heartBurstUntil = 0;
  state.openingScale = 1;
  state.previousFrame = 0;
  hideOverlays();
  startOverlay.classList.remove("hidden");
  updateHud();
  if (launcherOrigin) selectMenuButton(startButton);
  startButton.focus({ preventScroll: true });
}

function finishGame() {
  state.mode = "game-over";
  gameOverOverlay.classList.remove("hidden");
  if (launcherOrigin) selectMenuButton(document.querySelector("#play-again-button"));
  updateHud();
}

function resizeCanvas() {
  const bounds = canvas.getBoundingClientRect();
  // Use iframe/container dimensions, not the parent's window or viewport.
  // Render a little more detail, capped to protect performance in large embeds.
  const renderScale = Math.min(.65, 1000 / Math.max(1, bounds.width, bounds.height));
  const nextWidth = Math.max(64, Math.round(bounds.width * renderScale));
  const nextHeight = Math.max(60, Math.round(bounds.height * renderScale));
  if (nextWidth === state.width && nextHeight === state.height) return;
  const ratioX = nextWidth / state.width;
  const ratioY = nextHeight / state.height;
  if (state.width > 1 && state.height > 1) {
    for (const item of state.items) {
      item.x *= ratioX;
      item.y *= ratioY;
      item.speed *= ratioY;
      item.drift *= ratioX;
      item.radius *= Math.min(ratioX, ratioY);
    }
  }
  state.width = nextWidth;
  state.height = nextHeight;
  canvas.width = nextWidth;
  canvas.height = nextHeight;
  context.imageSmoothingEnabled = false;
  if (state.mode === "running" && state.openingScale > 1) {
    const opening = openingFallSettings(nextWidth, nextHeight, state.score);
    state.openingScale = opening.scale;
    state.openingTargetY = opening.targetY;
  }
}

function chooseEyeGesture(random) {
  const roll = random();
  return roll < .18 ? 1 : roll < .23 ? 8 : roll < .28 ? 16 : 0;
}

function spawnItem(now) {
  const timeScale = state.slowTimeRemainingMs > 0 ? CONFIG.slowTimeScale : 1;
  if (now - state.lastSpawn < spawnIntervalMs(state.score, state.width, state.height) /
      (timeScale * state.openingScale)) return;
  // Allow enough in-flight objects for a steady stream, scaled to the iframe.
  if (state.items.length >= activeDropLimit(state.width, state.height, state.score)) return;

  const eligibleForTime = images.time &&
    state.slowTimeRemainingMs === 0 &&
    !state.items.some(item => item.kind === "time");
  const timeDrop = eligibleForTime && shouldSpawnSlowTime(
    Math.random, state.lives, CONFIG.startingLives, now - state.lastTimeDrop
  );
  const heartDrop = !timeDrop && images.heart &&
    !state.items.some(item => item.kind === "heart") &&
    shouldSpawnHeart(Math.random, state.lives, CONFIG.startingLives, now - state.lastHeartDrop);
  const kind = timeDrop ? "time" : heartDrop ? "heart" : nextDropKind(state.glitchesSinceEye, state.score);
  if (kind === "time") state.lastTimeDrop = now;
  else if (kind === "heart") state.lastHeartDrop = now;
  else if (kind === "collectible") state.glitchesSinceEye = 0;
  else state.glitchesSinceEye += 1;

  const hazardIndex = state.nextHazardVariant;
  if (kind === "hazard") {
    state.nextHazardVariant = (state.nextHazardVariant + 1) % state.hazardCount;
  }
  const scale = itemScale(kind, Math.random);
  const fieldScale = Math.max(.65, Math.min(1.3, state.width / 300));
  const image = kind === "hazard" ? images["hazard" + hazardIndex] :
    images[kind];
  const displaySize = (kind === "hazard" ? 36 : kind === "time" ? 44 : kind === "heart" ? 30 : 25) * scale * fieldScale;
  const isWord = kind === "hazard" && image.width > image.height * 1.6;
  const displayHeight = isWord ? displaySize * .65 : displaySize;
  const displayWidth = isWord ?
    Math.min(state.width * .58, displayHeight * image.width / image.height) : displaySize;
  // Include the full open eye's rotated footprint and the tilted hazards.
  const clearanceScale = kind === "collectible" ? Math.SQRT2 : kind === "hazard" ? 1.1 : 1;
  const clearanceWidth = displayWidth * clearanceScale;
  const clearanceHeight = displayHeight * clearanceScale;
  const x = chooseClearSpawnX(Math.random, state.width, state.items, clearanceWidth, clearanceHeight);
  const gesture = kind === "collectible" ? chooseEyeGesture(Math.random) : 0;
  state.items.push({
    kind, image, x, y: -20,
    gesture, gestureTime: gesture ? -.35 - Math.random() * .7 : 0,
    radius: (kind === "hazard" ? 11 : kind === "collectible" ? 8 : 10) * fieldScale * scale,
    speed: fallingSpeed(state.score, () => .5),
    rotation: kind === "collectible" ? Math.random() * Math.PI * 2 : 0,
    spin: kind === "collectible" ? (Math.random() - .5) * .4 : 0,
    phase: Math.random() * Math.PI * 2,
    scale: scale * fieldScale,
    clearanceWidth, clearanceHeight,
    drift: (Math.random() - .5) * 1,
  });
  state.lastSpawn = now;
}
function movePlayer(delta) {
  const keyboardDirection = Number(state.keys.right) - Number(state.keys.left);
  if (keyboardDirection) {
    state.playerTargetX = null;
    state.playerVelocity += keyboardDirection * 3.4 * delta;
    state.playerVelocity *= Math.exp(-2.8 * delta);
  } else {
    state.playerVelocity *= Math.exp(-8.5 * delta);
  }

  if (state.playerTargetX !== null) {
    const distance = state.playerTargetX - state.playerX;
    state.playerVelocity += distance * 24 * delta;
    state.playerVelocity *= Math.exp(-5 * delta);
    if (Math.abs(distance) < 0.003 && Math.abs(state.playerVelocity) < 0.02) state.playerTargetX = null;
  }

  state.playerVelocity = Math.max(-0.9, Math.min(0.9, state.playerVelocity));
  state.playerX += state.playerVelocity * delta;
  if (state.playerX < 0 || state.playerX > 1) {
    state.playerX = Math.max(0, Math.min(1, state.playerX));
    state.playerVelocity *= -0.18;
  }
  if (state.playerVelocity > 0.02) state.playerFacing = 1;
  if (state.playerVelocity < -0.02) state.playerFacing = -1;
}

function drawPlayer(now) {
  if (now >= state.nextBlinkAt) {
    state.blinkUntil = now + 130;
    state.nextBlinkAt = now + 2600 + Math.random() * 3200;
  }
  const hitAge = now - state.lastDamageAt;
  const image = hitAge < 280 || now < state.blinkUntil ? images.playerBlink : images.playerOpen;
  if (!image) return null;
  const height = Math.max(26, Math.min(58, state.width * .26));
  const width = height * (image.width / image.height);
  const x = state.playerX * state.width;
  const y = state.height - height / 2 - Math.min(12, state.height * .07);
  const bob = Math.sin(now * .0045) * 1.2;
  const tilt = Math.max(-0.17, Math.min(0.17, state.playerVelocity * 0.24));
  context.save();
  context.translate(x, y + bob);
  context.rotate(tilt);
  context.scale(state.playerFacing, 1);
  context.drawImage(image, Math.round(-width / 2), Math.round(-height / 2), Math.round(width), Math.round(height));
  context.restore();
  if (now < state.sparkleUntil) {
    const bloom = 1 - (state.sparkleUntil - now) / 1600;
    context.fillStyle = "#ab879e";
    for (let index = 0; index < 6; index++) {
      const angle = index * Math.PI / 3 + now * .003;
      const distance = width * .62 + bloom * 9;
      const sx = Math.round(x + Math.cos(angle) * distance);
      const sy = Math.round(y + bob + Math.sin(angle) * distance);
      context.fillRect(sx - 2, sy, 5, 1);
      context.fillRect(sx, sy - 2, 1, 5);
    }
  }
  if (now < state.heartBurstUntil) {
    const progress = 1 - (state.heartBurstUntil - now) / 1400;
    context.save();
    context.globalAlpha = Math.max(0, 1 - progress);
    for (let index = 0; index < 6; index++) {
      const angle = index * Math.PI / 3 - Math.PI / 2;
      const distance = width * .42 + progress * 16;
      const sx = Math.round(x + Math.cos(angle) * distance);
      const sy = Math.round(y + bob + Math.sin(angle) * distance - progress * 10);
      context.drawImage(heartSprite, sx - 5, sy - 4, 10, 8);
    }
    context.restore();
  }
  return { x, y: y + bob, radius: Math.min(width, height) * 0.36 };
}

function drawItem(item, now) {
  const hazard = item.kind === "hazard";
  const size = (hazard ? 36 : item.kind === "time" ? 44 : item.kind === "heart" ? 30 : 25) * item.scale;
  const isWord = hazard && item.image.width > item.image.height * 1.6;
  const height = isWord ? size * .65 : size;
  const width = isWord ? Math.min(state.width * .58, height * item.image.width / item.image.height) : size;
  context.save();
  context.translate(item.x, item.y);
  if (hazard) context.rotate(Math.sin(now * .006 + item.phase) * .045);
  else if (item.kind === "collectible") context.rotate(item.rotation);
  const w = Math.round(width), h = Math.round(height);
  const x = Math.round(-width / 2), y = Math.round(-height / 2);
  const phase = (now / 1500 + item.phase / (Math.PI * 2)) % 1;
  if (item.kind === "collectible") {
    const step = Math.floor(item.gestureTime / (item.gesture === 1 ? .035 : .09));
    const frame = item.gesture && step >= 0 && step < (item.gesture === 1 ? 7 : 8) ? item.gesture + step : 0;
    context.drawImage(item.image, frame * 42, 0, 42, 42, x, y, w, h);
  } else if (item.kind === "time" || item.kind === "heart") {
    const frame = Math.max(0, Math.floor(phase * 13) - 4);
    context.drawImage(item.image, frame * 48, 0, 48, 48, x, y, w, h);
  } else {
    context.drawImage(item.image, x, y, w, h);
  }
  context.restore();
  return { width, height, isWord };
}

function collect(item) {
  if (item.kind === "collectible") {
    state.score += 1; // Endless, like Snake: no finish line.
    // Keep all active objects at one speed as the difficulty ramps up.
    const speed = fallingSpeed(state.score, () => .5);
    for (const falling of state.items) falling.speed = speed;
  } else if (item.kind === "time") {
    state.slowTimeRemainingMs = CONFIG.slowTimeDurationMs;
    state.sparkleUntil = performance.now() + 1600;
  } else if (item.kind === "heart") {
    if (state.lives < CONFIG.startingLives) {
      state.lives += 1;
      state.heartBurstUntil = performance.now() + 1400;
    }
  } else {
    const now = performance.now();
    if (now - state.lastDamageAt < 650) return;
    state.lastDamageAt = now;
    state.lives -= 1;
    const hitClass = "glitch-hit";
    field.classList.remove(hitClass);
    void field.offsetWidth;
    field.classList.add(hitClass);
    if (state.lives <= 0) finishGame();
  }
  updateHud();
}

function frame(now) {
  const elapsed = state.previousFrame ? Math.max(0, (now - state.previousFrame) / 1000) : 0;
  const delta = Math.min(elapsed, 0.05);
  state.previousFrame = now;
  context.clearRect(0, 0, state.width, state.height);

  const running = state.mode === "running";
  if (running) {
    if (state.slowTimeRemainingMs > 0) {
      state.slowTimeRemainingMs = Math.max(0, state.slowTimeRemainingMs - elapsed * 1000);
    }
    movePlayer(delta);
    spawnItem(now);
  }
  const timeScale = state.slowTimeRemainingMs > 0 ? CONFIG.slowTimeScale : 1;
  const fallScale = timeScale * state.openingScale;

  const player = drawPlayer(now);
  const remaining = [];
  for (const item of state.items) {
    if (running) {
      item.y += item.speed * delta * fallScale;
      item.x += item.drift * delta * timeScale;
      item.rotation += item.spin * delta * timeScale;
      if (item.gesture) item.gestureTime += delta;
      if (item.x < 7 || item.x > state.width - 7) item.drift *= -1;
    }
    const bounds = drawItem(item, now);
    const collided = running && player && (
      bounds.isWord
        ? Math.abs(item.x - player.x) < bounds.width * .42 + player.radius * .7 &&
          Math.abs(item.y - player.y) < bounds.height * .4 + player.radius * .7
        : Math.hypot(item.x - player.x, item.y - player.y) < item.radius + player.radius
    );
    if (collided) collect(item);
    else if (item.y < state.height + 24) remaining.push(item);
    if (state.mode !== "running") break;
  }
  state.items = remaining;
  // Return to normal falling speed while the first object is still clear
  // of the player's head; the opening boost never repeats during the run.
  if (running && state.openingScale > 1 &&
      state.items[0]?.y >= state.openingTargetY) state.openingScale = 1;
  if (running) updateHud();
  if (state.mode === "running") state.raf = requestAnimationFrame(frame);
}

function setTargetFromPointer(event) {
  if (state.mode !== "running") return;
  const bounds = canvas.getBoundingClientRect();
  state.playerTargetX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
}

canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  setTargetFromPointer(event);
});
canvas.addEventListener("pointermove", (event) => {
  if (canvas.hasPointerCapture(event.pointerId)) setTargetFromPointer(event);
});

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (key === " " && event.target?.closest?.("button, a")) return;
  if (startOverlay.inert) {
    if (key === "escape" && !event.repeat) closeGuide();
    return;
  }
  if (event.key === "ArrowLeft" || key === "a") {
    event.preventDefault();
    state.keys.left = true;
  }
  if (event.key === "ArrowRight" || key === "d") {
    event.preventDefault();
    state.keys.right = true;
  }
  if (event.key === " " || key === "p" || event.key === "Escape") {
    event.preventDefault();
    if (event.repeat) return;
    if (state.mode === "running") pauseGame();
    else if (state.mode === "paused") resumeGame();
    else if (event.key === "Escape" && state.mode === "ready") returnToLauncher();
    else if (event.key !== "Escape" && (state.mode === "ready" || state.mode === "game-over")) resetGame();
  }
});
window.addEventListener("keyup", (event) => {
  const key = event.key.toLowerCase();
  if (event.key === "ArrowLeft" || key === "a") state.keys.left = false;
  if (event.key === "ArrowRight" || key === "d") state.keys.right = false;
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseGame();
});
window.addEventListener("blur", () => { if (!launcherOrigin) pauseGame(); });
// Keep selection independent of focus crossing the game iframe boundary.
function selectMenuButton(button) {
  if (selectedMenuButton === button) return;
  selectedMenuButton?.classList.remove("is-eyepod-selected");
  selectedMenuButton = button;
  button?.classList.add("is-eyepod-selected");
}

const menuItemSelector = "button:not(:disabled), .art-credit a";

function handleEyePodMenuInput(direction, select = false) {
  if (select && state.mode === "running") {
    pauseGame();
    return;
  }
  const visibleOverlay = [controlsOverlay, startOverlay, pauseOverlay, gameOverOverlay]
    .find(element => !element.classList.contains("hidden"));
  if (!visibleOverlay) return;
  const buttons = [...visibleOverlay.querySelectorAll(menuItemSelector)];
  if (!buttons.length) return;
  const current = buttons.indexOf(selectedMenuButton);
  if (select) {
    (buttons[current >= 0 ? current : 0]).click();
    return;
  }
  const index = current < 0 ? (direction === "up" || direction === "left" ? buttons.length - 1 : 0)
    : (current + (direction === "up" || direction === "left" ? -1 : 1) + buttons.length) % buttons.length;
  selectMenuButton(buttons[index]);
}

window.addEventListener("message", (event) => {
  if (!launcherOrigin || event.source !== window.parent || event.origin !== launcherOrigin) return;
  if (event.data?.type === "eyepod:menu" || event.data?.type === "eyepod:pause") {
    state.keys.left = false;
    state.keys.right = false;
    pauseGame(event.data.type === "eyepod:menu");
  } else if (event.data?.type === "eyepod:resume" && state.pausedByMenu) resumeGame();
  else if (event.data?.type === "eyepod:direction" &&
      ["up", "down", "left", "right"].includes(event.data.direction) &&
      typeof event.data.pressed === "boolean") {
    if (state.mode === "running") {
      if (event.data.direction === "left" || event.data.direction === "right") state.keys[event.data.direction] = event.data.pressed;
    } else if (event.data.pressed) handleEyePodMenuInput(event.data.direction);
  } else if (event.data?.type === "eyepod:select") {
    handleEyePodMenuInput(null, true);
  }
});

startButton.addEventListener("click", resetGame);
document.querySelector("#resume-button").addEventListener("click", resumeGame);
document.querySelector("#restart-from-pause-button").addEventListener("click", resetGame);
document.querySelector("#exit-from-pause-button").addEventListener("click", exitToStart);
document.querySelector("#play-again-button").addEventListener("click", resetGame);
document.querySelector("#exit-from-result-button").addEventListener("click", exitToStart);
function closeGuide() {
  controlsOverlay.classList.add("hidden");
  startOverlay.inert = false;
  const button = document.querySelector("#controls-button");
  if (launcherOrigin) selectMenuButton(button);
  button.focus({ preventScroll: true });
}
document.querySelector("#controls-button").addEventListener("click", () => {
  startOverlay.inert = true;
  controlsOverlay.classList.remove("hidden");
  const button = document.querySelector("#close-controls-button");
  if (launcherOrigin) selectMenuButton(button);
  button.focus({ preventScroll: true });
});
document.querySelector("#close-controls-button").addEventListener("click", closeGuide);
if (launcherOrigin) {
  document.querySelector(".art-credit a").addEventListener("click", event => {
    event.preventDefault();
    window.parent.postMessage({ type: "eyepod:artist" }, launcherOrigin);
  });
  const trackMenuSelection = (event) => {
    const button = event.target.closest?.(menuItemSelector);
    const overlay = button?.closest(".overlay");
    if (overlay && !overlay.classList.contains("hidden") && !overlay.inert) selectMenuButton(button);
  };
  document.addEventListener("focusin", trackMenuSelection);
  document.addEventListener("pointerover", trackMenuSelection);
}

new ResizeObserver(resizeCanvas).observe(canvas);
resizeCanvas();
updateHud();
loadArt().catch(error => {
  startButton.textContent = "ART FAILED TO LOAD";
  console.error(error);
}).finally(() => {
  if (launcherOrigin) window.parent.postMessage({ type: "eyepod:ready" }, launcherOrigin);
});
