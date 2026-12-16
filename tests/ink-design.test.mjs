import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const js = readFileSync(new URL("../public/game.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
const config = readFileSync(new URL("../public/config.js", import.meta.url), "utf8");

test("single paper-and-plum game style works with EyePod layout", () => {
  assert.match(html, /classList\.add\("ink-game"\)/);
  assert.match(html, /classList\.toggle\("eyepod-embed"/);
  assert.match(css, /--primary: #783d63/);
  assert.match(css, /--secondary: #e9ebe3/);
  assert.doesNotMatch(html + css, /sky-cycle/);
});

test("game artwork uses the published sprites and animation strips", () => {
  const staticSprites = [
    "eye-catcher-title", "eye-catcher-splash", "player-open", "player-blink",
    "glitch-at", "glitch-404", "glitch-symbols",
  ];
  for (const name of [...staticSprites, "eye-collectible", "time-power-up"]) {
    const source = readFileSync(new URL(`../assets/${name}.webp`, import.meta.url));
    assert.equal(source.toString("ascii", 0, 4), "RIFF", name);
    assert.equal(source.toString("ascii", 8, 12), "WEBP", name);
  }
  for (const name of staticSprites) {
    const file = `${name}-ink.webp`;
    assert.ok(statSync(new URL("../public/assets/" + file, import.meta.url)).size > 100, file);
    if (name.startsWith("eye-catcher") || name === "player-blink") assert.ok(html.includes(file), file);
    if (!name.startsWith("eye-catcher")) assert.ok(config.includes(file), file);
  }
  for (const [name, size, frames] of [
    ["time-power-up-shimmer", 48, 9],
    ["heart-pickup-shimmer", 48, 9],
    ["eye-collectible-motion", 42, 24],
  ]) {
    const file = `${name}-ink.webp`;
    assert.ok(config.includes(file), file);
    const strip = readFileSync(new URL("../public/assets/" + file, import.meta.url));
    assert.equal(strip.toString("ascii", 0, 4), "RIFF", file);
    assert.equal(strip.toString("ascii", 8, 16), "WEBPVP8L", file);
    assert.ok(strip.length > 100 && strip.length < 20000, file);
    const dimensions = strip.readUInt32LE(21);
    assert.equal((dimensions & 0x3fff) + 1, size * frames, file);
    assert.equal(((dimensions >>> 14) & 0x3fff) + 1, size, file);
  }
  assert.doesNotMatch(js, /ditherOriginalAsset|INK_BAYER|INK_TONES|inkFamily|pixelate\(|makeInkSprite|prepareScreenInkArtwork|toDataURL|getImageData|putImageData/);
  assert.doesNotMatch(html, /data-ink-source|data-ink-ready/);
  assert.doesNotMatch(css, /img\[data-ink-source\]/);
  assert.match(js, /return \[key, image\];/);
  assert.match(js, /loadArt\(\)\.catch[\s\S]*?\.finally\(\(\) =>/);
});

test("Guide displays all three instructions in the same outer frame", () => {
  assert.match(html, /class="overlay-card guide-panel"/);
  const guide = html.match(/<section class="overlay controls-overlay[^\0]*?<\/section>/)?.[0];
  assert.ok(guide);
  assert.ok(guide.indexOf("guide-close") < guide.indexOf("guide-title-art"));
  assert.ok(guide.indexOf("guide-title-art") < guide.indexOf("guide-copy"));
  for (const line of [
    "Catch eyes, avoid glitches.",
    "Grab an hourglass to slow the fall briefly.",
    "Catch a rare heart to restore one life.",
  ]) assert.ok(guide.includes('<p>' + line + '</p>'), "Missing original Guide line: " + line);
  assert.doesNotMatch(guide, /<p><strong>/);
  assert.doesNotMatch(guide, /<table|<tr|<th|<td/);
  assert.doesNotMatch(css, /\.guide-table/);
  assert.match(css, /\.ink-game\.eyepod-embed \.controls-overlay \.guide-panel \{[^}]*border: 1px solid rgba\(120,61,99,\.65\)/);
  assert.match(css, /\.ink-game \.controls-overlay \.guide-copy,[\s\S]*?border: 0;/);
  assert.match(css, /text-shadow: none/);
  assert.match(js, /const heartSprite = makeFullHeart\(\)/);
  assert.doesNotMatch(js, /context\.shadowBlur/);
});


test("Guide title and text are centered independently of the unboxed X", () => {
  assert.match(css, /\.ink-game \.controls-overlay \.guide-title-art,[\s\S]*?\{[^}]*justify-self: center;[^}]*margin: 0 auto;/);
  assert.doesNotMatch(css, /margin-right:\s*(?:34px|25px)/);
  assert.match(css, /\.ink-game \.controls-overlay \.guide-copy,[\s\S]*?\{[^}]*align-items: center;[^}]*text-align: center;/);
  assert.match(css, /\.ink-game\.eyepod-embed \.controls-overlay button\.guide-close\.is-eyepod-selected \{[^}]*background: var\(--primary\);[^}]*color: var\(--secondary\);[^}]*border: 0;/);
  assert.match(css, /background: transparent;\s*border: 0;\s*border-radius: 0;\s*color: #783d63;\s*text-shadow: none;\s*box-shadow: none;/);
});


test("only Spiders.n.ciders is a clickable, non-underlined Instagram credit", () => {
  assert.match(html, /<small class="art-credit">ART BY <a href="https:\/\/www\.instagram\.com\/spiders\.n\.ciders\/" target="_blank" rel="noopener noreferrer">SPIDERS\.N\.CIDERS<\/a><\/small>/);
  assert.match(css, /\.ink-game \.start-overlay \.art-credit a:focus-visible \{[^}]*pointer-events: auto;[^}]*text-decoration: none;/);
});

test("result stars use a clipped twinkle animation", () => {
  assert.match(css, /animation: ink-shimmer 2\.8s steps\(1, end\) infinite/);
  assert.doesNotMatch(js + css, /prefers-reduced-motion|reducedMotion/);
  assert.match(css, /\.result-star \{[\s\S]*?clip-path: polygon\(/);
  assert.match(css, /animation: pixel-twinkle 2\.8s steps\(1, end\) infinite/);
  assert.doesNotMatch(css, /\.result-star::(?:before|after)/);
  assert.match(css, /\.eyepod-embed \.result-portrait \{[^}]*margin-bottom: clamp\(8px, 5cqh, 24px\)/);
});

test("EyePod game uses plain paper", () => {
  assert.match(css, /\.ink-game \.game-field \{ background: #e9ebe3; \}/);
  assert.doesNotMatch(css, /\.ink-game \.game-field \{[^}]*background-image/);
});

test("embedded selection uses persistent inverted ink rather than iframe focus", () => {
  assert.match(css, /button\.is-eyepod-selected:not\(:disabled\) \{[^}]*background: #783d63;[^}]*color: #e9ebe3;/);
  assert.match(css, /\.ink-game \.start-player-art \{ filter: url\(#splash-ink-contrast\); \}/);
  assert.match(html, /id="splash-ink-contrast" color-interpolation-filters="sRGB"/);
});

test("score numerals and eye icon scale with the existing HUD heart unit", () => {
  assert.match(css, /\.heart-slot \{[^}]*width: var\(--hud-unit\); height: var\(--hud-unit\)/);
  assert.match(css, /\.score #score \{[^}]*font-size: calc\(var\(--hud-unit\) \* 1\.3\);[^}]*line-height: var\(--hud-unit\)/);
  assert.match(css, /\.score-eyecon \{[^}]*width: calc\(var\(--hud-unit\) \* 1\.25\); height: calc\(var\(--hud-unit\) \* 1\.25\)/);
  assert.doesNotMatch(css, /\.eyepod-embed \.hud \.score \{[^}]*font-size/);
  assert.equal((css.match(/\.score-eyecon \{[^}]*width:/g) || []).length, 1);
});
