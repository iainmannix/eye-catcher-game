import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { activeDropLimit, chooseClearSpawnX, fallingSpeed, glitchesPerEye, itemScale, nextDropKind, openingFallSettings, shouldSpawnHeart, shouldSpawnSlowTime, spawnIntervalMs } from "../public/spawnRules.mjs";

function getDrops(score, total, initialGlitches = 0) {
  let sinceEye = initialGlitches;
  const drops = [];
  for (let i = 0; i < total; i += 1) {
    const kind = nextDropKind(sinceEye, score);
    drops.push(kind);
    sinceEye = kind === "collectible" ? 0 : sinceEye + 1;
  }
  return drops;
}

test("eyes cannot arrive in streaks; three then four glitches separate catches", () => {
  assert.equal(glitchesPerEye(0), 3);
  assert.equal(glitchesPerEye(8), 4);
  assert.equal(glitchesPerEye(18), 5);
  assert.equal(glitchesPerEye(35), 6);
  for (const [score, group, eyes, total] of [[0, 4, 20, 80], [10, 5, 16, 80], [25, 6, 12, 72], [45, 7, 10, 70]]) {
    const sequence = getDrops(score, total);
    assert.equal(sequence.filter(kind => kind === "collectible").length, eyes);
    for (let i = 0; i < sequence.length; i += group) {
      assert.deepEqual(sequence.slice(i, i + group), [
        ...Array.from({ length: group - 1 }, () => "hazard"), "collectible",
      ]);
    }
    assert.ok(!sequence.includes("heart"));
  }
});

test("falling-object pacing and density adapt to the available screen area", () => {
  assert.equal(spawnIntervalMs(0), 850);
  assert.equal(spawnIntervalMs(8), 754);
  assert.ok(spawnIntervalMs(100) >= 380);
  assert.ok(spawnIntervalMs(100) <= spawnIntervalMs(8));
  assert.ok(spawnIntervalMs(0, 460, 340) < spawnIntervalMs(0, 110, 110));
  assert.equal(activeDropLimit(64, 60), 5);
  assert.ok(activeDropLimit(460, 340) > activeDropLimit(110, 110));
  assert.ok(activeDropLimit(2000, 2000) <= 40);
  assert.equal(activeDropLimit(200, 300, 0), 11);
  assert.equal(activeDropLimit(200, 300, 40), 11);
  assert.equal(fallingSpeed(0, () => 0), 48 * 1.08);
  assert.equal(fallingSpeed(0, () => 1), 72 * 1.08);
  assert.equal(openingFallSettings(64, 60).scale, 1,
    "tiny EyePod displays do not need an intro speed boost");
  const medium = openingFallSettings(260, 403);
  const large = openingFallSettings(650, 900);
  assert.ok(medium.scale > 5 && large.scale > medium.scale,
    "opening acceleration adapts to the playfield height");
  assert.ok(large.scale <= 16, "opening speed is capped");
  const playerHeight = Math.max(26, Math.min(58, 260 * .26));
  const playerY = 403 - playerHeight / 2 - Math.min(12, 403 * .07);
  assert.ok(medium.targetY < playerY - playerHeight * .36 - 30,
    "intro ends a safe distance above the character");
  for (const roll of [0, .5, 1]) {
    assert.equal(itemScale("collectible", () => roll), 1);
    assert.equal(itemScale("time", () => roll), 1);
  }
  assert.deepEqual([0, .5, 1].map(roll => itemScale("hazard", () => roll)), [.8, 1, 1.2]);
  // Full-width randomness is restored when no nearby sprites require clearance.
  const left = chooseClearSpawnX(() => 0, 200, [], 25, 25);
  const centre = chooseClearSpawnX(() => .5, 200, [], 25, 25);
  const right = chooseClearSpawnX(() => 1, 200, [], 25, 25);
  assert.ok(left < 200 / 3 && centre > 200 / 3 && centre < 400 / 3 && right > 400 / 3);
  // If a drop is close to the top, reroll to a safe lane instead of forcing alternation.
  let roll = 0;
  const clearX = chooseClearSpawnX(() => [0.5, .15][Math.min(roll++, 1)], 200,
    [{ x: 100, y: -3, clearanceWidth: 38, clearanceHeight: 38 }], 32, 32);
  assert.ok(clearX < 80, "avoid an in-flight glitch occupying the centre");
});

test("original-style random drops remain continuous and do not touch across screen sizes", () => {
  for (const [width, height] of [[64, 60], [110, 110], [200, 300], [260, 403], [559, 442], [900, 700]]) {
    for (const score of [0, 18, 35]) {
      let seed = 427;
      const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      let active = [], lastSpawn = 0, count = 0, glitches = 2, latestTime = null;
      const gap = spawnIntervalMs(score, width, height);
      const cap = activeDropLimit(width, height, score);
      const positions = new Set();
      for (let now = 0; now < 60000; now += 1000 / 60) {
        for (const item of active) {
          item.y += item.speed / 60;
          item.x += item.drift / 60;
        }
        active = active.filter(item => item.y < height + 24);
        if (now - lastSpawn >= gap && active.length < cap) {
          const kind = nextDropKind(glitches, score);
          glitches = kind === "collectible" ? 0 : glitches + 1;
          const scale = itemScale(kind, random) * Math.max(.65, Math.min(1.3, width / 300));
          const diameter = kind === "hazard" ? 36 * scale * 1.1 : 25 * scale * Math.SQRT2;
          const x = chooseClearSpawnX(random, width, active, diameter, diameter);
          positions.add(Math.round(x / width * 10));
          active.push({
            kind, x, y: -20,
            speed: fallingSpeed(score, () => .5),
            drift: (random() - .5) * 1,
            clearanceWidth: diameter, clearanceHeight: diameter,
          });
          if (latestTime !== null) assert.ok(now - latestTime < gap + 20, "no burst gaps");
          latestTime = now; lastSpawn = now; count++;
        }
        for (let a = 0; a < active.length; a++) {
          for (let b = a + 1; b < active.length; b++) {
            const one = active[a], two = active[b];
            if (one.kind === two.kind) continue;
            const thresholdX = (one.clearanceWidth + two.clearanceWidth) / 2;
            const thresholdY = (one.clearanceHeight + two.clearanceHeight) / 2;
            assert.ok(
              Math.abs(one.x - two.x) >= thresholdX || Math.abs(one.y - two.y) >= thresholdY,
              `eye/glitch overlap in ${width}x${height} at score ${score}`
            );
          }
        }
      }
      assert.ok(count > 30, "playfield stays active");
      assert.ok(positions.size >= 5, "horizontal positions vary instead of two rigid lanes");
    }
  }
});

test("random slow time respects cooldown and becomes more likely as lives fall", () => {
  assert.equal(shouldSpawnSlowTime(() => 0, 1, 3, 24999), false);
  assert.equal(shouldSpawnSlowTime(() => 0.024, 3, 3, 25000), true);
  assert.equal(shouldSpawnSlowTime(() => 0.03, 3, 3, 30000), false);
  assert.equal(shouldSpawnSlowTime(() => 0.08, 2, 3, 30000), true);
  assert.equal(shouldSpawnSlowTime(() => 0.1, 3, 3, 30000), false);
  assert.equal(shouldSpawnSlowTime(() => 0.15, 1, 3, 30000), true);
  assert.equal(shouldSpawnSlowTime(() => 0.16, 1, 3, 30000), false);
});

test("game over preserves the original character artwork and removes failed eye animation", () => {
  const source = readFileSync("public/game.js", "utf8");
  const html = readFileSync("public/index.html", "utf8");
  const css = readFileSync("public/styles.css", "utf8");
  assert.match(html, /class="result-head ink-art" src="\.\/assets\/player-blink-ink\.webp"/);
  assert.doesNotMatch(html, /result-eye-layer|result-character/);
  assert.doesNotMatch(source, /separateHeldEye|result-eye-layer/);
  assert.doesNotMatch(css, /held-eye-vanish|result-eye-layer|result-character/);
});

test("rare recovery hearts require missing health, cooldown and a much lower roll than slow time", () => {
  assert.equal(shouldSpawnHeart(() => 0, 3, 3, 90000), false);
  assert.equal(shouldSpawnHeart(() => 0, 0, 3, 90000), false);
  assert.equal(shouldSpawnHeart(() => 0, 2, 3, 44999), false);
  assert.equal(shouldSpawnHeart(() => .009, 2, 3, 45000), true);
  assert.equal(shouldSpawnHeart(() => .01, 1, 3, 45000), false);
  assert.equal(shouldSpawnSlowTime(() => .08, 2, 3, 45000), true);
});

test("lost heart outlines keep the exact filled-heart position without animation", () => {
  const source = readFileSync("public/game.js", "utf8");
  const css = readFileSync("public/styles.css", "utf8");
  const start = source.indexOf("const HEART_ROWS = [");
  const end = source.indexOf("\nfunction loadImage(", start);
  assert.ok(start >= 0 && end > start, "heart sprite renderer exists");

  const sprites = [];
  const document = {
    createElement() {
      const pixels = [];
      const canvas = {
        width: 0,
        height: 0,
        className: "",
        getContext: () => ({
          fillStyle: "",
          fillRect(x, y, width, height) {
            pixels.push([x, y, width, height]);
          },
          drawImage: () => {},
        }),
        pixels,
      };
      sprites.push(canvas);
      return canvas;
    },
  };
  const runtime = new Function("document", "CONFIG", "livesLabel", "state",
    source.slice(start, end) + "\nreturn {makeHeartSprite,makeLifeSlot,renderLives};"
  )(document, { startingLives: 3 }, { replaceChildren() {}, setAttribute() {}, appendChild() {} },
    { lives: 2 });

  const filled = runtime.makeHeartSprite(false);
  const outline = runtime.makeHeartSprite(true);
  const bounds = sprite => ({
    left: Math.min(...sprite.pixels.map(p => p[0])),
    right: Math.max(...sprite.pixels.map(p => p[0])),
    top: Math.min(...sprite.pixels.map(p => p[1])),
    bottom: Math.max(...sprite.pixels.map(p => p[1])),
  });
  assert.ok(outline.pixels.length > 0 && outline.pixels.length < filled.pixels.length,
    "lost heart is a hollow outline, not a transparent full heart");
  assert.deepEqual(bounds(outline), bounds(filled), "outline preserves filled-heart extents");
  assert.equal(outline.width, filled.width);
  assert.equal(outline.height, filled.height);
  assert.doesNotMatch(css, /heart-break|is-current-loss|translateY\(5px\)|\.heart-slot\.is-lost \.heart-pixel/);
  assert.match(css, /\.heart-slot \{[^}]*align-items: center; justify-content: center/);
  assert.match(source, /lost \? lostHeartSprite : heartSprite/);
});

test("game menus retain their artwork, controls and compact layout", () => {
  const source = readFileSync("public/game.js", "utf8");
  const html = readFileSync("public/index.html", "utf8");
  const config = readFileSync("public/config.js", "utf8");
  assert.doesNotMatch(source, /ART\.heartHazard|isHeartRestoreMilestone|collectibleChance/);
  assert.doesNotMatch(source, /coupon|BEST_KEY|localStorage|game-over-score/i);
  assert.doesNotMatch(config, /couponAtEyes|couponCode/i);
  assert.doesNotMatch(html, /coupon|game-over-score|BEST SCORE/i);
  assert.match(source, /context\.drawImage\(heartSprite, sx - 5, sy - 4, 10, 8\)/);
  assert.doesNotMatch(html, /stopwatch|falling heart/i);
  assert.match(source, /state\.items\.length >= activeDropLimit/);
  assert.match(html, /class="score-eyecon"/);
  assert.match(html, /start-player-art/);
  assert.doesNotMatch(html, /<h2>PAUSED<\/h2>|<h2>GAME OVER<\/h2>/,
    "pause and result screens use no redundant text headings");
  assert.match(html, /id="pause-overlay"[\s\S]*?id="resume-button"[\s\S]*?id="restart-from-pause-button"[\s\S]*?id="exit-from-pause-button"/,
    "pause controls are RESUME / RESTART / EXIT");
  assert.match(html, /class="title-art result-title-art ink-art" src="\.\/assets\/eye-catcher-title-ink\.webp"[\s\S]*?class="result-head ink-art" src="\.\/assets\/player-blink-ink\.webp"[\s\S]*?id="play-again-button"[\s\S]*?id="exit-from-result-button"/,
    "result screen has original title, original blink portrait, TRY AGAIN and EXIT in order");
  assert.doesNotMatch(html, /start-eye-art|id="pause-button"/);
  assert.match(source, /context\.rotate\(item\.rotation\)/);
  assert.match(source, /if \(item\.gesture\) item\.gestureTime \+= delta/);
  assert.doesNotMatch(source, /context\.shadowColor/);
  assert.doesNotMatch(html, /POWERED BY EYEOS/);
  assert.doesNotMatch(source, /document\.querySelector\("\.start-player-art"\)\.src = images\.playerOpen/);
  assert.match(source, /const renderScale = Math\.min\(\.65/);
  assert.doesNotMatch(source, /pendingTimePowerUps|score % 15/);
  const wordFn = source.match(/function makeWordGlitch\(word\) \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(wordFn, "Word sprite helper exists");
  assert.doesNotMatch(wordFn, /fillRect\(/, "Word glitches must have transparent backgrounds");
  assert.match(html, />GUIDE<\/button>/);
  assert.match(html, /class="guide-title-art ink-art" src="\.\/assets\/eye-catcher-title-ink\.webp"/);
  assert.match(html, /id="close-controls-button"/);
  assert.doesNotMatch(html, /id="controls-title"|class="menu-controls"|<dt>/);
  assert.doesNotMatch(html, /Pick up where you left off|READY TO PLAY\?/);
  const css = readFileSync("public/styles.css", "utf8");
  assert.match(source, /document\.fonts\.load\(glitchFont\)/);
  assert.match(source, /const glitchFont = '700 24px "EyePod Pixel"'/);
  const stackedMenus = css.match(/(?:^|\n)\.menu-actions \{([^}]*)\}/)?.[1];
  assert.ok(stackedMenus, "menu controls share one layout rule");
  assert.match(stackedMenus, /display: grid;/);
  assert.match(stackedMenus, /justify-items: center;/);
  assert.match(css, /\.menu-actions button \{[^}]*min-height: clamp\(26px, 10cqh, 54px\)/,
    "buttons scale with the height of the playfield");
  assert.match(css, /\.eyepod-embed \.menu-actions \{ gap: clamp\(3px, 1cqh, 6px\)/);
  assert.match(css, /\.start-layout \.menu-actions \{ grid-area: 1 \/ 2 \/ 3;/,
    "short landscape screens keep the controls beside the artwork");
  assert.doesNotMatch(stackedMenus, /display: flex|flex-wrap/);
  assert.match(css, /\.controls-overlay \.guide-panel \{[\s\S]*?position: relative/);
  assert.match(css, /animation: start-bob/);
  assert.doesNotMatch(css, /\.coupon|has-coupon/);
  assert.doesNotMatch(css, /sky-night\.webp/);
});

function createGame(clock = () => 0, embedded = false) {
  const source = readFileSync("public/game.js", "utf8");
  let raf = 0;
  const noop = () => {};
  const clearedFrames = [];
  const drawnImages = [];
  const context2d = {
    fillRect: noop, clearRect: (...bounds) => clearedFrames.push(bounds),
    drawImage: image => drawnImages.push(image), save: noop, restore: noop,
    translate: noop, rotate: noop, scale: noop,
  };
  const nodes = new Map();
  function node() {
    const classes = new Set();
    const listeners = new Map();
    return {
      classList: {
        add: name => classes.add(name), remove: name => classes.delete(name),
        contains: name => classes.has(name), toggle: noop,
      },
      getContext: () => context2d,
      getBoundingClientRect: () => ({ width: 400, height: 620 }),
      setAttribute: noop, replaceChildren: noop, appendChild: noop,
      addEventListener(type, listener) { listeners.set(type, listener); },
      click() { listeners.get("click")({ preventDefault() {} }); },
      focus: noop, setPointerCapture: noop,
      textContent: "", className: "", style: {},
    };
  }
  const document = {
    referrer: embedded ? "https://iainmannix.com/" : "",
    querySelector(sel) {
      if (!nodes.has(sel)) nodes.set(sel, node());
      return nodes.get(sel);
    },
    createElement: node, querySelectorAll: () => [], addEventListener: noop, hidden: false,
  };
  const globals = {
    document, URL, window: {
      parent: { postMessage: noop }, location: { search: embedded ? "?embed=eyepod" : "" },
      addEventListener(type, listener) { this[type] = listener; },
    },
    URLSearchParams,
    ResizeObserver: class { observe() {} },
    Image: class { set src(value) { this.source = value; } },
    performance: { now: clock },
    requestAnimationFrame: () => ++raf, cancelAnimationFrame: noop,
    activeDropLimit, chooseClearSpawnX, fallingSpeed, glitchesPerEye, itemScale, nextDropKind, openingFallSettings, shouldSpawnHeart, shouldSpawnSlowTime, spawnIntervalMs,
    ART: {
      playerOpen: "player.webp", playerBlink: "blink.webp",
      collectible: "eye.webp", slowTime: "hourglass.webp", heart: "heart.webp",
      hazards: ["at.webp", "404.webp", "symbols.webp"], glitchWords: ["OVFLW", "ÉRRØR"],
    },
    CONFIG: { startingLives: 3,
      slowTimeDurationMs: 12000, slowTimeScale: 0.5 },
    console,
  };
  vm.createContext(globals);
  vm.runInContext(source.replace(/^import .*;\s*$/gm, ""), globals);
  const run = expression => vm.runInContext(expression, globals);
  run("images.collectible = 'eye'; images.hazard0 = 'at'; images.hazard1 = '404'; images.hazard2 = 'symbols'");
  return { run, context2d, clearedFrames, drawnImages, nodes, document, window: globals.window };
}

test("resizing keeps active drops in scale with new ones", () => {
  const { run, nodes } = createGame(() => 1000, true);
  run("Math.random = () => .5; resetGame()");
  const item = run("state.items[0]");
  const originalWidth = item.width;
  const canvas = nodes.get("#game-canvas");
  canvas.getBoundingClientRect = () => ({ width: 200, height: 310 });
  run("resizeCanvas()");
  assert.equal(item.width, 36 * .65);
  assert.equal(item.radius, 11 * .65);
  assert.equal(item.clearanceWidth, item.width * 1.1);
  assert.equal(item.clearanceHeight, item.height * 1.1);
  assert.equal(item.x, 65);
  assert.equal(item.drift, 0);
  run("state.openingScale = 1; spawnItem(3000); frame(3000)");
  const eye = run("state.items[1]");
  assert.equal(eye.width, 25 * .65);
  assert.equal(eye.rotation, Math.PI);
  const gap = item.y - eye.y;
  run("frame(3050)");
  assert.ok(Math.abs(item.y - eye.y - gap) < 1e-9);
  canvas.getBoundingClientRect = () => ({ width: 400, height: 620 });
  run("resizeCanvas()");
  assert.equal(item.width, originalWidth);
});

test("blink and shimmer actually change draw frames without changing collision bounds", () => {
  const calls = [];
  const { run, context2d } = createGame();
  context2d.drawImage = (...args) => calls.push(args.slice(1));
  run("state.width = 300");
  const draw = run("drawItem");
  const sizeItem = run("sizeItem");
  function render(item, now) {
    draw(item, now);
    return [item.width, item.height, item.radius];
  }
  const item = {kind: "collectible", image: {width: 1008, height: 42}, scale: 1,
    phase: 0, rotation: 0, x: 100, y: 100, gesture: 0, gestureTime: 0};
  sizeItem(item);
  const bounds = render(item, 0);
  const open = calls.at(-1);
  assert.deepEqual(open.slice(2, 4), [42, 42]);
  assert.deepEqual(open.slice(-2), [25, 25]);
  assert.deepEqual(render(item, 5000), bounds);
  assert.deepEqual(calls.at(-1), open, "unselected eyes never blink");
  for (const gesture of [1, 8, 16]) {
    item.gesture = gesture;
    item.gestureTime = -.3;
    render(item, 0);
    assert.deepEqual(calls.at(-1), open, "wait for randomized delay");
    item.gestureTime = gesture === 1 ? .12 : .3;
    assert.deepEqual(render(item, 1350), bounds);
    const frame = calls.at(-1);
    assert.ok(frame[0] >= gesture * 42 && frame[0] < (gesture + (gesture === 1 ? 7 : 8)) * 42);
    assert.deepEqual(frame.slice(1), open.slice(1), "gesture uses unchanged drawing bounds");
    item.gestureTime = 2;
    render(item, 2000);
    assert.deepEqual(calls.at(-1), open, "gesture does not loop");
  }
  item.kind = "time"; item.phase = 0; item.image = {width: 432, height: 48};
  sizeItem(item);
  const timeBounds = render(item, 0);
  const still = calls.at(-1);
  assert.deepEqual(still.slice(2, 4), [48, 48]);
  assert.deepEqual(still.slice(-2), [44, 44]);
  assert.deepEqual(render(item, 900), timeBounds);
  assert.ok(calls.at(-1)[0] > still[0], "highlight moves to another baked frame");
  assert.deepEqual(calls.at(-1).slice(1), still.slice(1), "shimmer does not resize the hourglass");
  item.kind = "heart";
  sizeItem(item);
  const heartBounds = render(item, 0);
  const heartStill = calls.at(-1);
  assert.deepEqual(heartStill.slice(2, 4), [48, 48]);
  assert.deepEqual(heartStill.slice(-2), [30, 30]);
  assert.deepEqual(render(item, 900), heartBounds);
  assert.ok(calls.at(-1)[0] > heartStill[0], "heart shares the hourglass shimmer");
  assert.deepEqual(calls.at(-1).slice(1), heartStill.slice(1));
  item.kind = "hazard"; item.image = {width: 48, height: 48};
  sizeItem(item);
  render(item, 0);
  const hazard = calls.at(-1);
  render(item, 1350);
  assert.deepEqual(calls.at(-1), hazard, "hazards do not use reward animation frames");
});

test("Eye Catcher runtime handles spawning, pickups, pauses and exits", () => {
  const source = readFileSync("public/game.js", "utf8");
  const css = readFileSync("public/styles.css", "utf8");
  let now = 0;
  const { run, nodes, clearedFrames, drawnImages, document } = createGame(() => now);
  const gestures = Array.from({length: 100}, (_, i) => run("chooseEyeGesture(() => " + (i + .5) / 100 + ")"));
  assert.equal(gestures.filter(g => g === 0).length, 72);
  assert.equal(gestures.filter(g => g === 1).length, 18);
  assert.equal(gestures.filter(g => g === 8).length, 5);
  assert.equal(gestures.filter(g => g === 16).length, 5);
  run("resetGame()");
  assert.equal(run("state.items.length"), 1, "the first object appears immediately on START");
  assert.ok(run("state.openingScale") > 1, "tall screen starts with accelerated descent");
  const startingScale = run("state.openingScale");
  const safeTarget = run("state.openingTargetY");
  let openingFrames = 0;
  while (run("state.openingScale") > 1 && openingFrames < 120) {
    now += 1000 / 60;
    run("frame(performance.now())");
    openingFrames++;
  }
  assert.equal(run("state.openingScale"), 1, "fast-forward always hands off to normal speed");
  assert.ok(openingFrames < 65, "opening completes in about a second");
  assert.ok(run("state.items.length") >= 3, "opening fills the display with spaced drops");
  assert.ok(run("state.items[0].y") >= safeTarget, "leading drop reaches the safe approach zone");
  const leadPosition = run("state.items[0].y");
  const speed = fallingSpeed(run("state.score"), () => .5);
  now += 1000 / 60;
  run("frame(performance.now())");
  assert.ok(run("state.items[0].y") - leadPosition <= speed / 60 + 0.1,
    "normal falling velocity takes over on the very next frame");
  assert.ok(startingScale > run("state.openingScale"));
  const types = [], variants = [];
  for (let i = 0; i < 40; i++) {
    now += 1501;
    run("state.items = []; spawnItem(performance.now())");
    types.push(run("state.items.at(-1).kind"));
    variants.push(run("state.items.at(-1).image"));
  }
  assert.equal(types.filter(type => type === "collectible").length, 10);
  assert.equal(types.filter(type => type === "hazard").length, 30);
  assert.ok(types.every(type => type === "hazard" || type === "collectible"));
  assert.deepEqual(new Set(variants), new Set(["eye", "at", "404", "symbols"]));
  assert.ok(run("state.items[0].x") > 0 && run("state.items[0].x") < run("state.width"),
    "drops use varied positions across the field");

  run("state.items = Array.from({length: activeDropLimit(state.width, state.height, state.score)}, () => ({}))");
  now += 1600;
  run("spawnItem(performance.now())");
  assert.equal(run("state.items.length"), run("activeDropLimit(state.width, state.height, state.score)"), "active drops scale to the playfield");
  run("state.score = 14; collect({kind: 'collectible'})");
  assert.equal(run("state.score"), 15);
  assert.equal(run("state.sparkleUntil"), 0, "15 eyes no longer trigger a sparkle");
  run("images.time = 'hourglass'; state.items = []");
  now += 26000;
  run("state.lives = 1; spawnItem(performance.now())");
  assert.equal(run("state.items.length"), 1, "normal gameplay continues during random rolls");
  run("state.items = []; state.lastSpawn = 0; state.lastTimeDrop = 0");
  run("state.lives = 1");
  run("state.lastSpawn = performance.now() - 1600");
  // Make the probability check deterministic for this isolated runtime.
  run("shouldSpawnSlowTime = () => true");
  run("spawnItem(performance.now())");
  assert.equal(run("state.items[0].kind"), "time", "random hourglass uses its original sprite");
  run("collect({kind: 'time'})");
  assert.equal(run("state.slowTimeRemainingMs"), 12000);
  assert.equal(run("state.sparkleUntil") - now, 1600);
  run("state.items = []; state.lastSpawn = performance.now() - 1600");
  run("spawnItem(performance.now())");
  assert.notEqual(run("state.items[0].kind"), "time", "no hourglass spawns during slow time");
  run("handleEyePodMenuInput(null, true)");
  assert.equal(run("state.mode"), "paused", "centre clickwheel pauses active gameplay");
  run("state.lastSpawn = performance.now() - 200");
  const spawnAge = now - run("state.lastSpawn");
  now += 60000;
  run("resumeGame()");
  assert.equal(now - run("state.lastSpawn"), spawnAge, "pause freezes drop timing");
  assert.ok(run("state.sparkleUntil") > now, "pause freezes the pickup effect");
  assert.equal(run("state.mode"), "running", "existing Resume restores gameplay");
  run("handleEyePodMenuInput(null, true)");
  assert.equal(run("state.mode"), "paused");
  const beforePauseExitClear = clearedFrames.length;
  nodes.get("#exit-from-pause-button").click();
  assert.equal(clearedFrames.length, beforePauseExitClear + 1,
    "pause EXIT erases the painted canvas, not just the falling-item array");
  assert.deepEqual(clearedFrames.at(-1), [run("state.width"), run("state.height")].reduce(
    (bounds, dimension) => [...bounds, dimension], [0, 0]),
    "clears the complete render resolution");
  assert.equal(run("state.mode"), "ready", "EXIT leaves the current game");
  assert.equal(run("state.items.length"), 0, "EXIT discards falling objects");
  assert.equal(run("state.slowTimeRemainingMs"), 0, "EXIT clears time effects");
  assert.equal(run("state.openingScale"), 1, "EXIT does not leave fast-fall active");
  run("resetGame()");
  assert.equal(run("state.score"), 0);
  assert.equal(run("state.items.length"), 1, "restart also begins with a drop");
  // No score milestone restores health; the rare pickup is the only recovery.
  run("state.score = 24; state.lives = 2; state.heartBurstUntil = 0");
  run("collect({ kind: 'collectible' })");
  assert.equal(run("state.score"), 25);
  assert.equal(run("state.lives"), 2);
  assert.equal(run("state.heartBurstUntil"), 0);
  run("images.heart = 'heart'; images.time = null; state.items = []; state.lastHeartDrop = 0; state.lastSpawn = 0");
  now += 46000;
  run("const originalRandom = Math.random; Math.random = () => 0; state.lives = 3; spawnItem(performance.now())");
  assert.notEqual(run("state.items[0].kind"), "heart", "full health never spawns hearts");
  run("state.lives = 2; state.items = []; state.lastSpawn = 0; spawnItem(performance.now())");
  assert.equal(run("state.items[0].kind"), "heart");
  run("state.lastSpawn = 0; state.lastHeartDrop = 0; spawnItem(performance.now())");
  assert.equal(run("state.items.filter(item => item.kind === 'heart').length"), 1, "no concurrent recovery hearts");
  run("state.items = []; state.lastSpawn = 0; state.lastHeartDrop = performance.now(); spawnItem(performance.now())");
  assert.notEqual(run("state.items[0].kind"), "heart", "cooldown blocks a second heart");
  run("Math.random = originalRandom; state.lives = 2; collect({kind:'heart'})");
  assert.equal(run("state.lives"), 3, "heart restores exactly one life");
  assert.equal(run("state.score"), 25, "heart is not a score pickup");
  assert.equal(run("state.heartBurstUntil") - now, 1400);
  run("state.heartBurstUntil = 0; collect({kind:'heart'})");
  assert.equal(run("state.lives"), 3, "cannot exceed maximum");
  assert.equal(run("state.heartBurstUntil"), 0, "no burst without recovery");
  run("resetGame()");
  assert.equal(run("state.heartBurstUntil"), 0, "restart clears heart effects");
  // Actual damage triggers one impact cue, not ordinary pickups or blocked hits.
  const hitClasses = [];
  nodes.get("#game-field").classList.add = name => hitClasses.push(name);
  run("images.playerOpen = {width:96,height:96,id:'open'}; images.playerBlink = {width:96,height:96,id:'blink'}; state.nextBlinkAt = Infinity; state.blinkUntil = 0");
  run("collect({kind:'collectible'})");
  assert.equal(hitClasses.length, 0);
  run("collect({kind:'hazard'})");
  assert.equal(run("state.lives"), 2);
  assert.deepEqual(hitClasses, ["glitch-hit"]);
  run("drawPlayer(performance.now())");
  assert.equal(drawnImages.at(-1).id, "blink");
  run("collect({kind:'hazard'})");
  assert.equal(run("state.lives"), 2, "damage cooldown remains unchanged");
  assert.equal(hitClasses.length, 1, "blocked hits do not restart the cue");
  now += 600;
  run("drawPlayer(performance.now())");
  assert.equal(drawnImages.at(-1).id, "open");
  assert.doesNotMatch(source, /context\.fillText\("-1"/);
  assert.match(css, /\.game-field\.glitch-hit::after\s*\{[^}]*pointer-events: none;[^}]*border: clamp\(3px, 1\.2cqw, 6px\) solid var\(--primary\)/);
  assert.ok(nodes.get("#game-over-overlay").classList.contains("hidden"));
  run("finishGame()");
  assert.equal(run("state.mode"), "game-over");
  assert.equal(nodes.get("#game-over-overlay").classList.contains("hidden"), false);
  const beforeResultExitClear = clearedFrames.length;
  nodes.get("#exit-from-result-button").click();
  assert.equal(clearedFrames.length, beforeResultExitClear + 1,
    "result EXIT also erases the last rendered game frame");
  assert.equal(run("state.mode"), "ready", "result EXIT returns to Start");
  assert.equal(run("state.items.length"), 0, "result EXIT clears the finished run");
  run("resetGame()");
  assert.equal(run("state.mode"), "running", "Start works after exiting result");
  assert.equal(run("state.items.length"), 1, "new run retains instant first drop");

  run("handleEyePodMenuInput(null, true)");
  const pause = nodes.get("#pause-overlay");
  const buttons = ["#resume-button", "#restart-from-pause-button", "#exit-from-pause-button"].map(id => nodes.get(id));
  for (const selector of ["#controls-overlay", "#start-overlay", "#game-over-overlay"]) {
    nodes.get(selector).classList.contains = () => true;
  }
  pause.classList.contains = () => false;
  pause.querySelectorAll = () => buttons;
  const highlighted = new Set();
  let activated = null;
  for (const button of buttons) {
    button.classList.add = () => highlighted.add(button);
    button.classList.remove = () => highlighted.delete(button);
    button.click = () => { activated = button; };
  }
  run("selectMenuButton(document.querySelector('#resume-button'))");
  run("handleEyePodMenuInput('down')");
  assert.deepEqual([...highlighted], [buttons[1]]);
  document.activeElement = null;
  run("handleEyePodMenuInput('down')");
  assert.deepEqual([...highlighted], [buttons[2]], "selection persists when hardware takes browser focus");
  run("handleEyePodMenuInput(null, true)");
  assert.equal(activated, buttons[2], "centre activates the persistent highlighted button");
  run("handleEyePodMenuInput('down')");
  assert.deepEqual([...highlighted], [buttons[0]], "selection wraps without duplicates");
});

test("EyePod can select the artist after Guide and return to Start", () => {
  const { run, nodes, window } = createGame(undefined, true);
  const start = nodes.get("#start-button");
  const guide = nodes.get("#controls-button");
  const artist = nodes.get(".art-credit a");
  nodes.get("#controls-overlay").classList.add("hidden");
  nodes.get("#start-overlay").querySelectorAll = selector =>
    selector.includes(".art-credit a") ? [start, guide, artist] : [start, guide];
  const messages = [];
  window.parent.postMessage = (message, origin) => messages.push([message.type, origin]);
  run("selectMenuButton(startButton)");
  run("handleEyePodMenuInput('down')");
  run("handleEyePodMenuInput('down')");
  assert.ok(artist.classList.contains("is-eyepod-selected"));
  run("handleEyePodMenuInput(null, true)");
  assert.deepEqual(messages, [["eyepod:artist", "https://iainmannix.com"]]);
  run("handleEyePodMenuInput('down')");
  assert.ok(start.classList.contains("is-eyepod-selected"));
});

test("EyePod Back resumes only a game paused by Menu", () => {
  const { run: play, window } = createGame(undefined, true);
  const hardware = type => window.message({
    source: window.parent, origin: "https://iainmannix.com", data: { type: `eyepod:${type}` },
  });
  play("resetGame()");
  hardware("menu");
  assert.equal(play("state.mode"), "paused");
  hardware("resume");
  assert.equal(play("state.mode"), "running");
  hardware("select");
  assert.equal(play("state.mode"), "paused", "centre pauses gameplay");
  hardware("menu");
  hardware("resume");
  assert.equal(play("state.mode"), "paused", "Back preserves a manual pause");
});
