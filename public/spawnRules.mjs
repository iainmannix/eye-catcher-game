// Small, predictable pacing rules shared by gameplay and automated tests.
// The sprite types are chosen by a sequence, not independent random rolls,
// so eyes cannot arrive in back-to-back streaks.
export function glitchesPerEye(eyesCaught) {
  return eyesCaught >= 35 ? 6 : eyesCaught >= 18 ? 5 : eyesCaught >= 8 ? 4 : 3;
}

export function nextDropKind(glitchesSinceEye, eyesCaught) {
  return glitchesSinceEye >= glitchesPerEye(eyesCaught) ? "collectible" : "hazard";
}

export function spawnIntervalMs(eyesCaught, width = 250, height = 180) {
  const areaScale = Math.max(.75, Math.min(1.65, Math.sqrt(Math.max(1, width * height) / 45000)));
  return Math.max(380, Math.round((850 - Math.min(35, Math.max(0, eyesCaught)) * 12) / areaScale));
}

// A rare recovery drop: at most one per 45 seconds, only while injured.
export function shouldSpawnHeart(random, lives, startingLives, msSinceLastDrop) {
  return lives > 0 && lives < startingLives && msSinceLastDrop >= 45000 && random() < .01;
}

// Keep the falling speed curve in one place so item pacing and screen capacity agree.
export function fallingSpeed(eyesCaught, random = Math.random) {
  return (48 + random() * 24 + Math.min(55, Math.max(0, eyesCaught) * 1.3)) * 1.08;
}

// Briefly fast-forward only the opening descent, scaled to the actual
// (already resized) playfield. Stop above the player, never on top of them.
// The same factor speeds up early spawn cadence, preserving natural spacing.
export function openingFallSettings(width, height, eyesCaught = 0) {
  const playerHeight = Math.max(26, Math.min(58, width * .26));
  const playerY = height - playerHeight / 2 - Math.min(12, height * .07);
  const targetY = Math.max(-5, playerY - playerHeight * .36 - 40);
  const distance = Math.max(0, targetY + 20);
  const speed = fallingSpeed(eyesCaught, () => .5);
  const scale = Math.max(1, Math.min(16, distance / (speed * .6)));
  return { targetY, scale };
}

// Allow enough sprites to remain in flight between evenly spaced spawns.
export function activeDropLimit(width, height, eyesCaught = 0) {
  const crossingMs = (Math.max(60, height) + 44) / fallingSpeed(eyesCaught, () => .5) * 1000;
  const inFlight = Math.ceil(crossingMs / spawnIntervalMs(eyesCaught, width, height));
  return Math.max(2, Math.min(40, inFlight + 3));
}

export function itemScale(kind, random) {
  return kind === "hazard" ? [.8, 1, 1.2][Math.min(2, Math.floor(random() * 3))] : 1;
}

// Check once per eligible drop, not every animation frame. Missing lives raise the odds.
export function shouldSpawnSlowTime(random, lives, startingLives, msSinceLastDrop) {
  if (msSinceLastDrop < 25000) return false;
  const lostLives = Math.max(0, startingLives - lives);
  const chance = Math.min(0.18, 0.025 + lostLives * 0.065);
  return random() < chance;
}

// Limit placement attempts on crowded screens.
export function chooseClearSpawnX(random, width, items, newWidth, newHeight) {
  const margin = Math.min(width * .32, Math.max(8, newWidth / 2 + 5));
  const span = Math.max(1, width - margin * 2);
  let bestX = margin + random() * span;
  let bestPenalty = Infinity;
  for (let attempt = 0; attempt < 14; attempt++) {
    const candidate = attempt ? margin + random() * span : bestX;
    let penalty = 0;
    for (const item of items) {
      const nearY = (newHeight + item.clearanceHeight) / 2 + 12;
      const distanceY = Math.abs(item.y + 20);
      if (distanceY >= nearY) continue;
      const overlapX = (newWidth + item.clearanceWidth) / 2 + 16 - Math.abs(candidate - item.x);
      if (overlapX > 0) penalty += overlapX * (1 + (nearY - distanceY) / nearY);
    }
    if (penalty === 0) return candidate;
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestX = candidate;
    }
  }
  return bestX;
}
