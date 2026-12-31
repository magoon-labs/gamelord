/**
 * Turns probe logs into numbers. The test game shows five shades in a fixed order, one per game
 * frame, and grey while a button is held, so a missing shade is a frame that never reached the
 * screen. A log has `F MICROSECONDS R G B` per display refresh and `P MICROSECONDS` per key press.
 */

const SHADES = 5;
const REACTION_LIMIT_US = 250_000;

const parse = (log) => {
  const frames = [];
  const presses = [];
  for (const line of log.split("\n")) {
    const [kind, ...fields] = line.split(" ");
    const [time, ...color] = fields.map(Number);
    if (kind === "P" && fields.length === 1) {
      presses.push(time);
    } else if (kind === "F" && fields.length === 4 && time !== frames.at(-1)?.time) {
      frames.push({ color, time });
    }
  }
  return { frames, presses };
};

const near = (a, b) => a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0) <= 12;

const mostCommon = (counts) => [...counts].sort((a, b) => b[1] - a[1]).map(([key]) => key);

const count = (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1);

const shadeOf = (color, shades) => shades.findIndex((shade) => near(shade, color));

/** This app's own rendering of the five shades, in the order the game shows them. */
const learnShades = (frames) => {
  const colors = new Map();
  for (const { color } of frames) {
    count(colors, color.join(" "));
  }
  const shades = [];
  for (const key of mostCommon(colors)) {
    const color = key.split(" ").map(Number);
    if (shades.length < SHADES && shadeOf(color, shades) === -1) {
      shades.push(color);
    }
  }
  if (shades.length < SHADES) {
    return null;
  }
  const followers = shades.map(() => new Map());
  let previous = -1;
  for (const { color } of frames) {
    const shade = shadeOf(color, shades);
    if (shade !== previous && shade !== -1 && previous !== -1) {
      count(followers[previous], shade);
    }
    previous = shade;
  }
  const order = [0];
  while (order.length < SHADES) {
    const [next] = mostCommon(followers[order.at(-1)]);
    if (next === undefined || order.includes(next)) {
      return null;
    }
    order.push(next);
  }
  return order.map((shade) => shades[shade]);
};

/** How many of the game's frames reached the screen, or null if the log doesn't show the test game. */
export const pacing = (log) => {
  const { frames } = parse(log);
  const shades = learnShades(frames);
  if (!shades) {
    return null;
  }
  let neverShown = 0;
  let gameFrames = 0;
  let previous = -1;
  for (const { color } of frames) {
    const shade = shadeOf(color, shades);
    if (shade !== previous && shade !== -1 && previous !== -1) {
      const step = (shade - previous + SHADES) % SHADES;
      neverShown += step - 1;
      gameFrames += step;
    }
    previous = shade;
  }
  const seconds = (frames.at(-1).time - frames[0].time) / 1e6;
  return { displayHz: (frames.length - 1) / seconds, gameFrames, neverShown, shades };
};

/** Milliseconds from each key press to the first frame that reacts. Missed presses have no delay. */
export const inputDelays = (log, shades) => {
  const { frames, presses } = parse(log);
  const reactions = frames.filter(({ color }) => shadeOf(color, shades) === -1);
  const delays = presses.flatMap((press) => {
    const reaction = reactions.find(({ time }) => time > press);
    return reaction && reaction.time - press < REACTION_LIMIT_US
      ? [(reaction.time - press) / 1000]
      : [];
  });
  return { delays, presses: presses.length };
};

export const percentile = (values, fraction) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0
    ? Number.NaN
    : sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
};
