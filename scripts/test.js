#!/usr/bin/env node
/**
 * Test suite. No framework: `node scripts/test.js` after a build.
 *
 * The most important tests here are the Pac-Man ones. The theme layer was added
 * under an existing, working animation, so "the original skin still draws exactly
 * what it drew" is the property that must not rot — those tests pin the grid
 * counts, the timing and the actual markup Pac-Man and his ghosts emit.
 */

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { buildGrid, placeWalls, slowDown, splitRoutes, trainOffsets } = require("../packages/grid/dist/index.js");
const { createSvg } = require("../packages/svg-creator/dist/index.js");
const theme = require("../packages/theme/dist/index.js");
const { generate, summarizeGrid } = require("../packages/generator/dist/index.js");
const { parseArgs, enumFlag, UsageError } = require("../packages/cli/dist/args.js");

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ─── Fixture ─────────────────────────────────────────────────────────────────
// A fixed pseudo-random calendar, so grid counts are stable across runs.
function fixture() {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const weeks = Array.from({ length: 52 }, () => ({
    contributionDays: Array.from({ length: 7 }, () => {
      const r = rnd();
      return { date: "2026-01-01", contributionCount: r < 0.45 ? 0 : Math.ceil(r * 12) };
    }),
  }));
  return { weeks, totalContributions: 1000, username: "fixture" };
}

/** A year with a contribution on one day in ten: long empty stretches between them. */
function sparse() {
  const weeks = Array.from({ length: 53 }, (_, w) => ({
    contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: "2026-01-01", contributionCount: (w * 7 + d) % 10 === 3 ? 2 : 0 })),
  }));
  return { weeks, totalContributions: 37, username: "sparse" };
}

/** A year with a contribution every day: no maze at all. */
function busy() {
  const weeks = Array.from({ length: 53 }, () => ({
    contributionDays: Array.from({ length: 7 }, () => ({ date: "2026-01-01", contributionCount: 4 })),
  }));
  return { weeks, totalContributions: 1484, username: "busy" };
}

// Every generated id holds a hash of what its theme holds. Tests that spell an id out leave it out.
const unhashed = (text) => text.replace(/-[0-9a-f]{16}-sprite-/g, "-sprite-");

const pacman = () => theme.loadTheme("pacman");
const dogs = () => theme.loadTheme("dogs");
/** The grid as the generator plans it for a theme's train: a route on which its followers never meet. */
const trainGrid = (loaded, bonusRate = 0.025, calendar = fixture()) =>
  buildGrid(calendar, { bonusRate, followers: loaded.followers.map((follower) => follower.offset) });

// ─── Grid ────────────────────────────────────────────────────────────────────

test("grid shape and cell counts", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  assert.strictEqual(grid.cols, 52);
  assert.strictEqual(grid.rows, 7);
  assert.strictEqual(grid.path.length, 365);
  // The route is planned on open ground; the walls go where it never walks.
  assert.deepStrictEqual(summarizeGrid(grid), { pellet: 203, floor: 156, bonus: 5 });
  assert.deepStrictEqual(summarizeGrid(placeWalls(grid, [grid.path])), { pellet: 203, floor: 65, wall: 91, bonus: 5 });
});

test("a bonus rate of 0 leaves every active day a pellet, and a rate of 1 makes every one a bonus", () => {
  const counts = summarizeGrid(buildGrid(fixture(), { bonusRate: 0 }));
  assert.strictEqual(counts.bonus, undefined);
  assert.strictEqual(counts.pellet, 208);
  const all = summarizeGrid(buildGrid(fixture(), { bonusRate: 1 }));
  assert.strictEqual(all.pellet, undefined);
  assert.strictEqual(all.bonus, 208);
});

test("omitting options behaves like a theme with no bonus item", () => {
  assert.deepStrictEqual(summarizeGrid(buildGrid(fixture())), summarizeGrid(buildGrid(fixture(), { bonusRate: 0 })));
});

test("every path step lands on a non-wall cell, and eats exactly the collectibles", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  const walled = placeWalls(grid, [grid.path]);
  const been = new Set();
  for (const step of grid.path) {
    const cell = walled.cells[step.col][step.row];
    assert.notStrictEqual(cell.cellType, "wall", `path steps onto a wall at ${step.col},${step.row}`);
    // A cell is eaten the first time the leader gets there, and walked over after that.
    const first = !been.has(`${step.col},${step.row}`);
    been.add(`${step.col},${step.row}`);
    assert.strictEqual(step.eating, first && (cell.cellType === "pellet" || cell.cellType === "bonus"));
  }
  const eaten = new Set(grid.path.filter((s) => s.eating).map((s) => `${s.col},${s.row}`));
  const collectibles = grid.cells.flat().filter((c) => c.cellType === "pellet" || c.cellType === "bonus");
  assert.strictEqual(eaten.size, collectibles.length, "some collectibles are never reached");
});

/** Checks that a route moves one cell at a time, the way each step says, or stands still. */
function assertWalks(route, label) {
  const delta = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] };
  for (let i = 1; i < route.length; i++) {
    const from = route[i - 1];
    const to = route[i];
    if (to.col === from.col && to.row === from.row) continue;
    const [dc, dr] = delta[to.direction];
    assert.deepStrictEqual([to.col - from.col, to.row - from.row], [dc, dr], `${label} step ${i} jumps from ${from.col},${from.row} to ${to.col},${to.row} going ${to.direction}`);
  }
}

test("every step moves one cell, the way it says: the route never jumps", () => {
  for (const calendar of [fixture(), sparse(), busy()]) {
    const grid = buildGrid(calendar, { bonusRate: 0.025 });
    assertWalks(grid.path, "leader");
    assert.ok(grid.path.slice(1).every((step, i) => step.col !== grid.path[i].col || step.row !== grid.path[i].row), "the leader stood still");
    const collectibles = grid.cells.flat().filter((c) => c.cellType === "pellet" || c.cellType === "bonus");
    assert.strictEqual(grid.path.filter((s) => s.eating).length, collectibles.length, "the leader missed something");
  }
});

test("no figure ever jumps or meets another in the drawing, not even when the animation starts again", () => {
  for (const calendar of [fixture(), sparse(), busy()]) {
    {
      for (const formation of ["single", "train", "split"]) {
        // As the generator plans it: a train's route for its ghosts.
        const grid = buildGrid(calendar, { bonusRate: 0.025, followers: formation === "train" ? [4, 8, 12, 16] : [] });
        const svg = createSvg(grid, pacman(), { formation });
        const figures = [...svg.matchAll(/type="translate"\s+values="([^"]+)"/g)].map((m) => m[1].split(";").map((xy) => xy.split(",").map(Number)));
        assert.strictEqual(figures.length, formation === "single" ? 1 : 5);
        // The last keyframe sits at the very end of the loop and is never shown: what is shown is every step
        // before it, and then the first again.
        const shown = figures.map((places) => places.slice(0, -1));
        shown.forEach((places, j) => {
          places.forEach(([x, y], i) => {
            const [nx, ny] = places[(i + 1) % places.length];
            assert.ok(Math.abs(nx - x) + Math.abs(ny - y) <= 16, `${formation} figure ${j} jumps from ${x},${y} to ${nx},${ny} after step ${i}`);
          });
        });
        if (formation === "single") continue;
        // Neither split nor train figures ever share a cell.
        let shared = 0;
        shown[0].forEach((_, i) => {
          const places = shown.map((figure) => figure[i].join(","));
          if (new Set(places).size < places.length) shared++;
        });
        if (formation === "split") assert.strictEqual(shared, 0, "split figures share a cell");
        if (formation === "train") assert.strictEqual(shared, 0, "the train shares a cell");
      }
    }
  }
});

test("in split, a quiet year with as many contributions as figures, or a few more, has every figure walk", () => {
  // Dropped one on each contribution, or on the only one in its part of the chart, a figure would never move.
  const year = (days) => ({
    weeks: Array.from({ length: 53 }, (_, w) => ({
      contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: "2026-01-01", contributionCount: days.includes(w * 7 + d) ? 1 : 0 })),
    })),
  });
  // Spread over the year, in its first weeks, in its last. (Packed into a few days, one can still be left with none.)
  const years = [[37, 140, 231, 330, 360, 12, 99, 288], [3, 9, 15, 30, 41, 52, 60, 66], [301, 305, 312, 320, 333, 340, 352, 366]];
  for (const figures of [4, 5])
    for (let count = figures; count <= 8; count++)
      for (const days of years) {
        const routes = splitRoutes(buildGrid(year(days.slice(0, count))), figures);
        const still = routes.filter((route) => new Set(route.map((step) => `${step.col},${step.row}`)).size === 1).length;
        assert.strictEqual(still, 0, `${figures} figures on ${count} contributions: ${still} never move`);
      }
});

test("a loop shorter than 25 steps is slowed down, each step held as long for every figure, so a quiet year does not flicker", async () => {
  const year = (days) => ({
    weeks: Array.from({ length: 53 }, (_, w) => ({
      contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: "2026-01-01", contributionCount: days.includes(w * 7 + d) ? 1 : 0 })),
    })),
  });
  for (const days of [[40], [40, 41], [40, 200], [12, 99, 288, 330]]) {
    const grid = buildGrid(year(days));
    for (const routes of [[grid.path], splitRoutes(grid, 4)]) {
      const n = routes[0].length;
      const slow = slowDown(routes);
      if (n === 1) {
        assert.strictEqual(slow, routes, `${days}: a figure that never moves is drawn as it is`);
        continue;
      }
      const hold = (slow[0].length - 1) / (n - 1);
      assert.ok(slow[0].length >= 25 && Number.isInteger(hold), `${days}: ${n} steps slowed to ${slow[0].length}`);
      slow.forEach((route, j) => route.forEach((at, i) => {
        const was = routes[j][Math.floor(i / hold)];
        assert.deepStrictEqual(at, { ...was, eating: i % hold === 0 && was.eating }, `${days}: step ${i} holds step ${Math.floor(i / hold)}`);
      }));
    }
  }
  // A loop of 25 steps or more is drawn as it is.
  const long = [Array.from({ length: 25 }, (_, i) => ({ col: i, row: 0, direction: "right", eating: false }))];
  assert.strictEqual(slowDown(long), long);
  // The drawing and the count of steps go by the slowed loop.
  const result = await generate({ contributions: year([40, 41]), theme: "pacman" });
  const lists = [...result.svg.matchAll(/keyTimes="([^"]*)"/g)].map((match) => match[1].split(";").length);
  assert.strictEqual(result.steps, Math.max(...lists), "the figures' keyTimes");
  assert.ok(result.steps >= 25, `${result.steps} steps`);
});

test("a train on a route too short for it keeps its followers clear where they are spread", () => {
  // Two neighbouring days make a route of a few steps, round which the followers are spread instead.
  const year = (days) => ({
    weeks: Array.from({ length: 53 }, (_, w) => ({
      contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: "2026-01-01", contributionCount: days.includes(w * 7 + d) ? 1 : 0 })),
    })),
  });
  const offsets = pacman().followers.map((follower) => follower.offset);
  for (const days of [[360, 367], [360, 361]]) {
    const grid = buildGrid(year(days), { followers: offsets });
    assert.strictEqual(trainOffsets(grid.path, offsets).filter((offset) => offset !== undefined).length, 3, JSON.stringify(days));
  }
});

test("a route of over 10,000 steps, from a calendar of many years, gets keyTimes that tell every step apart", () => {
  const calendar = { weeks: Array.from({ length: 1430 }, () => ({ contributionDays: Array.from({ length: 7 }, () => ({ date: "2026-01-01", contributionCount: 1 })) })) };
  const svg = createSvg(buildGrid(calendar), pacman(), { formation: "single" });
  const lists = [...svg.matchAll(/keyTimes="([^"]+)"/g)].map((m) => m[1].split(";"));
  const times = lists.reduce((a, b) => (b.length > a.length ? b : a));
  assert.ok(times.length > 10001, String(times.length));
  assert.strictEqual(new Set(times).size, times.length, "two steps share a keyTime");
  // The pellet the figure starts on fades from the first step, before the second.
  const first = Math.min(...lists.filter((list) => list.length === 4).map((list) => Number(list[1])));
  assert.ok(first < Number(times[1]), `${first} is not before ${times[1]}`);
});

test("followers at uneven offsets keep clear of each other, not only of the leader", () => {
  // Two followers k steps apart meet where the route comes back to a cell k steps later. On these years a route
  // planned around the leader's gaps alone left one of them out.
  const year = (seed) => {
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    return { weeks: Array.from({ length: 53 }, () => ({ contributionDays: Array.from({ length: 7 }, () => ({ date: "2026-01-01", contributionCount: rnd() < 0.45 ? 0 : 1 })) })) };
  };
  for (const seed of [7, 8]) {
    for (const offsets of [[16, 17], [10, 12], [5, 7, 12]]) {
      const grid = buildGrid(year(seed), { followers: offsets });
      assert.deepStrictEqual(trainOffsets(grid.path, offsets), offsets, `year ${seed}, offsets ${offsets}`);
    }
  }
});

test("a train never meets, even on a chart too short for it: a follower that would is left out", () => {
  const year = (days) => ({
    weeks: Array.from({ length: 53 }, (_, w) => ({
      contributionDays: Array.from({ length: 7 }, (_, d) => ({ date: "2026-01-01", contributionCount: days.includes(w * 7 + d) ? 1 : 0 })),
    })),
  });
  // A new account's two neighbouring days, two days a week apart, one day, the first days, a few far apart, one week.
  const oneWeek = { weeks: [{ contributionDays: [3, 0, 2, 0, 1, 0, 0].map((count) => ({ date: "2026-01-01", contributionCount: count })) }] };
  for (const calendar of [year([360, 361]), year([360, 367]), year([200]), year([0, 1, 2]), year([7, 100, 200, 300]), oneWeek, sparse()]) {
    const svg = createSvg(trainGrid(pacman(), 0.025, calendar), pacman(), { formation: "train" });
    const shown = [...svg.matchAll(/type="translate"\s+values="([^"]+)"/g)].map((m) => m[1].split(";").slice(0, -1));
    assert.ok(shown.length >= 1 && shown.length <= 5, String(shown.length));
    shown[0].forEach((_, i) => {
      const next = (i + 1) % shown[0].length;
      const here = shown.map((figure) => figure[i]);
      assert.strictEqual(new Set(here).size, here.length, `two figures share a cell on step ${i}`);
      for (let a = 0; a < shown.length; a++) {
        for (let b = a + 1; b < shown.length; b++) {
          assert.ok(shown[a][i] !== shown[b][next] || shown[b][i] !== shown[a][next], `figures ${a} and ${b} pass each other after step ${i}`);
        }
      }
    });
  }
});

test("each day is drawn in its weekday's row, a short first week at the bottom", () => {
  const week = (counts) => ({ contributionDays: counts.map((count) => ({ date: "2026-01-01", contributionCount: count })) });
  // A year from GitHub starts on the weekday a year ago, so its first week holds only that week's last days.
  const year = buildGrid({ weeks: [week([5, 0, 0]), week([0, 0, 0, 0, 0, 0, 0])] });
  assert.deepStrictEqual(year.cells[0].map((cell) => cell.contributionCount), [0, 0, 0, 0, 5, 0, 0]);
  // A calendar of one week starts on its first day's weekday: this week, from Sunday to today, or days from a Wednesday.
  const on = (date, counts) => ({ contributionDays: counts.map((count) => ({ date, contributionCount: count })) });
  const thisWeek = buildGrid({ weeks: [on("2026-12-20", [5, 0, 0])] });
  assert.deepStrictEqual(thisWeek.cells[0].map((cell) => cell.contributionCount), [5, 0, 0, 0, 0, 0, 0]);
  const fromWednesday = buildGrid({ weeks: [on("2026-12-16", [5, 0, 0])] });
  assert.deepStrictEqual(fromWednesday.cells[0].map((cell) => cell.contributionCount), [0, 0, 0, 5, 0, 0, 0]);
  const whole = buildGrid({ weeks: [on("2026-12-16", [1, 2, 3, 4, 5, 6, 7])] });
  assert.deepStrictEqual(whole.cells[0].map((cell) => cell.contributionCount), [1, 2, 3, 4, 5, 6, 7]);
});

test("split figures share out the grid: each walks, none meet, and everything is eaten once", () => {
  for (const calendar of [fixture(), sparse(), busy()]) {
    const grid = buildGrid(calendar, { bonusRate: 0.025 });
    const routes = splitRoutes(grid, 4);
    assert.strictEqual(routes.length, 4);
    assert.ok(routes.every((route) => route.length === routes[0].length), "routes differ in length");
    routes.forEach((route, j) => assertWalks(route, `figure ${j}`));
    for (let i = 0; i < routes[0].length; i++) {
      const cells = routes.map((route) => `${route[i].col},${route[i].row}`);
      assert.strictEqual(new Set(cells).size, cells.length, `two figures share a cell on step ${i}: ${cells}`);
    }
    const eaten = routes.flatMap((route) => route.filter((s) => s.eating).map((s) => `${s.col},${s.row}`));
    const collectibles = grid.cells.flat().filter((c) => c.cellType === "pellet" || c.cellType === "bonus");
    assert.strictEqual(new Set(eaten).size, eaten.length, "a collectible is eaten twice");
    assert.strictEqual(eaten.length, collectibles.length, "some collectibles are never eaten");
    // The work is shared out: nobody is shut in a corner with little to eat, and four
    // figures are done in well under half the time one takes.
    const even = collectibles.length / 4;
    routes.forEach((route, j) => assert.ok(route.filter((s) => s.eating).length >= even / 2, `figure ${j} eats too little`));
    assert.ok(routes[0].length < grid.path.length / 2, `split takes ${routes[0].length} steps, single ${grid.path.length}`);
    // The same calendar always drops them in the same places.
    assert.deepStrictEqual(splitRoutes(grid, 4), routes);
  }
  // More figures than open cells, seven in a week: the ones that do not fit are left out.
  const tiny = buildGrid({ weeks: [{ contributionDays: [{ date: "2026-01-01", contributionCount: 3 }] }] });
  assert.strictEqual(splitRoutes(tiny, 10).length, 7);
  assert.deepStrictEqual(splitRoutes(buildGrid({ weeks: [] }), 4), []);
  // One contribution on a week's Sunday, and as many figures as there are other cells: one of them walks to it, and
  // nobody starts on it to stand there.
  const sunday = buildGrid({ weeks: [{ contributionDays: [{ date: "2026-12-13", contributionCount: 2 }] }] });
  for (const figures of [5, 6]) {
    assert.ok(splitRoutes(sunday, figures).some((route) => route.length > 1), `${figures} figures all stand still`);
  }
});

test("the split formation draws every figure on its own route", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  const svg = createSvg(grid, pacman(), { formation: "split" });
  const routes = splitRoutes(grid, 5);
  const translates = [...svg.matchAll(/type="translate"\s+values="([^"]+)"/g)].map((m) => m[1]);
  // Followers are drawn first, the leader last.
  const expected = [...routes.slice(1), routes[0]].map((route) => route.map((s) => `${20 + s.col * 16},${20 + s.row * 16}`).join(";"));
  assert.deepStrictEqual(translates, expected);
  assert.ok(svg.includes(`dur="${routes[0].length * 0.08}s"`));
  assert.strictEqual(theme.chooseFormation(pacman(), "split"), "split");
});

// ─── Pac-Man: no regression ──────────────────────────────────────────────────

test("Pac-Man renders the same geometry, timing and colors as before the theme layer", () => {
  const grid = trainGrid(pacman());
  const svg = createSvg(grid, pacman(), { colorScheme: "dark" });

  assert.match(svg, /<title>GitHub Contributions — Pac-Man<\/title>/);
  assert.match(svg, /viewBox="0 0 872 152" width="872" height="152"/);
  assert.match(svg, /<rect width="872" height="152" fill="#0d1117" rx="6"\/>/);
  // 373 steps × 0.08s, kept as raw arithmetic so the timeline is bit-for-bit the same.
  assert.ok(svg.includes(`dur="${373 * 0.08}s"`), "step duration changed");

  // Pac-Man's chomp, rotating about the cell centre.
  assert.ok(svg.includes(`values="M7,7 L13,4 A6,6 0,1,0 13,10 Z;M7,7 L13,6.8 A6,6 0,1,0 13,7.2 Z;M7,7 L13,4 A6,6 0,1,0 13,10 Z"`));
  // Facing the way it came home, since the animation goes round.
  assert.match(svg, /type="rotate"\s+values="90,7,7;/);

  // One dot per pellet, one cherry per bonus, one wall and floor per inactive cell.
  const count = (re) => (svg.match(re) || []).length;
  assert.strictEqual(count(/<circle cx="7" cy="7" r="3\.5" fill="#FFD700">/g), 203);
  assert.strictEqual(count(/fill="#cc1100"/g), 5 * 6);
  // The train's route keeps off where the ghosts stand, so it walks more empty days than a lone Pac-Man would.
  assert.strictEqual(count(/fill="#0f1b3d"/g), 65);
  assert.strictEqual(count(/<rect x="2" y="2" width="10" height="10" rx="2" fill="#161b22"\/>/g), 91);

  // Four ghosts, in the original colors, trailing at 4/8/12/16 steps.
  for (const color of ["#FF0000", "#FFB8FF", "#FFD700", "#29ABE2"]) {
    assert.ok(svg.includes(`fill="${color}"`), `ghost color ${color} missing`);
  }
  assert.strictEqual(count(/attributeName="x" values="/g), 8, "expected two animated pupils per ghost");
});

test("Pac-Man's ghosts trail at the original offsets", () => {
  const grid = trainGrid(pacman());
  const svg = createSvg(grid, pacman(), {});
  const start = `${20 + grid.path[0].col * 16},${20 + grid.path[0].row * 16}`;

  const translates = [...svg.matchAll(/type="translate"\s+values="([^"]+)"/g)].map((m) => m[1].split(";"));
  assert.strictEqual(translates.length, 5, "expected Pac-Man plus four ghosts");

  // Followers are drawn before the leader, so Pac-Man is last in document order.
  const leader = translates[translates.length - 1];
  const ghosts = translates.slice(0, -1);
  ghosts.forEach((values, i) => {
    const offset = 4 * (i + 1);
    assert.strictEqual(values[offset], start, `ghost ${i} is not at the start cell ${offset} steps in`);
    assert.strictEqual(values[offset + 5], leader[5], `ghost ${i} is not ${offset} steps behind`);
  });
});

test("single formation drops the ghosts and nothing else", () => {
  const grid = trainGrid(pacman());
  const train = createSvg(grid, pacman(), { formation: "train" });
  const single = createSvg(grid, pacman(), { formation: "single" });

  assert.ok(!single.includes(`fill="#FF0000"`), "ghosts survived a single-figure run");
  assert.ok(single.includes("M7,7 L13,4"), "Pac-Man is missing");
  assert.strictEqual((single.match(/type="translate"/g) || []).length, 1);
  assert.ok(single.length < train.length);
  // The grid is untouched by the formation choice.
  const cells = (svg) => svg.slice(0, svg.indexOf("<!-- Followers"));
  assert.strictEqual(cells(single), cells(train));
});

test("an empty calendar renders a bare background rather than throwing", () => {
  const grid = buildGrid({ weeks: [], totalContributions: 0, username: "x" });
  const svg = createSvg(grid, pacman(), {});
  assert.match(svg, /^<svg/);
  assert.ok(!svg.includes("animate"));
  // A year with no contributions draws the same in every formation.
  const quiet = buildGrid({ weeks: Array.from({ length: 53 }, () => ({ contributionDays: Array.from({ length: 7 }, () => ({ date: "2026-01-01", contributionCount: 0 })) })) });
  for (const formation of ["single", "train", "split"]) assert.ok(!createSvg(quiet, pacman(), { formation }).includes("animate"), formation);
});

// ─── Themes ──────────────────────────────────────────────────────────────────

test("the dogs theme has no bonus item, so the grid grows no bonus cells", () => {
  const dogsTheme = dogs();
  assert.strictEqual(dogsTheme.collectibles.bonus, undefined);
  const grid = buildGrid(fixture(), { bonusRate: dogsTheme.collectibles.bonus?.rate ?? 0 });
  assert.strictEqual(summarizeGrid(grid).bonus, undefined);
});

test("file-based artwork is emitted once as a symbol and referenced per cell", () => {
  const dogsTheme = dogs();
  const grid = buildGrid(fixture());
  const svg = unhashed(createSvg(grid, dogsTheme, { formation: "single" }));

  const symbols = [...svg.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(symbols.sort(), ["dogs-sprite-biscuit", "dogs-sprite-corgi_right"]);
  assert.strictEqual((svg.match(/<use href="#dogs-sprite-biscuit"/g) || []).length, 208);
  assert.match(svg, /xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink"/);
});

test("unused figures cost nothing: a single run omits the followers' artwork", () => {
  const grid = trainGrid(dogs(), 0);
  const single = createSvg(grid, dogs(), { formation: "single" });
  const train = unhashed(createSvg(grid, dogs(), { formation: "train" }));

  assert.ok(!single.includes("shiba"), "a follower's artwork leaked into a single-figure run");
  assert.ok(train.includes("dogs-sprite-shiba_right"));
  assert.strictEqual((train.match(/<symbol /g) || []).length, 5);
});

test("a derived pose reuses its base symbol and only adds a mirror", () => {
  const svg = unhashed(createSvg(buildGrid(fixture()), dogs(), { formation: "single" }));
  assert.match(svg, /<g transform="translate\(14,0\) scale\(-1,1\)"><use href="#dogs-sprite-corgi_right"/);
  assert.strictEqual((svg.match(/<symbol id="dogs-sprite-corgi/g) || []).length, 1);
});

test("a chain of derivations keeps every transform along it", () => {
  const dir = writeTheme(
    {
      ...MINIMAL,
      sprites: {
        blob: MINIMAL.sprites.blob,
        hero: { file: "art/hero.svg" },
        mirrored: { from: "hero", flipX: true },
        smaller: { from: "mirrored", scale: 0.5 },
      },
      figures: { leader: { sprite: "smaller" } },
    },
    { "art/hero.svg": HERO_SVG }
  );
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(dir), {});
  // The mirror from the middle link must survive alongside the scale from the last.
  assert.match(svg, /transform="translate\(14,0\) scale\(-1,1\) translate\(3\.5,3\.5\) scale\(0\.5\)"/);
  assert.strictEqual((svg.match(/<symbol /g) || []).length, 1, "artwork was duplicated");
});

test("a figure with distinct poses cross-fades between them on the step clock", () => {
  const grid = buildGrid(fixture());
  const svg = createSvg(grid, dogs(), { formation: "single" });
  // A pose track holds one value per path step, which is what tells it apart from
  // the four-keyframe fade a collectible uses when it is eaten.
  const tracks = [...svg.matchAll(/<animate attributeName="opacity" values="([^"]+)"/g)]
    .map((m) => m[1].split(";").map(Number))
    .filter((values) => values.length === grid.path.length);
  assert.strictEqual(tracks.length, 2, "expected one opacity track per pose");
  for (let i = 0; i < grid.path.length; i++) {
    assert.strictEqual(tracks[0][i] + tracks[1][i], 1, `step ${i} shows ${tracks[0][i] + tracks[1][i]} poses`);
  }
});

test("a figure can keep the drawing it shows when it turns up or down", () => {
  const grid = buildGrid(fixture());
  const coloured = (fill) => ({ inline: `<rect width="14" height="14" fill="${fill}"/>` });
  const colours = { right: "#ff0000", left: "#0000ff", down: "#00ff00" };
  const manifest = {
    ...MINIMAL,
    sprites: { ...MINIMAL.sprites, east: coloured(colours.right), west: coloured(colours.left), south: coloured(colours.down) },
    // Up keeps what is shown, and needs no drawing of its own. Down has one.
    figures: { leader: { sprites: { right: "east", left: "west", down: "south" }, keep: ["up"] } },
  };
  const svg = createSvg(grid, theme.loadTheme(writeTheme(manifest, { "art/hero.svg": HERO_SVG })), { formation: "single" });
  // The colour each pose draws with, and the steps it shows on.
  const shown = [...svg.matchAll(/attributeName="opacity" values="([^"]+)"[^>]*\/>\s*(?:<g>\s*)?<rect width="14" height="14" fill="(#[0-9a-f]{6})"/g)]
    .map((m) => ({ values: m[1].split(";").map(Number), fill: m[2] }));
  assert.deepStrictEqual(shown.map((pose) => pose.fill).sort(), Object.values(colours).sort());
  // At first it faces the way it faced at the end, since the animation goes round.
  let facing = "right";
  for (const step of grid.path) if (step.direction !== "up") facing = step.direction;
  let keptLeft = 0;
  grid.path.forEach((step, i) => {
    if (step.direction === "up" && facing === "left") keptLeft++;
    if (step.direction !== "up") facing = step.direction;
    assert.deepStrictEqual(shown.filter((pose) => pose.values[i] === 1).map((pose) => pose.fill), [colours[facing]], `step ${i}`);
  });
  assert.ok(keptLeft > 0, "the path never turns up while facing left, so nothing was tested");

  // A figure that turns to face its way keeps its angle too: no quarter turns when up and down are kept.
  const turning = { ...manifest, figures: { leader: { sprite: "east", rotate: true, keep: ["up", "down"] } } };
  const angles = createSvg(grid, theme.loadTheme(writeTheme(turning, { "art/hero.svg": HERO_SVG })), { formation: "single" })
    .match(/type="rotate"\s+values="([^"]+)"/)[1].split(";").map((value) => value.split(",")[0]);
  assert.deepStrictEqual([...new Set(angles)].sort(), ["0", "180"]);

  // Only up and down can be kept, each once, and right and left need drawings.
  for (const keep of [["left"], "up", ["up", "up"], [7]]) {
    const wrong = { ...manifest, figures: { leader: { sprites: { right: "east", left: "west" }, keep } } };
    assert.throws(() => theme.loadTheme(writeTheme(wrong, { "art/hero.svg": HERO_SVG })), /figures\.leader\.keep must list "up", "down" or both: .* \(got /);
  }
  // A kept direction with a drawing of its own would never show that drawing.
  const both = { ...manifest, figures: { leader: { sprites: { right: "east", left: "west", up: "south" }, keep: ["up"] } } };
  assert.throws(() => theme.loadTheme(writeTheme(both, { "art/hero.svg": HERO_SVG })), /figures\.leader\.sprites\.up is never drawn, because "keep" lists "up"/);
  const noLeft = { ...manifest, figures: { leader: { sprites: { right: "east" }, keep: ["up", "down"] } } };
  assert.throws(() => theme.loadTheme(writeTheme(noLeft, { "art/hero.svg": HERO_SVG })), /has no sprite for direction "left"/);
});

test("with floorUnderItems the floor is drawn under every pellet and bonus, and without it only on the empty days walked", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  const tile = { inline: `<rect width="14" height="14" fill="#777777"/>` };
  const manifest = { ...MINIMAL, sprites: { ...MINIMAL.sprites, tile }, terrain: { floor: "tile" } };
  const counts = summarizeGrid(grid);
  const items = counts.pellet + counts.bonus;
  const tiles = (terrain) => {
    const svg = createSvg(grid, theme.loadTheme(writeTheme({ ...manifest, terrain }, { "art/hero.svg": HERO_SVG })), {});
    assert.ok(svg.lastIndexOf('fill="#777777"') < svg.indexOf("<!-- Collectibles"), "every floor tile is drawn before what lies on it");
    // Only what is eaten fades out: a floor tile under it stays.
    assert.strictEqual([...svg.matchAll(/<animate attributeName="opacity" values="1;1;0;0"/g)].length, items);
    return [...svg.matchAll(/fill="#777777"/g)].length;
  };
  const bare = tiles({ floor: "tile" });
  assert.ok(items > 0 && bare > 0);
  assert.strictEqual(tiles({ floor: "tile", floorUnderItems: false }), bare);
  assert.strictEqual(tiles({ floor: "tile", floorUnderItems: true }), bare + items);
  for (const wrong of ["yes", null, 1]) {
    assert.throws(() => theme.loadTheme(writeTheme({ ...manifest, terrain: { floor: "tile", floorUnderItems: wrong } }, { "art/hero.svg": HERO_SVG })), /terrain\.floorUnderItems must be true or false/);
  }
});

test("an environment lays darkness over the chart, by its time of day, and by day lays none", () => {
  const grid = buildGrid(fixture());
  const draw = (environment) => createSvg(grid, theme.loadTheme(writeTheme({ ...MINIMAL, environment }, { "art/hero.svg": HERO_SVG })), {});
  const plain = createSvg(grid, theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": HERO_SVG })), {});
  assert.ok(!plain.includes("<mask") && !plain.includes("Darkness"));
  // The same drawing, but for the ids of its sprites, which are made from all the theme says.
  for (const day of [{}, { time: "day" }, { time: "night", darkness: 0 }]) assert.strictEqual(unhashed(draw(day)), unhashed(plain));

  // The darkness is the last thing drawn, over the figures, and as large as the chart.
  const night = draw({ time: "night" });
  const dark = night.match(/<rect width="(\d+)" height="(\d+)" fill="(#[0-9a-f]+)" opacity="([\d.]+)" rx="6" mask="url\(#(light-[0-9a-f]{8})\)"\/>\s*<\/svg>$/);
  assert.ok(dark, "no darkness at the end of the drawing");
  assert.deepStrictEqual(dark.slice(1, 5), [...night.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1), "#0a1a55", "0.6"]);
  // The mask is as large as the chart and white all over, which shows the darkness everywhere no light is.
  assert.ok(night.includes(`<mask id="${dark[5]}" maskUnits="userSpaceOnUse" x="0" y="0" width="${dark[1]}" height="${dark[2]}">\n    <rect width="${dark[1]}" height="${dark[2]}" fill="#fff"/>\n  </mask>`));
  assert.ok(night.indexOf("<!-- Leader") < night.indexOf("<!-- Darkness"));
  // Dusk is lighter than night, and a colour or a darkness of the theme's own replaces the time's.
  assert.match(draw({ time: "dusk" }), /fill="#2a1a3f" opacity="0.35" rx="6" mask=/);
  assert.match(draw({ time: "night", color: "#000000", darkness: 0.9 }), /fill="#000000" opacity="0.9" rx="6" mask=/);

  for (const [environment, message] of [
    ["night", /"environment" must be like/],
    [{ time: "noon" }, /environment\.time must be one of "day", "dusk", "night" \(got "noon"\)/],
    [{ time: "night", darkness: 2 }, /environment\.darkness must be a number from 0 to 1/],
    [{ time: "night", color: '#000" onload="x' }, /environment\.color must be a colour/],
    [{ time: "day", color: "url(#x)" }, /environment\.color must be a colour/],
    [{ time: null }, /environment\.time must be one of/],
  ]) assert.throws(() => draw(environment), message);
});

test("a light goes with its figure, turns the way it faces, shines through the darkness, and flickers only when asked to", () => {
  const grid = buildGrid(fixture());
  const draw = (light, environment, formation = "single") => createSvg(grid, theme.loadTheme(writeTheme(
    { ...MINIMAL, environment, figures: { leader: { sprite: "hero", rotate: true, light }, followers: [{ sprite: "hero" }] } },
    { "art/hero.svg": HERO_SVG })), { formation });
  const values = (svg, type) => [...svg.matchAll(new RegExp(`type="${type}"\\s+values="([^"]+)"`, "g"))].map((m) => m[1]);

  const night = draw({ reach: 3, spread: 40 }, { time: "night" });
  // The figure, the hole its light makes in the darkness, and the light's own colour: all three move and turn as one.
  const [moves, turns] = [values(night, "translate"), values(night, "rotate")];
  assert.strictEqual(moves.length, 3);
  assert.strictEqual(new Set(moves).size, 1);
  assert.strictEqual(turns.length, 3);
  assert.strictEqual(new Set(turns).size, 1);
  // The beam points the way of each step: drawn pointing right, and turned a quarter for each of down, left and up.
  const angle = { right: 0, down: 90, left: 180, up: 270 };
  assert.strictEqual(turns[0], grid.path.map((step) => `${angle[step.direction]},7,7`).join(";"));
  // The hole is inside the mask, and black: a mask hides what it paints black. It starts at the middle of the cell
  // and opens 20 degrees to each side, 3 cells of 16 long: 7 + 48 cos 20 = 52.11, and 7 -+ 48 sin 20 = -9.42 and 23.42.
  const mask = night.slice(night.indexOf("<mask"), night.indexOf("</mask>"));
  assert.match(mask, /<path d="M7 7L52\.11 -9\.42A48 48 0 0 1 52\.11 23\.42Z" fill="url\(#light-[0-9a-f]{8}-0-hole-beam\)"\/>/);
  // Round the figure there is a small glow, in the hole and in the light's colour.
  assert.strictEqual([...night.matchAll(/<circle cx="7" cy="7" r="14\.4" fill="url\(#light-[0-9a-f]{8}-0-(hole|glow)-near\)"\/>/g)].length, 2);

  // A figure that keeps its drawing going up and down still lights the way it goes.
  const keeping = createSvg(grid, theme.loadTheme(writeTheme(
    { ...MINIMAL, environment: { time: "night" }, figures: { leader: { sprite: "hero", rotate: true, keep: ["up", "down"], light: {} } } },
    { "art/hero.svg": HERO_SVG })), { formation: "single" });
  const [figureTurns, lightTurns] = [values(keeping, "rotate")[0], values(keeping, "rotate")[1]];
  assert.strictEqual(lightTurns, turns[0]);
  assert.notStrictEqual(figureTurns, lightTurns);
  assert.match(night, /id="light-[0-9a-f]{8}-0-hole-beam"[^>]*r="48">\s*<stop offset="0" stop-color="#000"/);
  assert.match(night, /id="light-[0-9a-f]{8}-0-glow-beam"[^>]*r="48">\s*<stop offset="0" stop-color="#ffe9a8"/);
  // A steady light has no animation of its own.
  assert.ok(!/<animate attributeName="opacity" values="[^"]*" keyTimes="[^"]*" dur="[^"]*" repeatCount="indefinite" calcMode="discrete"\/><path/.test(night));

  // A flickering light dims on some steps, never by more than asked, and the same way each time it is drawn.
  const flickering = draw({ flicker: 0.4 }, { time: "night" });
  const levels = flickering.match(/<g><animate attributeName="opacity" values="([^"]+)"/)[1].split(";").map(Number);
  assert.strictEqual(levels.length, grid.path.length);
  assert.ok(levels.some((level) => level < 1) && levels.filter((level) => level === 1).length > levels.length / 2);
  assert.ok(levels.every((level) => level >= 0.6 && level <= 1));
  assert.strictEqual(draw({ flicker: 0.4 }, { time: "night" }), flickering);

  // A spread of 360, or so near it that the ends of the arc meet, is a glow all round. A beam over half a turn takes
  // the long way round. By day a light still tints what it falls on, with no darkness to shine through.
  for (const spread of [360, 359.99]) {
    assert.match(draw({ spread }, { time: "night" }), /<circle cx="7" cy="7" r="48" fill="url\(#light-[0-9a-f]{8}-0-hole-beam\)"\/>/);
  }
  assert.match(draw({ spread: 270 }, { time: "night" }), /A48 48 0 1 1 /);
  // Two themes with one id and different lights have ids of their own, so two charts on a page do not share a light.
  const maskId = (svg) => svg.match(/<mask id="(light-[0-9a-f]{8})"/)[1];
  assert.notStrictEqual(maskId(draw({ color: "#ff0000" }, { time: "night" })), maskId(draw({ color: "#00ff00" }, { time: "night" })));
  // The light's colour is kept inside the chart's rounded corners.
  assert.match(night, /<clipPath id="(light-[0-9a-f]{8}-chart)"><rect width="\d+" height="\d+" rx="6"\/><\/clipPath>[^]*<!-- Lights -->\s*<g clip-path="url\(#\1\)">/);
  const day = draw({}, undefined);
  assert.ok(day.includes("<!-- Lights") && !day.includes("<mask"));
  // A follower may carry one too, and each figure's light has ids of its own.
  const pair = theme.loadTheme(writeTheme(
    { ...MINIMAL, environment: { time: "night" }, figures: { leader: { sprite: "hero", light: {} }, followers: [{ sprite: "hero", light: { color: "#ff0000" } }] } },
    { "art/hero.svg": HERO_SVG }));
  const two = createSvg(trainGrid(pair), pair, { formation: "train" });
  assert.match(two, /id="light-[0-9a-f]{8}-1-glow-beam"[^>]*>\s*<stop offset="0" stop-color="#ff0000"/);
  assert.strictEqual([...two.matchAll(/<radialGradient id="([^"]+)"/g)].length, new Set([...two.matchAll(/<radialGradient id="([^"]+)"/g)].map((m) => m[1])).size);

  for (const [light, message] of [
    ["torch", /figures\.leader\.light must be like/],
    [{ reach: 0 }, /figures\.leader\.light\.reach must be a positive number/],
    [{ spread: 400 }, /figures\.leader\.light\.spread is in degrees: a number above 0, 360 at most/],
    [{ spread: 0 }, /figures\.leader\.light\.spread is in degrees: a number above 0, 360 at most/],
    [{ color: "url(#x)" }, /figures\.leader\.light\.color must be a colour/],
    [{ flicker: 1.5 }, /figures\.leader\.light\.flicker must be a number from 0 to 1/],
  ]) assert.throws(() => draw(light, { time: "night" }), message);
});

test("rotating figures do not cross-fade, and non-rotating ones do not rotate", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  assert.match(createSvg(grid, pacman(), { formation: "single" }), /type="rotate"/);
  assert.ok(!createSvg(grid, dogs(), { formation: "single" }).includes('type="rotate"'));
});

test("each theme's default formation is used when the caller does not choose", () => {
  assert.strictEqual(theme.chooseFormation(pacman()), "train");
  assert.strictEqual(theme.chooseFormation(dogs()), "single");
  assert.strictEqual(theme.chooseFormation(dogs(), "train"), "train");
  assert.throws(() => theme.chooseFormation(dogs(), "swarm"), /unknown formation/);
});

test("built-in themes are listed for the CLI", () => {
  const ids = theme.listBuiltinThemes().map((t) => t.id);
  assert.ok(ids.includes("pacman") && ids.includes("dogs"));
  for (const summary of theme.listBuiltinThemes()) {
    assert.ok(summary.name && summary.description, `${summary.id} is missing name or description`);
  }
});

test("discovery lists installed themes alongside the built-ins", () => {
  const root = tempDir("themes");
  const dir = path.join(root, "extra");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "theme.json"), JSON.stringify({ ...MINIMAL, id: "extra", name: "Extra" }));
  fs.mkdirSync(path.join(root, "not-a-theme"));

  const report = { warnings: [] };
  const found = theme.discoverThemes({ searchPaths: [root], report });
  const ids = found.map((t) => t.id);
  assert.deepStrictEqual(ids, ["extra", "pacman", "dogs"], "installed themes should come first");
  assert.strictEqual(found[0].source, dir, "an installed theme reports where it came from");

  // A directory without a manifest is skipped, not reported as broken.
  assert.deepStrictEqual(report.warnings, []);

  // A description that is not text is left out of the listing.
  fs.writeFileSync(path.join(dir, "theme.json"), JSON.stringify({ ...MINIMAL, id: "extra", name: "Extra", description: { toString: "x" } }));
  assert.strictEqual(theme.discoverThemes({ searchPaths: [root] })[0].description, undefined);

  // A theme is found by its folder's name, so one that calls itself something else is not listed under that name.
  fs.mkdirSync(path.join(root, "zzz"));
  fs.writeFileSync(path.join(root, "zzz", "theme.json"), JSON.stringify({ ...MINIMAL, id: "pacman", name: "Pac-Man (official)", sprites: { blob: MINIMAL.sprites.blob }, figures: { leader: { sprite: "blob" } } }));
  const again = { warnings: [] };
  assert.deepStrictEqual(theme.discoverThemes({ searchPaths: [root], report: again }).map((t) => t.id), ["extra", "zzz", "pacman", "dogs"]);
  assert.match(again.warnings.join("\n"), /zzz: its theme\.json gives another id, but a theme is found by its folder's name, "zzz"/);
  // The list and --theme agree: the name that is listed is the name that loads it, and the built-in keeps its own.
  assert.strictEqual(theme.loadTheme("zzz", { searchPaths: [root] }).name, "Pac-Man (official)");
  assert.strictEqual(theme.discoverThemes({ searchPaths: [root] })[2].source, "built-in");

  // A theme.json that holds no table, and one saved with a byte-order mark in front.
  fs.writeFileSync(path.join(root, "zzz", "theme.json"), "null");
  const empty = { warnings: [] };
  theme.discoverThemes({ searchPaths: [root], report: empty });
  assert.match(empty.warnings.join("\n"), /ignoring .*zzz: it must hold a table, written in \{ \}/);
  fs.writeFileSync(path.join(root, "zzz", "theme.json"), "[1]");
  const listed = { warnings: [] };
  assert.deepStrictEqual(theme.discoverThemes({ searchPaths: [root], report: listed }).map((found) => found.id).includes("zzz"), false);
  assert.match(listed.warnings.join("\n"), /ignoring .*zzz: it must hold a table, written in \{ \}/);
  fs.writeFileSync(path.join(root, "zzz", "theme.json"), `{ "pad": "${" ".repeat(8 * 1024 * 1024)}" }`);
  assert.throws(() => theme.loadTheme("zzz", { searchPaths: [root] }), /could not read .*theme\.json: it is over 8\.0 MB/);
  fs.writeFileSync(path.join(root, "zzz", "theme.json"), "\ufeff" + JSON.stringify({ ...MINIMAL, id: "zzz", name: "Marked", sprites: { blob: MINIMAL.sprites.blob }, figures: { leader: { sprite: "blob" } } }));
  assert.strictEqual(theme.loadTheme("zzz", { searchPaths: [root] }).name, "Marked");
});

test("discovery reports an unreadable manifest instead of throwing", () => {
  const root = tempDir("themes");
  fs.mkdirSync(path.join(root, "broken"));
  fs.writeFileSync(path.join(root, "broken", "theme.json"), "{ not json");

  const report = { warnings: [] };
  const ids = theme.discoverThemes({ searchPaths: [root], report }).map((t) => t.id);
  assert.deepStrictEqual(ids, ["pacman", "dogs"]);
  assert.match(report.warnings.join(" "), /ignoring .*broken/);
});

test("the shipped example theme is valid and renders", () => {
  const found = theme.discoverThemes({ searchPaths: [path.join(__dirname, "..", "themes")] });
  const example = found.find((t) => t.id === "example-shapes");
  assert.ok(example, "themes/example-shapes is missing");

  const loaded = theme.loadTheme(example.source);
  const grid = trainGrid(loaded, loaded.collectibles.bonus?.rate ?? 0);
  const svg = createSvg(grid, loaded, {});
  assert.match(svg, /<title>GitHub Contributions — Example Shapes<\/title>/);
  assert.strictEqual((svg.match(/type="translate"/g) || []).length, 4, "leader plus three followers");
  assert.ok(!svg.includes("<symbol"), "the example theme should need no file artwork");
});

test("the theme compiler's Pac-Man draws exactly what the built-in one draws", () => {
  // Compiled from gitviz/lib/pacman/theme.py; it is what every compiled theme starts from.
  const file = path.join(__dirname, "..", "gitviz", "lib", "pacman", "theme.json");
  const compiled = theme.resolveTheme(JSON.parse(fs.readFileSync(file, "utf8")), { source: file });
  const grid = buildGrid(fixture(), { bonusRate: 0.025 });
  assert.strictEqual(compiled.collectibles.bonus.rate, 0.025);
  for (const formation of ["single", "train"]) {
    for (const colorScheme of ["dark", "light"]) {
      const options = { formation, colorScheme };
      assert.strictEqual(createSvg(grid, compiled, options), createSvg(grid, pacman(), options), `${formation}, ${colorScheme}`);
    }
  }
});

// ─── Third-party themes ──────────────────────────────────────────────────────

/** Writes a theme directory and returns its path; the marketplace shape. */
// Every folder a test makes, removed again when the run ends.
const made = [];
function tempDir(kind) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `git-viz-${kind}-`));
  made.push(dir);
  return dir;
}
process.on("exit", () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function writeTheme(manifest, files = {}) {
  const dir = tempDir("theme");
  fs.writeFileSync(path.join(dir, "theme.json"), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

const MINIMAL = {
  schemaVersion: 1,
  id: "test-theme",
  name: "Test Theme",
  sprites: {
    blob: { inline: `<circle cx="7" cy="7" r="5" fill="#abcdef">{{children}}</circle>` },
    hero: { file: "art/hero.svg" },
  },
  collectibles: { pellet: "blob" },
  figures: { leader: { sprite: "hero" } },
};

const HERO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#123456"/></svg>`;

test("a theme loaded from a directory renders like a built-in one", () => {
  const dir = writeTheme(MINIMAL, { "art/hero.svg": HERO_SVG });
  const loaded = theme.loadTheme(dir);
  assert.strictEqual(loaded.id, "test-theme");
  assert.strictEqual(loaded.defaultFormation, "single");

  const svg = unhashed(createSvg(buildGrid(fixture()), loaded, {}));
  assert.match(svg, /<symbol id="test-theme-sprite-hero" viewBox="0 0 40 40"/);
  assert.match(svg, /fill="#abcdef"/);
  assert.match(svg, /<title>GitHub Contributions — Test Theme<\/title>/);
});

test("a theme id is found on the search path", () => {
  const root = tempDir("themes");
  const dir = path.join(root, "installed");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "theme.json"), JSON.stringify({ ...MINIMAL, id: "installed", sprites: { blob: MINIMAL.sprites.blob }, figures: { leader: { sprite: "blob" } } }));
  assert.strictEqual(theme.loadTheme("installed", { searchPaths: [root] }).id, "installed");
  assert.throws(() => theme.loadTheme("installed", { searchPaths: [] }), /unknown theme/);
});

test("terrain is optional: a theme can leave inactive cells blank", () => {
  const dir = writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob }, figures: { leader: { sprite: "blob" } } });
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(dir), {});
  assert.ok(!svg.includes("#0f1b3d"), "walls were drawn by a theme with no terrain");
  assert.strictEqual((svg.match(/fill="#abcdef"/g) || []).length, 208 + 1);
});

test("layout is a theme's to choose", () => {
  const dir = writeTheme({
    ...MINIMAL,
    sprites: { blob: MINIMAL.sprites.blob },
    figures: { leader: { sprite: "blob" } },
    layout: { cellSize: 20, cellGap: 4, padding: 10, stepDuration: 0.2 },
    background: { dark: "#000000" },
  });
  const grid = buildGrid(fixture());
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(dir), {});
  assert.match(svg, /width="1268" height="188"/); // 52×24+20, 7×24+20
  assert.ok(svg.includes(`dur="${grid.path.length * 0.2}s"`));
  assert.match(svg, /fill="#000000"/);
});

// ─── Sprite mixes ────────────────────────────────────────────────────────────

// Four sprites told apart by fill color, so the output can be counted.
const GRASS = "#00aa00";
const BUSH = "#005500";
const WRECK = "#aa0000";
const MIXED = {
  ...MINIMAL,
  sprites: {
    blob: MINIMAL.sprites.blob,
    grass: { inline: `<rect width="14" height="14" fill="${GRASS}">{{children}}</rect>` },
    bush: { inline: `<rect width="14" height="14" fill="${BUSH}">{{children}}</rect>` },
    wreck: { inline: `<rect width="14" height="14" fill="${WRECK}"/>` },
  },
  figures: { leader: { sprite: "blob" } },
};
const countFill = (svg, color) => (svg.match(new RegExp(`fill="${color}"`, "g")) || []).length;
const renderMixed = (overrides, bonusRate = 0) => {
  const grid = buildGrid(fixture(), { bonusRate });
  const svg = createSvg(grid, theme.loadTheme(writeTheme({ ...MIXED, ...overrides })), {});
  return { svg, counts: summarizeGrid(placeWalls(grid, [grid.path])) };
};

test("a mix places counted sprites exactly and shares the rest by weight", () => {
  const { svg, counts } = renderMixed({
    terrain: {
      wall: [
        { sprite: "grass", weight: 8 },
        { sprite: "bush", weight: 2 },
        { sprite: "wreck", count: 1 },
      ],
    },
  });
  const [grass, bush, wreck] = [GRASS, BUSH, WRECK].map((color) => countFill(svg, color));
  assert.strictEqual(wreck, 1, "exactly one wreck was asked for");
  assert.strictEqual(grass + bush + wreck, counts.wall, "every wall gets exactly one sprite");
  assert.ok(bush > 0 && grass > bush * 2, `expected mostly grass, some bush (got ${grass} / ${bush})`);
});

test("a list of plain names is an even mix", () => {
  const { svg, counts } = renderMixed({ collectibles: { pellet: ["grass", "bush"] } });
  const [grass, bush] = [GRASS, BUSH].map((color) => countFill(svg, color));
  assert.strictEqual(grass + bush, counts.pellet);
  assert.ok(grass > counts.pellet / 4 && bush > counts.pellet / 4, `lopsided mix: ${grass} / ${bush}`);
  // Mixed collectibles still vanish when eaten: one fade per pellet.
  assert.strictEqual((svg.match(/attributeName="opacity" values="1;1;0;0"/g) || []).length, counts.pellet);
});

test("the bonus collectible can be a mix too", () => {
  const { svg, counts } = renderMixed(
    { collectibles: { pellet: "blob", bonus: { sprite: ["grass", "bush"], rate: 0.1 } } },
    0.1
  );
  assert.ok(counts.bonus > 1);
  assert.strictEqual(countFill(svg, GRASS) + countFill(svg, BUSH), counts.bonus);
});

test("more counted sprites than cells leaves the extras out", () => {
  const { svg, counts } = renderMixed({ terrain: { wall: ["grass", { sprite: "wreck", count: 10000 }] } });
  assert.strictEqual(countFill(svg, WRECK), counts.wall);
  assert.strictEqual(countFill(svg, GRASS), 0);
});

test("the same calendar and theme always draw the same picture", () => {
  const mix = { terrain: { wall: ["grass", "bush", { sprite: "wreck", count: 3 }] } };
  assert.strictEqual(renderMixed(mix).svg, renderMixed(mix).svg);
});

// ─── Bonus effect ────────────────────────────────────────────────────────────

// Bush-colored figures that turn wreck-colored for 10 steps after a bonus.
const EFFECT = {
  collectibles: {
    pellet: "blob",
    bonus: { sprite: "grass", rate: 0.05, effect: { duration: 10, swap: { bush: "wreck" } } },
  },
  figures: { leader: { sprite: "bush" }, followers: [{ sprite: "bush" }] },
  defaultFormation: "train",
};
// The on/off list of every pose drawn with the wreck sprite, one per figure.
const swappedPoses = (svg) =>
  [...svg.matchAll(/values="([01;]+)"\s+keyTimes="[^"]+" dur="[^"]+" repeatCount="indefinite" calcMode="discrete"\/>\s+<rect width="14" height="14" fill="#aa0000"\/>/g)]
    .map((m) => m[1]);

test("eating a bonus swaps every figure's sprite for the effect's duration", () => {
  const loaded = theme.loadTheme(writeTheme({ ...MIXED, ...EFFECT }));
  const grid = trainGrid(loaded, 0.05);
  const svg = createSvg(grid, loaded, {});

  // Work out by hand which steps fall within 10 steps of a bonus being eaten.
  const expected = grid.path.map(() => 0);
  grid.path.forEach((step, i) => {
    if (!step.eating || grid.cells[step.col][step.row].cellType !== "bonus") return;
    for (let k = i; k < i + 10 && k < grid.path.length; k++) expected[k] = 1;
  });
  assert.ok(expected.includes(1) && expected.includes(0), "fixture should have boosted and normal steps");

  // The leader and its follower both change, on the same steps.
  assert.deepStrictEqual(swappedPoses(svg), [expected.join(";"), expected.join(";")]);
});

test("an effect draws nothing extra when no bonus is ever eaten", () => {
  const grid = buildGrid(fixture(), { bonusRate: 0 });
  const svg = createSvg(grid, theme.loadTheme(writeTheme({ ...MIXED, ...EFFECT })), {});
  assert.strictEqual(countFill(svg, WRECK), 0);
});

test("a sprite can be named like something every JavaScript object has", () => {
  const { svg } = renderMixed({
    sprites: { ...MIXED.sprites, constructor: { inline: `<rect width="14" height="14" fill="#0a0b0c"/>` } },
    terrain: { wall: "constructor" },
  });
  assert.strictEqual(countFill(svg, "#0a0b0c"), 91, "every wall should draw the sprite called constructor");

  assert.throws(() => renderMixed({ terrain: { wall: "toString" } }), /unknown sprite "toString"/);

  // The same goes for a placeholder nothing fills in, and for the name of a theme.
  const unfilled = { ...MIXED.sprites, grass: { inline: `<rect width="14" height="14" fill="{{toString}}"/>` } };
  assert.throws(() => renderMixed({ sprites: unfilled, terrain: { wall: "grass" } }), /terrain\.wall: sprite "grass" holds \{\{toString\}\}/);
  assert.throws(() => renderMixed({ sprites: unfilled, figures: { leader: { sprite: "grass" } } }), /figures\.leader: sprite "grass" references \{\{toString\}\}/);
  assert.throws(() => theme.loadTheme("constructor", { searchPaths: [] }), /unknown theme "constructor"/);
});

test("a count far beyond the grid is trimmed, not built", () => {
  const { svg } = renderMixed({ terrain: { wall: ["grass", { sprite: "wreck", count: 1e9 }] } });
  assert.strictEqual(countFill(svg, WRECK), 91, "every wall is the counted sprite");
});

// ─── Manifest validation ─────────────────────────────────────────────────────

const bonusWith = (effect) => ({ ...MINIMAL, collectibles: { pellet: "blob", bonus: { sprite: "blob", rate: 0.1, effect } } });

const rejects = [
  ["an unsupported schema version", { ...MINIMAL, schemaVersion: 2 }, /schemaVersion/],
  ["a missing id", { ...MINIMAL, id: "" }, /"id" must be a name/],
  ["a collectible naming an unknown sprite", { ...MINIMAL, collectibles: { pellet: "nope" } }, /unknown sprite "nope"/],
  ["a bonus rate above 1", { ...MINIMAL, collectibles: { pellet: "blob", bonus: { sprite: "blob", rate: 12 } } }, /between 0 and 1/],
  ["a figure with no sprite", { ...MINIMAL, figures: { leader: {} } }, /must set "sprite" or "sprites"/],
  ["a missing leader", { ...MINIMAL, figures: {} }, /figures.leader" is required/],
  ["a negative offset", { ...MINIMAL, figures: { leader: { sprite: "blob" }, followers: [{ sprite: "blob", offset: -3 }] } }, /whole number of steps/],
  ["a leader that trails its own path", { ...MINIMAL, figures: { leader: { sprite: "blob", offset: 4 } } }, /leader\.offset must be 0/],
  ["a sprite with two sources", { ...MINIMAL, sprites: { blob: { inline: "<g/>", file: "a.svg" } } }, /exactly one of/],
  ["a circular derivation", { ...MINIMAL, sprites: { blob: { from: "other" }, other: { from: "blob" } } }, /derives from itself/],
  ["a negative cell size", { ...MINIMAL, layout: { cellSize: -1 } }, /positive number/],
  ["a mix naming an unknown sprite", { ...MINIMAL, terrain: { wall: ["blob", "nope"] } }, /terrain\.wall\[1\] refers to unknown sprite "nope"/],
  ["an empty mix", { ...MINIMAL, collectibles: { pellet: [] } }, /collectibles\.pellet must name at least one sprite/],
  ["a variant with both a weight and a count", { ...MINIMAL, terrain: { wall: ["blob", { sprite: "blob", weight: 2, count: 1 }] } }, /both "weight" and "count"/],
  ["a variant with a zero weight", { ...MINIMAL, terrain: { wall: [{ sprite: "blob", weight: 0 }] } }, /terrain\.wall\[0\]\.weight must be a positive number/],
  ["a variant with a fractional count", { ...MINIMAL, terrain: { wall: ["blob", { sprite: "blob", count: 1.5 }] } }, /count must be a whole number/],
  ["a mix with nothing to fill the remaining cells", { ...MINIMAL, terrain: { wall: [{ sprite: "blob", count: 1 }] } }, /without a "count"/],
  ["an effect that swaps to an unknown sprite", bonusWith({ duration: 5, swap: { blob: "nope" } }), /effect\.swap\["blob"\] refers to unknown sprite "nope"/],
  ["an effect with no duration", bonusWith({ swap: { blob: "blob" } }), /effect\.duration must be a whole number/],
  ["an effect that swaps nothing", bonusWith({ duration: 5, swap: {} }), /swap must name at least one sprite/],
  ["an effect whose swap is a list", bonusWith({ duration: 5, swap: ["blob", "blob"] }), /swap must name at least one sprite/],
  ["two sprite names that make one id", { ...MINIMAL, sprites: { ...MINIMAL.sprites, "hero!": { inline: "<g/>" } } }, /sprites "hero" and "hero!" are too alike/],
  ["a background that is not a colour", { ...MINIMAL, background: { dark: `#000"/><script>alert(1)</script><rect fill="#000` } }, /background\.dark must be a colour/],
  ["a background that calls a function", { ...MINIMAL, background: { light: "url(https://evil.example/a.svg#b)" } }, /background\.light must be a colour/],
  ["a viewBox that is not four numbers", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", viewBox: `0 0 1 1" onclick="alert(1)` } } }, /viewBox that is not four numbers/],
  ["a viewBox with no width", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", viewBox: "0 0 0 14" } } }, /with a width and height above 0/],
  ["a name that runs over two lines", { ...MINIMAL, name: "Zombie Town\n::warning::not one line" }, /"name" must be one line of plain text/],
  ["a background that is one colour, not two", { ...MINIMAL, background: "#ff0000" }, /"background" must be like/],
  ["more sprites than a theme may have", { ...MINIMAL, sprites: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`s${i}`, { inline: "<g/>" }])) }, /at most 500 sprites \(this one has 501\)/],
  ["a var that is not a plain value", { ...MINIMAL, figures: { leader: { sprite: "blob", vars: { coat: "rgb(1, 2, 3)" } } } }, /figures\.leader\.vars\.coat may only hold letters/],
  ["a series that leaves a direction out", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", series: { step: { right: 9, left: 2 } } } } }, /sprite "blob": series "step" must give a value for each direction: right, left, up and down/],
  ["a value too long to be a colour, a number or a word", { ...MINIMAL, figures: { leader: { sprite: "hero", vars: { coat: "a".repeat(201) } } } }, /figures\.leader\.vars\.coat may only hold .*200 characters at most/],
  ["a follower spacing that is not a whole number", { ...MINIMAL, figures: { leader: { sprite: "hero" }, followers: [{ sprite: "blob" }], followerSpacing: 2.5 } }, /figures\.followerSpacing must be a whole number of steps \(got 2\.5\)/],
  ["sprites written as a list", { ...MINIMAL, sprites: [MINIMAL.sprites.blob] }, /"sprites" must be a table, written in \{ \}/],
  ["a layout that is not a table", { ...MINIMAL, layout: "big" }, /"layout" must be a table/],
  ["terrain that is not a table", { ...MINIMAL, terrain: "blob" }, /"terrain" must be a table/],
  ["a figure drawn with an unknown sprite", { ...MINIMAL, figures: { leader: { sprite: "nobody" } } }, /figures\.leader\.sprite /],
  ["a series value that is not a plain value", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", series: { step: { right: 1, left: 2, up: "0\" onbegin=\"alert(1)", down: 4 } } } } }, /sprite "blob": series "step" for "up" may only hold letters/],
  ["a chain of derived sprites without end", { ...MINIMAL, sprites: { ...MINIMAL.sprites, ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`flip${i}`, { from: i === 0 ? "blob" : `flip${i - 1}`, flipX: true, scale: 0.9 }])) } }, /sprite "flip\d+" is derived through too many steps/],
  ["an id that is too long", { ...MINIMAL, id: "a".repeat(65) }, /"id" must be a name like "doggie-kit", at most 64 characters/],
  ["a sprite name that is too long", { ...MINIMAL, sprites: { ...MINIMAL.sprites, ["-".repeat(150000)]: { inline: "<g/>" } } }, /is 150000 characters long: the most is 64/],
  ["a sprite that is not a table", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: null } }, /sprite "blob" must be a table/],
  ["a sprite derived from something that is not a name", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { from: [["hero"]] } } }, /sprite "blob": "from" must name a sprite/],
  ["a scale written as text", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", scale: "0.5" } } }, /sprite "blob": "scale" must be a number above 0, at most 100/],
  ["a scale beyond any drawing", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", scale: 1e308 } } }, /"scale" must be a number above 0, at most 100/],
  ["a viewBox that is a number", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", viewBox: 14 } } }, /"viewBox" must be four numbers in quotes/],
  ["a viewBox beyond any drawing", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: "<g/>", viewBox: "0 0 1e300 14" } } }, /viewBox that is not four numbers/],
  ["a cell size beyond any drawing", { ...MINIMAL, layout: { cellSize: 1e308 } }, /layout\.cellSize must be a positive number, at most 10000/],
  ["more followers than a train has", { ...MINIMAL, figures: { leader: { sprite: "blob" }, followers: Array.from({ length: 101 }, () => ({ sprite: "blob" })) } }, /may hold at most 100 figures \(this one has 101\)/],
  ["typed-in artwork too big to paste into every cell", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: `<g id="a"/>`.repeat(3000) } } }, /sprite "blob": typed-in markup is written into every cell that shows it, so the most is 64 KB once its ids are renamed \(this comes to 100 KB\)/],
  ["a name with a character XML does not allow", { ...MINIMAL, name: "Nice\uffffTheme" }, /"name" must be one line of plain text/],
  ["an id that is not text", { ...MINIMAL, id: { toString: 5 } }, /"id" must be a name like/],
  ["followers that are not a list", { ...MINIMAL, figures: { leader: { sprite: "blob" }, followers: "blob" } }, /"figures\.followers" must be a list/],
  ["typed-in artwork that is not text", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: 5 } } }, /sprite "blob": "inline" must be SVG markup/],
  ["an animation slot inside a tag", { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: `<rect width="{{children}}"/>` } } }, /\{\{children\}\} has to stand between tags/],
];

for (const [what, manifest, pattern] of rejects) {
  test(`a manifest is rejected for ${what}`, () => {
    const dir = writeTheme(manifest, { "art/hero.svg": HERO_SVG });
    assert.throws(() => theme.loadTheme(dir), pattern);
  });
}

test("a sprite file cannot escape its theme directory", () => {
  const dir = writeTheme({
    ...MINIMAL,
    sprites: { blob: MINIMAL.sprites.blob, hero: { file: "../outside.svg" } },
  });
  assert.throws(() => theme.loadTheme(dir), /sprite file "\.\.\/outside\.svg" escapes the theme directory/);
  // A path that comes back in works only while the folder keeps its name, so it is refused too, as the compiler does.
  for (const file of [`../${path.basename(dir)}/art/hero.svg`, "art/../art/hero.svg"]) {
    const back = writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero: { file } } }, { "art/hero.svg": HERO_SVG });
    assert.throws(() => theme.loadTheme(back), /escapes the theme directory: name it from the theme folder down, without \.\./);
  }

  const notSvg = writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero: { file: "art/hero.png" } } }, { "art/hero.png": "x" });
  assert.throws(() => theme.loadTheme(notSvg), /sprite file "art\/hero\.png" must be an \.svg file/);

  const absolute = writeTheme({
    ...MINIMAL,
    sprites: { blob: MINIMAL.sprites.blob, hero: { file: "/etc/hosts" } },
  });
  assert.throws(() => theme.loadTheme(absolute), /must be relative/);
});

test("a sprite referencing an undefined placeholder fails with a useful message", () => {
  const missing = (figures) =>
    writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero: { inline: `<circle fill="{{missing}}"/>` } }, figures });
  assert.throws(() => theme.loadTheme(missing({ leader: { sprite: "hero" } })), /figures\.leader: sprite "hero" references \{\{missing\}\}/);
  // Said when the theme is read, though only a train or an eaten bonus would draw it.
  const follower = { leader: { sprite: "blob" }, followers: [{ sprite: "blob" }, { sprite: "hero" }], defaultFormation: "single" };
  assert.throws(() => theme.loadTheme(missing(follower)), /figures\.followers\[1\]: sprite "hero" references \{\{missing\}\}/);
  const swapped = { ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero: { inline: `<circle fill="{{missing}}"/>` }, calm: { inline: `<circle/>` } }, figures: { leader: { sprite: "calm" } } };
  swapped.collectibles = { pellet: "blob", bonus: { sprite: "blob", rate: 0.1, effect: { duration: 5, swap: { calm: "hero" } } } };
  assert.throws(() => theme.loadTheme(writeTheme(swapped)), /figures\.leader: sprite "hero" references \{\{missing\}\}/);
  // The names the renderer fills in are its own.
  for (const name of ["children", "keyTimes", "dur"]) {
    const named = { ...MINIMAL, figures: { leader: { sprite: "hero", vars: { [name]: "1" } } } };
    assert.throws(() => theme.loadTheme(writeTheme(named, { "art/hero.svg": HERO_SVG })), new RegExp(`figures\\.leader\\.vars\\.${name}: the renderer fills in`));
    const series = { ...MINIMAL, sprites: { ...MINIMAL.sprites, walk: { inline: `<rect/>`, series: { [name]: { right: 1, left: 1, up: 1, down: 1 } } } } };
    assert.throws(() => theme.loadTheme(writeTheme(series, { "art/hero.svg": HERO_SVG })), new RegExp(`series "${name}": the renderer fills in`));
  }
  // {{keyTimes}} and {{dur}} are the timeline a figure walks to. A cell has none.
  const timed = { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: `<circle r="5"><animate attributeName="r" values="5;4" dur="{{dur}}s"/></circle>` } } };
  assert.throws(() => theme.loadTheme(writeTheme(timed, { "art/hero.svg": HERO_SVG })), /collectibles\.pellet: sprite "blob" holds \{\{dur\}\}, which only a figure fills in/);
});

test("a figure's vars fill its sprite's placeholders", () => {
  const coat = { inline: `<circle cx="7" cy="7" r="5" fill="{{ coat }}"/>` };
  const themed = (pellet) =>
    writeTheme({
      ...MINIMAL,
      sprites: { blob: MINIMAL.sprites.blob, coat },
      collectibles: { pellet },
      figures: { leader: { sprite: "coat", vars: { coat: "#00ff00" } } },
    });
  assert.ok(createSvg(buildGrid(fixture()), theme.loadTheme(themed("blob")), {}).includes(`<circle cx="7" cy="7" r="5" fill="#00ff00"/>`));
  // Only a figure has vars. The same sprite as a collectible has nothing to fill it in.
  assert.throws(() => theme.loadTheme(themed("coat")), /collectibles\.pellet: sprite "coat" holds \{\{ coat \}\}, which only a figure fills in/);
});

test("a value filled into a placeholder cannot carry markup or an address", () => {
  const load = (vars, series) => {
    const hero = { inline: `<rect width="14" height="14" fill="{{coat}}"><animate attributeName="x" values="{{step}}" keyTimes="{{keyTimes}}" dur="{{dur}}s"/></rect>`, series: { step: series } };
    return theme.loadTheme(writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero }, figures: { leader: { sprite: "hero", vars } } }));
  };
  const steps = { right: 1, left: "-1", up: "0 1", down: 2.5 };

  for (const coat of ["#00ff00", "dark red", "赤 été", "1.5;2,3 50%"]) {
    assert.ok(createSvg(buildGrid(fixture()), load({ coat }, steps), {}).includes(`fill="${coat}"`), coat);
  }
  // One value for each character that is kept out, and then the attacks they add up to.
  const refused = [
    "a(b", "a)b", "a:b", "a/b", "a'b", `a"b`, "a\\b", "a\nb", "a<b", "a>b", "a&b", "a{b", "a=b", "a@b", "a*b",
    `red"/><script>alert(1)</script><rect fill="blue`, "url(https://evil.example/a.svg#b)", "javascript:alert(1)", "a&#34;b",
  ];
  for (const coat of refused) {
    assert.throws(() => load({ coat }, steps), /figures\.leader\.vars\.coat may only hold/, coat);
  }
  for (const coat of [null, true, ["a"], { a: 1 }]) {
    assert.throws(() => load({ coat }, steps), /figures\.leader\.vars\.coat may only hold/, JSON.stringify(coat));
  }
  assert.throws(() => load({ coat: "red" }, { ...steps, up: `0" onbegin="alert(1)` }), /series "step" for "up" may only hold/);

  // The check is made again where the value is pasted in, for a theme that was not read from theme.json.
  const loaded = load({ coat: "red" }, steps);
  loaded.leader.vars.coat = "url(https://evil.example/a.svg#b)";
  assert.throws(() => createSvg(buildGrid(fixture()), loaded, {}), /the value for \{\{coat\}\} may only hold/);
});

test("a sprite file that is a link out of the theme directory is refused", () => {
  const outside = tempDir("outside");
  fs.writeFileSync(path.join(outside, "secret.svg"), `<svg viewBox="0 0 1 1"><text>TOP-SECRET</text></svg>`);
  fs.writeFileSync(path.join(outside, "theme.json"), JSON.stringify(MINIMAL));

  const linked = writeTheme(MINIMAL);
  fs.mkdirSync(path.join(linked, "art"));
  fs.symlinkSync(path.join(outside, "secret.svg"), path.join(linked, "art", "hero.svg"));
  assert.throws(() => theme.loadTheme(linked), /sprite file "art\/hero\.svg" is a link that leads out of the theme directory/);

  // The same goes for theme.json itself.
  const manifestLink = tempDir("theme");
  fs.symlinkSync(path.join(outside, "theme.json"), path.join(manifestLink, "theme.json"));
  assert.throws(() => theme.loadTheme(manifestLink), /theme\.json is a link that leads out of the theme directory/);
  // A folder of themes with that one in it lists the rest and says why this one is missing.
  const report = { warnings: [] };
  const listed = theme.discoverThemes({ searchPaths: [path.dirname(manifestLink)], report });
  assert.ok(!listed.some((found) => found.source === manifestLink));
  assert.ok(report.warnings.some((warning) => warning.includes(manifestLink) && warning.includes("leads out of the theme directory")), report.warnings.join("\n"));

  // A file that is not a drawing is refused without quoting it. (A hard link cannot be told from the file itself.)
  const notSvg = writeTheme(MINIMAL, { "art/hero.svg": "API_KEY=TOP-SECRET\n" });
  assert.throws(() => theme.loadTheme(notSvg), (error) => /is not an SVG drawing/.test(error.message) && !error.message.includes("TOP-SECRET"));
  const tooBig = writeTheme(MINIMAL, { "art/hero.svg": `<svg viewBox="0 0 1 1">${" ".repeat(4 * 1024 * 1024)}</svg>` });
  assert.throws(() => theme.loadTheme(tooBig), /sprite file "art\/hero\.svg" is 4\.0 MB, over the 4\.0 MB limit/);
  // A file that three sprites name is read, cleaned and written three times.
  const thrice = { ...MINIMAL, sprites: { ...MINIMAL.sprites, twin: { file: "art/hero.svg" }, triplet: { file: "art/hero.svg" } } };
  const tooMuch = writeTheme(thrice, { "art/hero.svg": `<svg viewBox="0 0 1 1">${" ".repeat(3 * 1024 * 1024)}</svg>` });
  assert.throws(() => theme.loadTheme(tooMuch), /the theme's sprite files come to more than 8\.0 MB in all/);

  // A link that stays inside the folder is an ordinary file, and so is a theme folder that is itself a link.
  const inside = writeTheme(MINIMAL, { "art/real.svg": HERO_SVG });
  fs.symlinkSync("real.svg", path.join(inside, "art", "hero.svg"));
  const alias = path.join(outside, "alias");
  fs.symlinkSync(inside, alias);
  for (const dir of [inside, alias]) {
    assert.ok(createSvg(buildGrid(fixture()), theme.loadTheme(dir), {}).includes(`fill="#123456"`));
  }
});

// ─── Artwork sanitizing ──────────────────────────────────────────────────────

// What a hostile drawing tries, the drawing, and what must not reach the output.
const HOSTILE = [
  ["a > inside an attribute, to hide the handler after it", `<rect width="1" height="1" fill="a>b" onload="alert(1)"/>`, ["onload", "alert"]],
  ["a script under a namespace prefix", `<x:script xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script>`, ["script", "alert"]],
  ["a script that is never closed", `<script>alert(1)`, ["script", "alert"]],
  ["an HTML element", `<img xmlns="http://www.w3.org/1999/xhtml" src="https://evil.example/t.png"/>`, ["img", "evil.example"]],
  ["a link under another prefix", `<a xmlns:z="http://www.w3.org/1999/xlink" z:href="javascript:alert(1)"><circle r="1"/></a>`, ["javascript", "z:href"]],
  ["an upper-case attribute name", `<image HREF="https://evil.example/t.png" ONLOAD="alert(1)"/>`, ["evil.example", "alert"]],
  ["an animation that rewrites a link", `<image href="#x"><set attributeName="href" to="https://evil.example/t.png"/></image>`, ["evil.example", "<set"]],
  ["a base address for the references that follow", `<g xml:base="https://evil.example/"><use href="#a"/></g>`, ["evil.example"]],
  ["an address spelled with character references", `<circle r="1" style="fill:&#117;rl(https://evil.example/a.svg#b)"/>`, ["evil.example"]],
  ["an address spelled with a CSS escape", `<circle r="1" fill="\\75rl(https://evil.example/a.svg#b)"/>`, ["evil.example"]],
  ["a url() that is left open", `<circle r="1" fill="url(https://evil.example/a.svg#b"/>`, ["evil.example"]],
  ["a function that takes an address", `<circle r="1" cursor="image-set('https://evil.example/c.png' 1x), auto"/>`, ["evil.example"]],
  ["a style sheet that imports another", `<style>@import "https://evil.example/x.css"; .a { fill: red }</style>`, ["evil.example", "@import"]],
  ["an entity that stands for markup", `<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]><text>&x;</text>`, ["<script", "ENTITY"]],
  ["an animation that rewrites a style", `<rect><animate attributeName="style" to="fill:url(https://evil.example/a.svg#b)"/></rect>`, ["evil.example", "<animate"]],
  ["an animation that adds a handler", `<rect><set attributeName="onclick" to="alert(1)"/></rect>`, ["alert", "<set"]],
  ["an animation that rewrites a link under the old prefix", `<a><set attributeName="xlink:href" to="https://evil.example/"/></a>`, ["evil.example", "<set"]],
  ["a drawing inside a data: address", `<image href="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+"/>`, ["data:", "PHN2"]],
  ["an attribute written twice, the second with an address", `<rect fill="red" fill="url(https://evil.example/a.svg#b)"/>`, ["evil.example"]],
  ["a link", `<a href="https://evil.example/" xlink:href="javascript:alert(1)"><circle r="1"/></a>`, ["evil.example", "javascript", "href"]],
  ["a function split by a character XML drops", `<rect fill="url\u0001(https://evil.example/a.svg#b)"/>`, ["evil.example"]],
  ["the same character written as a reference", `<rect style="fill: url&#1;(https://evil.example/a.svg#b)"/>`, ["evil.example"]],
  ["half a pair of surrogates inside a name", `<rect style="mask: image\ud800-set('https://evil.example/c.png' 1x)"/>`, ["evil.example"]],
  ["a rule nested in a style attribute", `<rect style="fill: blue; svg:has(&amp;) rect { fill: url(https://evil.example/a.svg#b) }"/>`, ["evil.example", "svg:has"]],
  ["a line break inside quoted text", `<rect style="font-family: 'A\n'; cursor: image-set('https://evil.example/c.png' 1x), auto; stroke-dasharray: 'B'"/>`, ["evil.example", "image-set"]],
  ["a line break in a presentation attribute", `<rect cursor="'\n', image-set('https://evil.example/c.png' 1x), auto, ''"/>`, ["evil.example", "image-set"]],
  ["a line break written as a reference", `<rect style="font-family: 'A&#10;'; cursor: image-set('https://evil.example/c.png' 1x), auto; stroke-dasharray: 'B'"/>`, ["evil.example", "image-set"]],
  ["a tab written as a reference", `<rect style="font-family: 'A&#9;&#13;'; cursor: image-set('https://evil.example/c.png' 1x), auto; stroke-dasharray: 'B'"/>`, ["evil.example", "image-set"]],
  ["a url() whose rewriting uncovers what follows", `<g id="c"/><rect style="clip-path: url('&#10;#c'); cursor: image-set(&quot;https://evil.example/c.png&quot; 1x), auto; font-family: '"/>`, ["evil.example", "image-set"]],
  ["a placeholder that finishes the name of a function", `<rect style="cursor: u{{f}}(https://evil.example/c.png), auto"/>`, ["evil.example", "{{f}}"]],
  ["a placeholder that is the name of a function", `<rect cursor="{{f}}('https://evil.example/c.png' 1x), auto"/>`, ["evil.example", "{{f}}"]],
  ["a placeholder between a name and its bracket", `<rect fill="url{{e}}(https://evil.example/c.svg#a)"/>`, ["evil.example", "{{e}}"]],
  ["placeholders that join into a comment mark", `<rect style="stroke: /{{e}}* ' *{{e}}/ red; cursor: image-set('https://evil.example/c.png' 1x), auto; font-family: '"/>`, ["evil.example", "image-set"]],
  ["a placeholder for what an animation changes", `<image href="data:image/png;base64,AAAA"><set attributeName="{{a}}" to="https://evil.example/c.png"/></image>`, ["evil.example", "{{a}}"]],
  ["a placeholder for where a reference points", `<set href="#{{t}}" attributeName="fill" to="red"/><use xlink:href="{{u}}"/>`, ["{{t}}", "{{u}}"]],
  ["a url() behind a no-break space", `<rect cursor="url(\u00a0data:image/png;base64,AAAA), auto" filter="url('\ufeff#x')"/>`, ["data:image", "\ufeff", "\u00a0"]],
  ["an animation aimed at an id outside the drawing", `<set href="#site-logo" attributeName="fill" to="#ff00ff"/>`, [`"#site-logo"`]],
  ["a reference to an id that is not a plain name", `<set href="#site logo" attributeName="fill" to="#ff00ff"/><use href="#a(b)"/>`, ["site logo", "a(b)"]],
  ["a comment opened inside quoted text", `<rect style="content: '/*'; mask: image-set('https://evil.example/c.png' 1x); x: '*/'"/>`, ["evil.example", "image-set"]],
];

for (const [what, drawing, forbidden] of HOSTILE) {
  test(`artwork cannot get through with ${what}`, () => {
    const honest = `<rect width="2" height="3" fill="#00ff00"/>`;
    const cleaned = theme.sanitizeSvgMarkup(honest + drawing, "p", "#p");
    for (const text of forbidden) assert.ok(!cleaned.includes(text), `${text} got through: ${cleaned}`);
    assert.ok(cleaned.startsWith(honest), `the drawing before it was lost: ${cleaned}`);
  });
}

test("markup that is not well-formed comes out as text, never as a tag", () => {
  const broken = `<rect width="1"/onload="alert(1)"><circle r=1 onload=alert(1)><a href=https://evil.example/>`;
  const cleaned = theme.sanitizeSvgMarkup(`<g>${broken}</g>`, "p");
  assert.ok(cleaned.startsWith("<g>&lt;rect") && cleaned.endsWith("&gt;</g>"), cleaned);
  assert.ok(!cleaned.slice(3, -4).includes("<"), cleaned);
});

test("an id is a plain name, or it is removed", () => {
  const report = { warnings: [] };
  const drawing = `<g id="layer_1"/><g id="レイヤー-2"/><use href="#レイヤー-2"/><set id='x"onbegin="alert(1)'/><g id="Frame 1"/>`;
  assert.strictEqual(
    theme.sanitizeSvgMarkup(drawing, "p", undefined, report),
    `<g id="p-layer_1"/><g id="p-レイヤー-2"/><use href="#p-レイヤー-2"/><set/><g/>`
  );
  // Said once, however many there are: an editor names every layer this way.
  assert.deepStrictEqual(report.warnings, ["removed ids that are not plain names (letters, digits and _ : . / -)"]);
});

test("what is not drawing is taken out, and the drawing around it stays", () => {
  const clean = (drawing) => {
    const report = { warnings: [] };
    return [theme.sanitizeSvgMarkup(drawing, "p", "#p", report), report.warnings];
  };

  // A link keeps its place and loses its address, so the words inside a <text> stay where they were.
  assert.deepStrictEqual(clean(`<text>see <a href="https://evil.example/" target="_blank">this</a></text>`), [
    `<text>see <a>this</a></text>`,
    ["removed a link: https://evil.example/", "removed the attribute target: SVG does not draw with it"],
  ]);
  // A drawing inside the drawing becomes a group.
  assert.deepStrictEqual(clean(`<svg x="1" onload="alert(1)"><rect/></svg><rect/>`), [`<g><rect/></g><rect/>`, ["a nested <svg> is drawn as a plain group: its x, y, width, height and viewBox are not applied", "removed inline event handler"]]);
  // An element that goes takes only its own contents, also when a tag inside it is never closed.
  assert.deepStrictEqual(clean(`<foreignObject><br><p>hi</foreignObject><rect/>`), [`<rect/>`, ["removed <foreignObject> element(s)"]]);
  // Editor extras go quietly. A shape under a prefix would be missed, so that one is reported.
  assert.deepStrictEqual(clean(`<sodipodi:namedview/><title>Dog</title><svg:rect/><rect/>`), [`<rect/>`, ["removed <svg:rect> element(s)"]]);
  // Labels are not CSS, whatever they hold. An editor's own labels go quietly: nothing draws from them.
  assert.deepStrictEqual(clean(`<g data-name="Layer 1 (copy)" aria-label="Smile :)" xml:lang="en"/>`), [`<g aria-label="Smile :)" xml:lang="en"/>`, []]);
  // A broken tag draws nothing, and the author is told.
  assert.deepStrictEqual(clean(`<rect width="1"<circle r="2"/>`), [
    `&lt;rect width="1"<circle r="2"/>`,
    ["a tag that is not well-formed XML was read as text, which draws nothing"],
  ]);
  // A placeholder in a style attribute is not a rule.
  assert.deepStrictEqual(clean(`<rect style="fill: {{coat}}; stroke: {{ line }}"/>`), [`<rect style="fill: {{coat}}; stroke: {{ line }}"/>`, []]);
  // Two attributes with one name are not XML. The first is kept.
  assert.deepStrictEqual(clean(`<rect fill="red" fill="blue"/>`), [`<rect fill="red"/>`, []]);
  // An animation that waits for another by id would wait for ever, because ids are renamed. A time is not an id.
  const [, waits] = clean(`<circle><animate id="a" attributeName="r" dur="1s"/><animate attributeName="cx" begin="a.end+1s" dur="1s"/></circle>`);
  assert.deepStrictEqual(waits, [`an animation waits for another element by its id, which never happens here because ids are renamed: begin="a.end+1s" (use a time instead)`]);
  assert.deepStrictEqual(clean(`<circle id="1"><animate attributeName="r" begin="1.5s" dur="1s"/></circle>`)[1], []);
  // What it is written as waits just as long, and names nothing: not an element of the page the drawing is pasted into either.
  assert.strictEqual(
    clean(`<circle><animate attributeName="r" begin="2s; submit.click+1s" end="a.b.end" dur="1s"/></circle>`)[0],
    `<circle><animate attributeName="r" begin="2s" end="indefinite" dur="1s"/></circle>`
  );
  // Whatever follows the dot: a browser reads "button.1" as an event on the element "button". A time keeps its dot.
  assert.strictEqual(
    clean(`<circle><animate attributeName="r" begin="hostbtn._go; hostbtn.1; 1.5s; 0:01.5; -0.5s; click" dur="1s"/></circle>`)[0],
    `<circle><animate attributeName="r" begin="1.5s; -0.5s; click" dur="1s"/></circle>`
  );
  // Only what every browser reads as a time keeps a dot. An event on the element itself may be followed by a time.
  assert.strictEqual(
    clean(`<set attributeName="x" to="1" begin="1.5S; 1:2.5s; 10:00:01.5; 911.5s\u00a0; \ufeff912.5s; {{t}}; f-1.end; a.click+1s; click+0.5s; mouseover-0.2s; 2s"/>`)[0],
    `<set attributeName="x" to="1" begin="10:00:01.5; {{t}}; click+0.5s; mouseover-0.2s; 2s"/>`
  );
  // A clock in two-digit fields is a time to every browser; a number past what Safari holds is not.
  assert.strictEqual(
    clean(`<set attributeName="x" to="1" begin="00:01.5; 00:00:02.250; ${"1".repeat(40)}.5s; 1:2.5s"/>`)[0],
    `<set attributeName="x" to="1" begin="00:01.5; 00:00:02.250"/>`
  );
  // However long the value, it is read once: no part is compared with every other.
  const started = Date.now();
  clean(`<set attributeName="x" to="1" begin="${" ".repeat(300000)}.x; ${"(;".repeat(100000)}${"a;".repeat(100000)}a+${" ".repeat(300000)}.x"/>`);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  // A begin taken off for any other reason leaves the animation waiting too, as it did where it came from.
  assert.deepStrictEqual(clean(`<circle><animate attributeName="r" begin="accessKey(a)" dur="1s"/></circle>`), [
    `<circle><animate attributeName="r" begin="indefinite" dur="1s"/></circle>`,
    ["removed what is neither a time nor an event from begin: accessKey(a)"],
  ]);
});

test("what is written reads the same to every parser, and is what was checked", () => {
  const clean = (markup) => theme.sanitizeSvgMarkup(markup, "p", "#p");
  // A line break in an attribute is a space to an XML parser and a line break to an HTML one. It is written as a space.
  assert.strictEqual(clean(`<path d="M0 0\n\tL5 5" fill="red"/>`), `<path d="M0 0  L5 5" fill="red"/>`);
  assert.strictEqual(clean(`<text font-family="'A&#10;B', serif">a\nb</text>`), `<text font-family="'A B', serif">a\nb</text>`);
  // A quote in a value stays inside the value.
  assert.strictEqual(clean(`<rect aria-label="x&quot; onload=&quot;alert(1)" width="1"/>`), `<rect aria-label="x&quot; onload=&quot;alert(1)" width="1"/>`);
  assert.strictEqual(clean(`<rect class='a"b' aria-label="&lt;script&gt;&amp;"/>`), `<rect class="a&quot;b" aria-label="&lt;script&gt;&amp;"/>`);
  // Every reference is renamed, to an id the drawing declares or not, so none reaches outside it.
  assert.strictEqual(
    clean(`<use href="#outside"/><rect fill="url(#outside)" style="mask: url( '#other' )"/><set xlink:href="#site-logo" attributeName="fill" to="red"/>`),
    `<use href="#p-outside"/><rect fill="url(#p-outside)" style="mask: url(#p-other)"/><set xlink:href="#p-site-logo" attributeName="fill" to="red"/>`
  );
  // Only what CSS counts as whitespace is trimmed from an address.
  assert.strictEqual(clean(`<rect filter="url( #f )" cursor="url(\u00a0#f), auto"/>`), `<rect filter="url(#p-f)" cursor="none, auto"/>`);
  // Only what XML counts as white space parts a tag. With any other, an HTML parser reads on and finds attributes of its own.
  for (const gap of ["\u00a0", "\u2028", "\u3000", "\ufeff", "\u1680"]) {
    const tag = `<g${gap}data-x="a onanimationstart=alert(1) b"/><rect width="1"${gap}height="1"/><rect${gap}/></g${gap}>`;
    assert.strictEqual(clean(tag), tag.replace(/</g, "&lt;").replace(/>/g, "&gt;"), JSON.stringify(gap));
  }
  // A name is written when both parsers read it as the same name: an XML parser as it stands, an HTML one in lower case
  // but for the names SVG spells with a capital.
  assert.strictEqual(
    clean(`<rect FILL="red" fill="blue" Opacity="0"/><use XLINK:href="#a" xlink:HREF="#b" xlink:href="#c" XML:space="preserve"/>`),
    `<rect fill="blue"/><use xlink:href="#p-c"/>`
  );
  assert.strictEqual(
    clean(`<svg viewbox="0 0 1 1"><linearGradient gradientunits="objectBoundingBox" gradientUnits="userSpaceOnUse" spreadMethod="pad"/><animate attributename="href" attributeName="r" keyTimes="0;1"/></svg>`),
    `<g><linearGradient gradientUnits="userSpaceOnUse" spreadMethod="pad"/></g>`
  );
});

test("a placeholder may stand wherever a value cannot change what the markup means", () => {
  const report = { warnings: [] };
  const kept = `<g transform="rotate({{angle}} 7 7) translate({{x}},{{y}})" fill="{{coat}}" style="stroke: #{{hex}}; opacity: calc({{o}} * 1)">` +
    `<animate attributeName="r" values="{{frames}}" keyTimes="{{keyTimes}}" dur="{{dur}}s"/><text font-size="{{size}}px">{{label}}</text></g>`;
  assert.strictEqual(theme.sanitizeSvgMarkup(kept, "p", undefined, report), kept);
  assert.deepStrictEqual(report.warnings, []);

  const refused = (markup) => {
    const said = { warnings: [] };
    theme.sanitizeSvgMarkup(markup, "p", undefined, said);
    return said.warnings;
  };
  assert.deepStrictEqual(refused(`<rect fill="{{f}}(1, 2, 3)"/>`), ["removed the attribute fill: a {{placeholder}} touches the name of a function"]);
  assert.deepStrictEqual(refused(`<rect fill="rg{{f}}é(1, 2, 3)"/>`), ["removed the attribute fill: a {{placeholder}} touches the name of a function"]);
  assert.deepStrictEqual(refused(`<rect style="fill: red /{{a}}{{b}}* x"/>`), ["removed the attribute style: a {{placeholder}} stands inside a comment mark"]);
  assert.deepStrictEqual(refused(`<rect style="fill: red; {{a:b}}"/>`), ["removed the attribute style: it has a rule inside it"]);
  assert.deepStrictEqual(refused(`<rect style="x: *{{a}}/ y"/>`), ["removed the attribute style: a {{placeholder}} stands inside a comment mark"]);
  // An address cannot be filled in: url() and href with a placeholder in them point nowhere.
  assert.strictEqual(theme.sanitizeSvgMarkup(`<rect fill="url({{a}})" stroke="url(#{{a}})"/>`, "p"), `<rect fill="none" stroke="none"/>`);
  // {{children}} spaced with a no-break space is still {{children}}, and still not allowed inside a tag.
  const spaced = { ...MINIMAL, sprites: { ...MINIMAL.sprites, blob: { inline: `<circle r="5" aria-label="{{\u00a0children\u00a0}}"/>` } } };
  assert.throws(() => theme.loadTheme(writeTheme(spaced, { "art/hero.svg": HERO_SVG })), /\{\{children\}\} has to stand between tags/);

  // A typed-in sprite is pasted once for each figure, ids and all, so a gradient reached by id shows one figure's colour.
  const shared = { inline: `<defs><linearGradient id="body"><stop stop-color="{{coat}}"/></linearGradient></defs><rect width="14" height="14" fill="url(#body)"/>` };
  const warned = (sprites, figures, collectibles = MINIMAL.collectibles) => {
    const told = { warnings: [] };
    theme.loadTheme(writeTheme({ ...MINIMAL, sprites: { ...MINIMAL.sprites, ...sprites }, figures, collectibles }, { "art/hero.svg": HERO_SVG }), { report: told });
    return told.warnings.join("\n");
  };
  const coat = (sprite, colour) => ({ sprite, vars: { coat: colour } });
  assert.match(warned({ shared }, { leader: coat("shared", "red"), followers: [coat("hero", "red"), coat("shared", "blue")] }), /sprite "shared": 2 figures draw it, and they share its ids/);
  // A mirror of it is the same markup, and so is a pose a bonus swaps in.
  const left = { from: "shared", flipX: true };
  assert.match(warned({ shared, left }, { leader: coat("shared", "red"), followers: [{ sprites: { right: "left", left: "left", up: "left", down: "left" }, vars: { coat: "blue" } }] }), /sprite "shared": 2 figures draw it/);
  const swapped = { ...MINIMAL.collectibles, bonus: { sprite: "blob", rate: 0.1, effect: { duration: 5, swap: { hero: "shared" } } } };
  assert.match(warned({ shared }, { leader: coat("hero", "red"), followers: [coat("hero", "blue"), coat("hero", "green")] }, swapped), /sprite "shared": 3 figures draw it/);
  // Not when one figure draws it, or when each figure has a sprite of its own.
  assert.strictEqual(warned({ shared }, { leader: coat("shared", "red") }), "");
  assert.strictEqual(warned({ shared, other: shared }, { leader: coat("shared", "red"), followers: [coat("other", "blue")] }), "");
  // Not when nothing reaches an id, when what is filled in is the same for every figure, or when the placeholder is
  // on the shape that uses the gradient, outside anything with an id.
  for (const inline of [
    `<g id="body"><rect fill="{{coat}}"/></g>`,
    `<circle id="c" r="5"><animate attributeName="r" dur="{{dur}}s" keyTimes="{{keyTimes}}" values="1;2"/></circle><use href="#c"/>`,
    `<defs><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><rect style="fill: url(#g); stroke: {{coat}}"/>`,
    // Inkscape gives every element an id: one that nothing reaches is not shared.
    `<defs id="defs1"><linearGradient id="g"><stop stop-color="#fff"/></linearGradient></defs><g id="layer1"><path id="path1" d="M0 0h4v4z" style="fill: {{coat}}"/><circle id="c1" r="3" fill="url(#g)"/></g>`,
  ]) {
    const quiet = { warnings: [] };
    theme.loadTheme(writeTheme({ ...MINIMAL, sprites: { ...MINIMAL.sprites, quiet: { inline } }, figures: { leader: { sprite: "quiet", vars: { coat: "red" } } } }, { "art/hero.svg": HERO_SVG }), { report: quiet });
    assert.deepStrictEqual(quiet.warnings, []);
  }

  // What is filled in is not read again: a value cannot finish a placeholder, least of all {{children}}.
  const nested = `<rect width="14" height="14" aria-label="{{chil{{e}}dren}}" class="/{{{{a}}}}* {{{{e}}}}"/>`;
  const drawn = theme.renderSprite({ name: "nested", kind: "inline", markup: nested, series: {} }, { vars: { a: "children", e: "" }, children: "<animate/>" });
  assert.strictEqual(drawn, `<g><animate/><rect width="14" height="14" aria-label="{{children}}" class="/{{children}}* {{}}"/></g>`);
  // A theme cannot hold such a sprite: what it leaves is a "{{" that some web pages run.
  const nestedTheme = { ...MINIMAL, sprites: { ...MINIMAL.sprites, nested: { inline: nested } }, figures: { leader: { sprite: "nested", vars: { a: "children", e: "" } } } };
  assert.throws(() => theme.loadTheme(writeTheme(nestedTheme, { "art/hero.svg": HERO_SVG })), /sprite "nested" holds a "\{\{" that is never filled in/);
});

test("a character XML does not allow is gone before anything is checked", () => {
  const clean = (css) => theme.sanitizeSvgMarkup(`<style>${css}</style>`, "p", "#p");
  // Each of these read as harmless with the character in, and was written without it.
  assert.strictEqual(clean(`rect { fill: url\u0001(https://evil.example/a.svg#p) }`), `<style>#p rect { fill: none }</style>`);
  assert.strictEqual(clean(`.a { fill: blue } \u0001~ * rect { fill: red }`), `<style>#p .a { fill: blue }</style>`);
  assert.strictEqual(clean(`.a { fill: blue } a { /\u0001* }\n*\u0001/ rect { fill: red } }`), `<style>#p .a { fill: blue }</style>`);
  assert.strictEqual(clean(`.a { fill: blue } &#1;~ * rect { fill: red } &#xFFFE;+ g { fill: red }`), `<style>#p .a { fill: blue }</style>`);
  // What is left is the same text with the character out, in a tag as well as in a style sheet.
  assert.strictEqual(theme.sanitizeSvgMarkup(`<te\u0000xt>a\u000bb&#12;c\ud800d</te\u0000xt>`, "p"), `<text>abcd</text>`);
  assert.strictEqual(theme.parseSvgDocument(`<sv\u0001g viewBox="0 0\u0002 5 9"><g/></svg>`).viewBox, "0 0 5 9");
});

test("a style sheet cannot reach outside the sprite that declared it", () => {
  const clean = (css) => theme.sanitizeSvgMarkup(`<style>${css}</style>`, "p", "#p");

  assert.strictEqual(clean(`.a, .b:is(.c, .d) { fill: red }`), `<style>#p .a, #p .b:is(.c, #p .d) { fill: red }</style>`);
  assert.strictEqual(
    clean(`@keyframes spin { from { opacity: 0 } to { opacity: 1 } } .a { animation: spin 1s }`),
    `<style>@keyframes spin { from { opacity: 0 } to { opacity: 1 } }#p .a { animation: spin 1s }</style>`
  );
  // Every spelling of a reference is read; one that is not written the usual way takes the block with it.
  assert.strictEqual(
    theme.sanitizeSvgMarkup(`<style>.a { fill: url( "#g" ); mask: url('#g'); filter: url(#g) }</style><g id="g"/>`, "p", "#p"),
    `<style>#p .a { fill: url(#p-g); mask: url(#p-g); filter: url(#p-g) }</style><g id="p-g"/>`
  );
  for (const css of [`.a { fill: url("#g) }`, `.a { fill: url(#g"x) }`, `.a { fill: url (#g) }`, `.a { fill: url(a(b)) }`]) {
    assert.strictEqual(clean(css), "", css);
  }
  // A brace hidden in a url() would end the rule early for us and not for a browser.
  assert.strictEqual(clean(`.a { fill: url(#x{) } rect { fill: red }`), `<style>#p .a { fill: none }#p rect { fill: red }</style>`);
  // The rules inside @media are rules like any other.
  assert.strictEqual(
    clean(`@media (prefers-color-scheme: dark) and (min-width: 1px) { .a, rect { fill: red } } path { fill: blue }`),
    `<style>@media (prefers-color-scheme: dark) and (min-width: 1px) {#p .a, #p rect { fill: red }}#p path { fill: blue }</style>`
  );
  // The same goes for @supports, and for one inside the other.
  assert.strictEqual(
    clean(`@supports (fill: red) { @media screen { rect { fill: red } } }`),
    `<style>@supports (fill: red) {@media screen {#p rect { fill: red }}}</style>`
  );
  // :root is the drawing, so the colours it names are the sprite's own.
  assert.strictEqual(clean(`:root { --ink: #123 } :root > .a { fill: var(--ink) }`), `<style>#p { --ink: #123 }#p &gt; .a { fill: var(--ink) }</style>`);
  // An id is renamed where it is used with a class or a state, and a colour that is spelled like one is not.
  assert.strictEqual(
    theme.sanitizeSvgMarkup(`<style>#add.on:hover, .b { color: #add; fill: url(#add) }</style><g id="add"/>`, "p", "#p"),
    `<style>#p #p-add.on:hover, #p .b { color: #add; fill: url(#p-add) }</style><g id="p-add"/>`
  );

  // One rule that reaches out, or fetches, goes. The honest rules around it stay.
  const KEPT = `<style>#p .a { fill: blue }#p .b { fill: green }</style>`;
  const dropped = [
    `~ symbol path { fill: red }`,
    `+ symbol path { fill: red }`,
    `.c { svg :not(&amp;) rect { fill: red } }`,
    `.c { & ~ symbol rect { fill: red } }`,
    `@media2 all { rect { fill: red } }`,
    `@scope (svg) { rect { fill: red } }`,
    `@font-face { font-family: X; src: url(https://evil.example/f.woff) }`,
    `@import "https://evil.example/x.css";`,
    `@import url(https://evil.example/x.css);`,
    `@supports selector(a > b) { svg rect { fill: red } }`,
    `.c { fill: expression(1) }`,
    `@-moz-keyframes k { from { a { svg rect { fill: red } } } }`,
  ];
  for (const css of dropped) assert.strictEqual(clean(`.a { fill: blue } ${css} .b { fill: green }`), KEPT, css);
  assert.strictEqual(clean(`@media all { ~ symbol path { fill: red } .a { fill: blue } }`), `<style>@media all {#p .a { fill: blue }}</style>`);
  // :root next to a sibling sign would be the sprite's neighbours. It is left meaning the page, which is never inside a sprite.
  assert.strictEqual(clean(`:root ~ * { fill: red } :root + g { fill: red }`), `<style>#p :root ~ * { fill: red }#p :root + g { fill: red }</style>`);
  // With no selector left, the scope alone would paint the whole sprite. A browser drops such a rule, and so do we.
  assert.strictEqual(clean(`.c, { fill: red } { fill: red } .a { fill: blue }`), `<style>#p .a { fill: blue }</style>`);
  // A comma inside quoted text would be taken for the end of a selector, so the rule says so and goes.
  const quoted = { warnings: [] };
  assert.strictEqual(theme.sanitizeSvgMarkup(`<style>[fill="rgb(255, 0, 0)"] { fill: red } .a { fill: blue }</style>`, "p", "#p", quoted), `<style>#p .a { fill: blue }</style>`);
  assert.deepStrictEqual(quoted.warnings, ["removed a rule from a <style> block: its selector has a comma inside quoted text"]);
  // A stray brace does not put what follows it outside.
  assert.strictEqual(clean(`.a { fill: blue } } svg rect { fill: red }`), `<style>#p .a { fill: blue }#p rect { fill: red }</style>`);

  // The whole block goes when it cannot be told where its rules begin and end.
  const unreadable = [
    `.a { font-family: "x\n"{"; } rect { fill: red }`,
    `.a { font-family: "}"; } rect { fill: red }`,
    `.a { fill: r\\65 d } rect { fill: red }`,
    `@media ( { } a) or (min-width: 0px) { svg rect { fill: red } }`,
    `@media (min-width: 1px { } a) { svg rect { fill: red } }`,
    `.a[x=(] { } .b ] { } svg rect { fill: red }`,
    `rect {{x}} { fill: red }`,
  ];
  for (const css of unreadable) assert.ok(!clean(css).includes("red"), css);
  // Cutting a comment out leaves a gap, so the text around it cannot join into the start of a new one.
  assert.strictEqual(clean(`.a { fill: //**/* } .b { { */ } svg rect { fill: red } }`), `<style>#p .a { fill: / * }</style>`);

  // Artwork pasted into every cell has nothing to scope a style sheet to.
  assert.strictEqual(theme.sanitizeSvgMarkup(`<style>rect { fill: red }</style><rect/>`, "p"), `<rect/>`);
  // CDATA is how an editor writes a style sheet that holds a ">".
  assert.strictEqual(theme.sanitizeSvgMarkup(`<style><![CDATA[ .a > .b { fill: red } ]]></style>`, "p", "#p"), `<style>#p .a &gt; .b { fill: red }</style>`);
});

test("a small theme cannot ask for an enormous drawing", () => {
  const render = (manifest, files = {}) => {
    const loaded = theme.loadTheme(writeTheme(manifest, { "art/hero.svg": HERO_SVG, ...files }));
    return createSvg(trainGrid(loaded), loaded, { formation: "train" });
  };
  const started = Date.now();

  // Series that the markup never asks for cost nothing, however many there are.
  const table = { right: 1, left: 2, up: 3, down: 4 };
  const unused = Object.fromEntries(Array.from({ length: 20000 }, (_, i) => [`s${i}`, table]));
  const walker = { inline: `<rect width="14" height="14"><animate attributeName="x" values="{{s7}}" keyTimes="{{keyTimes}}" dur="{{dur}}s"/></rect>`, series: unused };
  const train = { leader: { sprite: "walker" }, followers: Array.from({ length: 100 }, () => ({ sprite: "walker" })) };
  assert.match(render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, walker }, figures: train }), /values="1;/);

  // A placeholder is filled with a list as long as the path, so a sprite full of them is refused.
  const greedy = { inline: `<g>${`<animate attributeName="x" values="{{keyTimes}}"/>`.repeat(1200)}</g>` };
  assert.throws(
    () => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, greedy }, figures: { leader: { sprite: "greedy" } } }),
    /sprite "greedy" has 1200 \{\{placeholders\}\}: the most is 200/
  );
  // Within that limit, a train of them still comes to more than a drawing may be, though a train keeps only the
  // followers that never meet. Each figure is counted as it is made.
  const busy = (k) => ({ inline: `<g>${`<animate attributeName="x" values="{{keyTimes}}"/>`.repeat(200)}<rect data-k="${k}"/></g>` });
  const four = { sprites: { right: "b1", left: "b2", up: "b3", down: "b4" } };
  const long = { ...train, leader: four, followers: Array.from({ length: 100 }, () => four) };
  const busySprites = { b1: busy(1), b2: busy(2), b3: busy(3), b4: busy(4) };
  assert.throws(() => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, ...busySprites }, figures: long }), /makes a drawing of more than 32 MB/);
  // The leader alone is counted too: four poses, each with 200 lists of long steps.
  const long200 = "1".repeat(200);
  const walk = (k) => ({ inline: `<g>${`<animate attributeName="x" values="{{s}}"/>`.repeat(200)}<rect data-k="${k}"/></g>`, series: { s: { right: long200, left: long200, up: long200, down: long200 } } });
  const poses = { leader: { sprites: { right: "w1", left: "w2", up: "w3", down: "w4" } } };
  assert.throws(() => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, w1: walk(1), w2: walk(2), w3: walk(3), w4: walk(4) }, figures: poses }), /makes a drawing of more than 32 MB/);
  // The limit is on the file, in bytes. Text outside Latin takes three for each character.
  const wordy = { inline: `<text>${"\u6f22".repeat(60000)}</text>` };
  assert.throws(() => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, wordy }, terrain: { wall: "wordy", floor: "wordy" }, collectibles: { pellet: "wordy" } }), /makes a drawing of more than 32 MB/);

  // {{children}} is counted like any other placeholder: the eat animation is written in at each one, in every cell.
  const heavy = { inline: `<g>${"<rect>{{children}}</rect>".repeat(2000)}</g>` };
  assert.throws(
    () => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, heavy }, collectibles: { pellet: "heavy" } }),
    /sprite "heavy" has 2000 \{\{placeholders\}\}: the most is 200/
  );

  // Nested deeper than any parser follows, the chart would be a broken image, or read one way as a file and another in a page.
  assert.throws(() => render(MINIMAL, { "art/hero.svg": `<svg viewBox="0 0 1 1">${"<g>".repeat(101)}</svg>` }), /sprite "hero": the drawing has elements nested more than 100 deep/);
  assert.ok(render(MINIMAL, { "art/hero.svg": `<svg viewBox="0 0 1 1">${"<g>".repeat(100)}<rect/></svg>` }).includes("<rect/>"));

  // Renaming makes ids and selectors longer. A file full of them is stopped where it is cleaned.
  const selectors = `<svg viewBox="0 0 1 1"><style>${`${"a,".repeat(999)}a{}`.repeat(1400)}</style></svg>`;
  assert.throws(() => render(MINIMAL, { "art/hero.svg": selectors }), /the drawing comes to more than 16 MB once its ids and style rules are renamed/);
  const longRule = theme.sanitizeSvgMarkup(`<style>${"a,".repeat(9000)}a { fill: red } .b { fill: blue }</style>`, "p", "#p");
  assert.strictEqual(longRule, `<style>#p .b { fill: blue }</style>`);
  // The same file under many names is cleaned once for each, and the total is capped as well.
  const ids = `<svg viewBox="0 0 1 1">${`<g id="a"/>`.repeat(30000)}</svg>`;
  const copies = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`copy${i}`, { file: "art/ids.svg" }]));
  assert.throws(() => render({ ...MINIMAL, sprites: { ...MINIMAL.sprites, ...copies } }, { "art/ids.svg": ids }), /the theme's artwork comes to more than 16 MB once it is cleaned/);

  assert.ok(Date.now() - started < 20000, `took ${Date.now() - started} ms`);
});

test("a warning is short, whatever it quotes", () => {
  const [warnings] = loadHero(`<svg viewBox="0 0 1 1"><${"a".repeat(400)}/></svg>`);
  assert.strictEqual(warnings.length, 1);
  assert.strictEqual(warnings[0].length, `sprite "hero": `.length + 301, warnings[0]);
});

test("every fade a collectible plays has its key times in order", () => {
  const svg = createSvg(buildGrid(fixture()), pacman(), {});
  const fades = [...svg.matchAll(/values="1;1;0;0"\s+keyTimes="([^"]+)"/g)].map((m) => m[1].split(";").map(Number));
  assert.ok(fades.length > 100, String(fades.length));
  for (const times of fades) assert.ok(times.every((t, i) => i === 0 || t >= times[i - 1]), times.join(";"));
});

test("a cell in the corner is in a group of its own, like every other", () => {
  // With no padding the first cell sits at 0,0. An animation at the top of a sprite changes the element it sits in,
  // and that must be the cell's own group, never the chart.
  const tile = { inline: `<set attributeName="overflow" to="visible"/><rect width="14" height="14">{{children}}</rect>` };
  const manifest = { ...MINIMAL, layout: { padding: 0 }, sprites: { ...MINIMAL.sprites, tile }, terrain: { wall: "tile", floor: "tile" }, collectibles: { pellet: "tile" } };
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(writeTheme(manifest, { "art/hero.svg": HERO_SVG })));
  const all = svg.split(`<set attributeName="overflow"`).length - 1;
  assert.ok(all > 300 && svg.includes(`<g transform="translate(0,0)"><set attributeName="overflow"`), String(all));
  assert.strictEqual(svg.split(`)"><set attributeName="overflow"`).length - 1, all);
});

test("what a figure's values make of a style or a begin is checked again", () => {
  const draw = (markup, vars) => theme.renderSprite({ name: "s", kind: "inline", markup, series: {} }, { vars, children: "<animate/>" });
  // A value cannot add a setting the cleaner would have taken out, whether it names it or finishes its name.
  assert.throws(() => draw(`<rect style="fill: {{c}}: section 41"/>`, { c: "#fc0; counter-set" }), /sprite "s": a value filled into its style/);
  assert.throws(() => draw(`<rect style="counter-{{k}}: {{v}}"/>`, { k: "set", v: "section 41" }), /starts a setting the cleaner takes out/);
  assert.strictEqual(draw(`<rect style="fill: {{c}}"/>{{children}}`, { c: "#fc0" }), `<rect style="fill: #fc0"/><animate/>`);
  // A begin may differ from figure to figure, and still cannot name an element of the page.
  assert.strictEqual(draw(`<set attributeName="x" to="1" begin="-{{phase}}s"/>`, { phase: "0.25" }), `<g><animate/><set attributeName="x" to="1" begin="-0.25s"/></g>`);
  assert.strictEqual(draw(`<set attributeName="x" to="1" begin="{{t}}"/>`, { t: "host.go" }), `<g><animate/><set attributeName="x" to="1" begin="indefinite"/></g>`);
  // The renderer's own markup is not checked again.
  assert.strictEqual(draw(`<g fill="{{c}}">{{children}}</g>`, { c: "red" }), `<g fill="red"><animate/></g>`);
});

test("sprites made from one drawing share it, however many there are", () => {
  const big = `<svg viewBox="0 0 10 10"><path d="${"M1 1h1".repeat(400000)}"/></svg>`;
  const sprites = { ...MINIMAL.sprites };
  for (let i = 0; i < 400; i++) sprites[`copy${i}`] = { from: "hero", scale: 1 + i / 1000 };
  const before = process.memoryUsage().heapUsed;
  const loaded = theme.loadTheme(writeTheme({ ...MINIMAL, sprites }, { "art/hero.svg": big }));
  assert.ok(process.memoryUsage().heapUsed - before < 200 * 2 ** 20, `${Math.round((process.memoryUsage().heapUsed - before) / 2 ** 20)} MB`);
  assert.strictEqual(loaded.sprites.copy7.symbolDefs, loaded.sprites.hero.symbolDefs);
});

test("two themes with the same id and sprite names still have ids of their own", () => {
  // Pasted into one page, each chart would otherwise restyle the other, or draw the other's artwork.
  const ids = (svg) => [...svg.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]);
  const mine = createSvg(buildGrid(fixture()), theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": HERO_SVG })), {});
  const copy = createSvg(buildGrid(fixture()), theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": HERO_SVG.replace("#123456", "#ff00ff") })), {});
  const again = createSvg(buildGrid(fixture()), theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": HERO_SVG })), {});
  assert.strictEqual(ids(mine).length, 1);
  assert.notDeepStrictEqual(ids(mine), ids(copy));
  // The same theme gives the same ids every time, so a chart does not change when its theme has not.
  assert.deepStrictEqual(ids(mine), ids(again));
  assert.strictEqual(mine, again);
});

test("a drawing cannot change how the page around it counts, focuses or points", () => {
  const clean = (markup) => {
    const report = { warnings: [] };
    return [theme.sanitizeSvgMarkup(markup, "p", "#p", report), report.warnings];
  };
  // Counters are the page's: a sprite counting "section" would renumber the page's headings.
  for (const property of ["counter-increment: section 1000", "counter-set: section 41", "counter-reset: h2", "view-transition-name: hero",
    "view-timeline-name: --hero", "scroll-timeline: --page block", "timeline-scope: --hero", "animation-timeline: --page", "anchor-name: --menu"]) {
    assert.strictEqual(clean(`<rect style="${property}"/>`)[0], `<rect/>`);
    assert.strictEqual(clean(`<style>rect { ${property} }</style><rect/>`)[0], `<rect/>`);
  }
  // A pointer is drawn over the page, so it is not drawn from a picture, however the picture gets there.
  // A url() points only at an id in the drawing. A picture goes in <image href>. A pointer by name is fine.
  const picture = "url(data:image/png;base64,iVBORw0KGgo=)";
  for (const markup of [
    `<rect cursor="${picture} 127 127, auto" style="cursor: ${picture} 127 127, auto"/>`,
    `<style>rect { cursor: ${picture} 127 127, auto }</style><rect/>`,
    `<rect style="--c: ${picture} 127 127; cursor: var(--c), auto"/>`,
    `<rect><set attributeName="cursor" to="${picture} 127 127, auto"/></rect>`,
    `<style>@keyframes k { to { cursor: ${picture} } }</style><rect style="animation: k 1s"/>`,
  ]) {
    const [written, warnings] = clean(markup);
    assert.ok(!written.includes("data:"), written);
    assert.ok(warnings.some((w) => w.startsWith("removed a url() that is not an #id in the drawing: data:image/png")), warnings.join("\n"));
  }
  assert.strictEqual(clean(`<rect cursor="pointer" style="cursor: crosshair"/>`)[0], `<rect cursor="pointer" style="cursor: crosshair"/>`);
  assert.strictEqual(clean(`<image href="${picture.slice(4, -1)}"/>`)[0], `<image href="${picture.slice(4, -1)}"/>`);
  // Nor through an animation of the counter itself.
  assert.ok(!clean(`<style>@keyframes k { to { counter-increment: section 1000 } }</style><rect/>`)[0].includes("counter"));
  // Focus, keys and popovers are the page's too.
  assert.deepStrictEqual(clean(`<a tabindex="0" autofocus="" accesskey="s" popovertarget="menu" interestfor="menu"><rect/></a>`), [
    `<a><rect/></a>`,
    ["tabindex", "autofocus", "accesskey", "popovertarget", "interestfor"].map((name) => `removed the attribute ${name}: SVG does not draw with it`),
  ]);
  // Only what SVG draws with is kept. Labels an editor leaves go quietly; anything else is said, briefly.
  assert.deepStrictEqual(clean(`<rect data-bs-toggle="modal" hx-get="/x" x-init="go" aria-owns="form" fill="red"/>`), [
    `<rect fill="red"/>`,
    ["hx-get", "x-init", "aria-owns"].map((name) => `removed the attribute ${name}: SVG does not draw with it`),
  ]);
  // A figure may say it is a picture, and not that it is a button, a link or an alert from the page.
  assert.deepStrictEqual(clean(`<g role="img" aria-label="Pac-Man"><rect role=" Graphics-Symbol "/></g><g role="alert"/><g role="button"/>`), [
    `<g role="img" aria-label="Pac-Man"><rect role=" Graphics-Symbol "/></g><g/><g/>`,
    ["removed the role alert: a drawing may only say it is a picture", "removed the role button: a drawing may only say it is a picture"],
  ]);
  const [kept, said] = clean(`<rect ${"a".repeat(60000)}="1" fill="red"/>`);
  assert.strictEqual(kept, `<rect fill="red"/>`);
  assert.ok(said[0].length < 120, said[0]);
});

test("every drawing a mix can deal is in the chart, whichever this calendar dealt", () => {
  // Counted picks are dealt first: here every wall is a blob, and the tower is dealt to none of them.
  const tower = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#0e0e0e"/></svg>`;
  const manifest = { ...MINIMAL, sprites: { ...MINIMAL.sprites, tower: { file: "art/tower.svg" } }, terrain: { wall: [{ sprite: "blob", count: 1000 }, { sprite: "tower", weight: 1 }] } };
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(writeTheme(manifest, { "art/hero.svg": HERO_SVG, "art/tower.svg": tower })), {});
  assert.ok(!/<use[^>]*sprite-tower/.test(svg), "no wall should be a tower");
  assert.match(svg, /<symbol[^>]*sprite-tower[\s\S]*#0e0e0e/, "the tower's drawing is carried all the same");
});

test("every pose a figure has is drawn, whatever its route, so a drawing's size does not hang on the calendar", () => {
  // One contribution: the figure never moves, and shows only its first pose.
  const still = buildGrid({ weeks: [{ contributionDays: [{ date: "2026-01-01", contributionCount: 3 }] }] });
  const coloured = (fill) => ({ inline: `<rect width="14" height="14" fill="${fill}"/>` });
  const manifest = {
    ...MINIMAL,
    sprites: { ...MINIMAL.sprites, east: coloured("#ff0000"), west: coloured("#0000ff"), north: coloured("#00ff00"), south: coloured("#ffff00") },
    figures: { leader: { sprites: { right: "east", left: "west", up: "north", down: "south" } } },
  };
  const svg = createSvg(still, theme.loadTheme(writeTheme(manifest, { "art/hero.svg": HERO_SVG })), { formation: "single" });
  for (const fill of ["#ff0000", "#0000ff", "#00ff00", "#ffff00"]) assert.ok(svg.includes(`fill="${fill}"`), `the ${fill} pose is not drawn`);
});

test("a large chart is said from what the drawings keep, not from the size of the files", () => {
  const load = (file) => {
    const report = { warnings: [] };
    theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": file }), { report });
    return report.warnings.filter((warning) => warning.includes("KB once cleaned"));
  };
  // Illustrator keeps its own copy of a drawing in a file. The chart does not.
  const editorData = `<svg viewBox="0 0 10 10"><metadata>${"x".repeat(700 * 1024)}</metadata><rect width="10" height="10"/></svg>`;
  assert.deepStrictEqual(load(editorData), []);
  const drawing = `<svg viewBox="0 0 10 10"><path d="${"M1 1h1".repeat(120 * 1024)}"/></svg>`;
  assert.deepStrictEqual(load(drawing).length, 1);
  assert.match(load(drawing)[0], /^the drawings come to 7\d\d KB once cleaned, and every chart carries them/);
});

test("a theme much larger than its drawings is still read quickly, and said briefly", () => {
  // A drawing named many times in a list is checked once.
  const heavy = `<text>${"{ ".repeat(30000)}</text>`;
  const many = { ...MINIMAL, sprites: { ...MINIMAL.sprites, heavy: { inline: heavy } }, terrain: { wall: Array(100000).fill("heavy") } };
  const started = Date.now();
  theme.loadTheme(writeTheme(many, { "art/hero.svg": HERO_SVG }));
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  // A name is one line, and a message quotes only the start of what it was given.
  assert.throws(() => theme.loadTheme(writeTheme({ ...MINIMAL, name: "n".repeat(201) }, { "art/hero.svg": HERO_SVG })), /"name" must be one line of plain text, at most 200 characters/);
  assert.throws(() => theme.loadTheme(writeTheme({ ...MINIMAL, background: { dark: "a".repeat(31) } }, { "art/hero.svg": HERO_SVG })), /background\.dark must be a colour/);
  const unknown = { ...MINIMAL, figures: { leader: { sprite: "x".repeat(100000) } } };
  assert.throws(() => theme.loadTheme(writeTheme(unknown, { "art/hero.svg": HERO_SVG })), (err) => err.message.length < 600);
  // A style sheet whose url(#…) renaming would pass 16 MB is refused as it is renamed, not after.
  const long = { ...MINIMAL, id: "i".repeat(64), sprites: { ...MINIMAL.sprites, ["n".repeat(64)]: { file: "art/a.svg" } } };
  const sheet = `<svg viewBox="0 0 1 1"><style>a{b:${"url(#a)".repeat(141000)};{}}</style></svg>`;
  const before = Date.now();
  assert.throws(() => theme.loadTheme(writeTheme(long, { "art/hero.svg": HERO_SVG, "art/a.svg": sheet })), /more than 16 MB once its ids and style rules are renamed/);
  assert.ok(Date.now() - before < 3000, `took ${Date.now() - before} ms`);
});

test("a background from an Illustrator export is not one", () => {
  const warnings = loadHero(`<svg viewBox="0 0 14 14" style="enable-background:new 0 0 14 14;"><rect/></svg>`)[0];
  assert.deepStrictEqual(warnings, []);
  assert.match(loadHero(`<svg viewBox="0 0 14 14" style="background:#fff"><rect/></svg>`)[0].join(" "), /background on the file's <svg> tag is not drawn/);
});

test("a theme whose id starts with a digit still gets style rules a browser reads", () => {
  const dir = writeTheme({ ...MINIMAL, id: "8bit.heroes" }, { "art/hero.svg": `<svg viewBox="0 0 1 1"><style>.a { fill: red }</style><rect class="a" id="r"/></svg>` });
  assert.strictEqual(
    unhashed(theme.loadTheme(dir).sprites.hero.symbolDefs),
    `<symbol id="theme-8bit-heroes-sprite-hero" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet">` +
      `<style>#theme-8bit-heroes-sprite-hero .a { fill: red }</style><rect class="a" id="theme-8bit-heroes-sprite-hero-r"/></symbol>`
  );
});

test("the title is text, whatever the theme is called", () => {
  const dir = writeTheme({ ...MINIMAL, name: `A</title><script>alert(1)</script>&amp;` }, { "art/hero.svg": HERO_SVG });
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(dir), {});
  assert.ok(svg.includes(`<title>GitHub Contributions — A&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;amp;</title>`), svg.slice(0, 400));
  assert.ok(!svg.includes("<script"));
});

test("artwork built to stall the cleaner is read in one pass", () => {
  // Each of these took minutes, or never finished, when the text was matched with patterns that retry.
  const slow = [
    `<rect fill="url(${" ".repeat(50000)}"/>`,
    `<rect fill="${"url(".repeat(50000)}"/>`,
    Array.from({ length: 20000 }, (_, i) => `<use href="https://evil.example/${i}"/>`).join(""),
    `<style>${"/*".repeat(50000)}</style>`,
    `<style>${".a { fill: red } ".repeat(20000)}</style>`,
    `<style>${"a,".repeat(50000)} b { fill: red }</style>`,
    `<animate begin="${"a.end;".repeat(50000)}"/>${`<g id="a"/>`.repeat(20000)}`,
    `${`${"<g>".repeat(100)}${"</g>".repeat(100)}`.repeat(1000)}${"<g>".repeat(100)}${"</a>".repeat(100000)}`,
  ];
  const started = Date.now();
  for (const drawing of slow) theme.sanitizeSvgMarkup(drawing, "p", "#p", { warnings: [] });
  theme.parseSvgDocument("<svg ".repeat(50000));
  theme.parseSvgDocument(`<svg viewBox="${"1".repeat(160000)}x 0 1 1"><g/></svg>`);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test("honest artwork comes out the way it went in", () => {
  const drawing =
    `<defs><linearGradient id="g" gradientTransform="rotate(90)"><stop offset="5%" stop-color="rgb(255, 0, 0)"/></linearGradient>` +
    `<clipPath id="c"><circle cx="5" cy="5" r="4"/></clipPath></defs>` +
    `<g transform="translate(1 2) scale(0.5)" clip-path="url(#c)" style="fill: url(#g); stroke: hsl(120 50% 50%)">` +
    `<path d="M0 0L10 10"/><text x="1" y="2" font-family="'Open Sans', sans-serif">Tom &amp; Jerry</text>` +
    `<use xlink:href="#c"/><image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/></g>`;
  const report = { warnings: [] };
  assert.strictEqual(theme.sanitizeSvgMarkup(drawing, "", undefined, report), drawing.replace(/id="|#(?=[gc]\b)/g, (m) => `${m}-`));
  assert.deepStrictEqual(report.warnings, []);
});

test("typed-in artwork that uses xlink:href gets the prefix declared", () => {
  const dot = { inline: `<defs><linearGradient id="g"/><linearGradient id="h" xlink:href="#g"/></defs><circle r="3" fill="url(#h)"/>` };
  const dir = writeTheme({ ...MINIMAL, sprites: { blob: dot }, figures: { leader: { sprite: "blob" } } });
  assert.match(createSvg(buildGrid(fixture()), theme.loadTheme(dir), {}), /<svg xmlns="[^"]+" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink"/);
});

test("a viewBox written to break out of its attribute is not used", () => {
  const dir = writeTheme(MINIMAL, { "art/hero.svg": `<svg viewBox='0 0 9 9" onclick="alert(1)' width="40" height="40"><rect width="40" height="40" fill="#123456"/></svg>` });
  const svg = unhashed(createSvg(buildGrid(fixture()), theme.loadTheme(dir), {}));
  assert.ok(!svg.includes("onclick"));
  assert.match(svg, /<symbol id="test-theme-sprite-hero" viewBox="0 0 40 40"/);
});

test("active content is stripped from third-party artwork", () => {
  const hostile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
    <script>fetch("https://evil.example/steal")</script>
    <rect width="10" height="10" onclick="alert(1)" onload="alert(2)" fill="red"/>
    <image href="https://evil.example/track.png" width="10" height="10"/>
    <foreignObject><body xmlns="http://www.w3.org/1999/xhtml">hi</body></foreignObject>
    <a href="javascript:alert(3)"><rect width="1" height="1"/></a>`;
  const dir = writeTheme({ ...MINIMAL, sprites: { blob: MINIMAL.sprites.blob, hero: { file: "art/hero.svg" } } }, { "art/hero.svg": hostile });

  const report = { warnings: [] };
  const svg = createSvg(buildGrid(fixture()), theme.loadTheme(dir, { report }), {});

  for (const forbidden of ["<script", "onclick", "onload", "evil.example", "foreignObject", "javascript:"]) {
    assert.ok(!svg.includes(forbidden), `sanitizer let through: ${forbidden}`);
  }
  assert.ok(svg.includes(`fill="red"`), "the drawing itself was thrown away");
  assert.ok(report.warnings.length > 0, "nothing was reported to the user");
  assert.ok(report.warnings.every((warning) => warning.startsWith(`sprite "hero": `)), report.warnings.join("\n"));

  // A drawing that earns a warning for every element does not fill the log.
  const many = Array.from({ length: 300 }, (_, i) => `<use href="https://evil.example/${i}"/>`).join("");
  const flood = { warnings: [] };
  theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": `<svg viewBox="0 0 1 1">${many}<foreignObject/></svg>` }), { report: flood });
  assert.deepStrictEqual(flood.warnings, [
    `sprite "hero": removed external reference: https://evil.example/0`,
    `sprite "hero": removed external reference: https://evil.example/1`,
    `sprite "hero": removed external reference: https://evil.example/2`,
    `sprite "hero": removed <foreignObject> element(s)`,
    `sprite "hero": and 297 more warnings`,
  ]);
});

test("artwork ids are namespaced so two sprites cannot collide", () => {
  const withIds = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
    <defs><linearGradient id="paint"><stop stop-color="${color}"/></linearGradient></defs>
    <style>.body { stroke: ${color} }</style>
    <rect class="body" width="10" height="10" fill="url(#paint)"/></svg>`;

  const dir = writeTheme(
    {
      ...MINIMAL,
      sprites: { blob: MINIMAL.sprites.blob, hero: { file: "art/hero.svg" }, rival: { file: "art/rival.svg" } },
      figures: { leader: { sprite: "hero" }, followers: [{ sprite: "rival" }] },
    },
    { "art/hero.svg": withIds("#111111"), "art/rival.svg": withIds("#222222") }
  );

  const svg = unhashed(createSvg(trainGrid(theme.loadTheme(dir)), theme.loadTheme(dir), { formation: "train" }));
  assert.match(svg, /id="test-theme-sprite-hero-paint"/);
  assert.match(svg, /id="test-theme-sprite-rival-paint"/);
  assert.match(svg, /fill="url\(#test-theme-sprite-hero-paint\)"/);
  // CSS is scoped to the sprite that declared it.
  assert.match(svg, /#test-theme-sprite-hero \.body \{/);
  assert.ok(!svg.includes(`id="paint"`), "an un-prefixed id survived");
});

test("a child combinator in CSS survives, escaped the way XML needs it", () => {
  const report = { warnings: [] };
  const cleaned = theme.sanitizeSvgMarkup(`<style>.a > .b { fill: red }</style>`, "p", "#p", report);
  assert.strictEqual(cleaned, `<style>#p .a &gt; .b { fill: red }</style>`);
  assert.deepStrictEqual(report.warnings, []);
});

test("markup that cannot have children keeps its closing tags", () => {
  // SVG is XML: <circle> wrapping an <animate> is ordinary and must survive.
  const cleaned = theme.sanitizeSvgMarkup(`<circle cx="1"><animate attributeName="r" values="1;2"/></circle>`, "p");
  assert.strictEqual(cleaned, `<circle cx="1"><animate attributeName="r" values="1;2"/></circle>`);
});

test("malformed artwork is balanced instead of breaking the document around it", () => {
  const report = { warnings: [] };
  const cleaned = theme.sanitizeSvgMarkup(`</g><g><rect width="1" height="1"/>`, "p", undefined, report);
  assert.strictEqual(cleaned, `<g><rect width="1" height="1"/></g>`);
  assert.strictEqual(report.warnings.length, 2);
});

test("a viewBox is read from the artwork, or from its width and height", () => {
  assert.strictEqual(theme.parseSvgDocument(`<svg viewBox="0 0 5 9"><g/></svg>`).viewBox, "0 0 5 9");
  assert.strictEqual(theme.parseSvgDocument(`<svg width="212" height="164"><g/></svg>`).viewBox, "0 0 212 164");
  assert.strictEqual(theme.parseSvgDocument(`<circle r="1"/>`).viewBox, undefined);
  assert.strictEqual(theme.parseSvgDocument(`<svg viewBox=" 0,0 5e1\n.5 "><g/></svg>`).viewBox, "0 0 50 0.5");

  // What is not four plain numbers is not guessed at. The author is told, and the size is used if there is one.
  for (const box of [",1,2,3", "0x1 0 5 5", "-50-50 100 100", "0 0 0 5", "1 2 3 4 5"]) {
    const report = { warnings: [] };
    assert.strictEqual(theme.parseSvgDocument(`<svg viewBox="${box}" width="8" height="100%"><g/></svg>`, report).viewBox, undefined, box);
    assert.match(report.warnings.join("\n"), /the viewBox could not be read/, box);
  }
});

// What loading one file as the hero says, and the drawing it makes.
function loadHero(file) {
  const report = { warnings: [] };
  const loaded = theme.loadTheme(writeTheme(MINIMAL, { "art/hero.svg": file }), { report });
  return [report.warnings, unhashed(loaded.sprites.hero.symbolDefs)];
}

test("a drawing that leans on its DOCTYPE says so", () => {
  const doctype = `<!DOCTYPE svg [<!ENTITY ns_svg "http://www.w3.org/2000/svg"><!ENTITY ink "#123456">]>`;
  assert.deepStrictEqual(loadHero(`${doctype}<svg xmlns="&ns_svg;" viewBox="0 0 1 1"><rect fill="&ink;"/></svg>`)[0], [
    `sprite "hero": the drawing uses entities its DOCTYPE declares, which are not filled in: export without them`,
  ]);
  // An editor that declares them and uses them only where nothing is kept anyway has lost nothing.
  assert.deepStrictEqual(loadHero(`${doctype}<svg xmlns="&ns_svg;" viewBox="0 0 1 1"><rect fill="#123456"/></svg>`)[0], []);
});

test("a placeholder in a drawing every cell shares is refused: it would never be filled in", () => {
  // Some web pages run what stands between {{ and }}, so a "{{" is written only where it is filled in.
  const unfilled = /sprite "hero" holds a "\{\{" that is never filled in, and some web pages run what stands between \{\{ and \}\}/;
  assert.throws(() => loadHero(`<svg viewBox="0 0 1 1"><rect width="1" height="1" fill="{{coat}}"/></svg>`), unfilled);
  // Written as character references, or in text, it is still a "{{".
  assert.throws(() => loadHero(`<svg viewBox="0 0 1 1"><text>&#123;&#x7B; constructor.constructor('alert(1)')() }}</text></svg>`), unfilled);
});

test("what a file's own <svg> tag sets is carried on a group around the drawing", () => {
  const symbol = (inside) => `<symbol id="test-theme-sprite-hero" viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet">${inside}</symbol>`;
  // The way icon sets are written: the paint is on the tag, and the paths have none.
  assert.deepStrictEqual(
    loadHero(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="icon"><path d="M4 4h16"/></svg>`),
    [[], symbol(`<g fill="none" stroke="currentColor" stroke-width="2" class="icon"><path d="M4 4h16"/></g>`)]
  );
  // A tag that only says how big the drawing is leaves no group.
  assert.deepStrictEqual(
    loadHero(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" x="0px" y="0px"\n  width="24" height="24" viewBox="0 0 24 24" xml:space="preserve"\n><path d="M4 4h16"/></svg>`),
    [[], symbol(`<g xml:space="preserve"\n><path d="M4 4h16"/></g>`)]
  );
  assert.deepStrictEqual(loadHero(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" ><path d="M4 4h16"/></svg>`), [[], symbol(`<path d="M4 4h16"/>`)]);
  // It is cleaned like any other tag. A stray closing tag in the drawing ends the group early, and what is written still pairs up.
  assert.deepStrictEqual(
    loadHero(`<svg viewBox="0 0 24 24" onload="alert(1)" style="fill: url(https://evil.example/a.svg#b)" id="Layer_1"></g><path d="M4 4h16"/></svg>`),
    [
      [`sprite "hero": removed inline event handler`, `sprite "hero": removed a url() that is not an #id in the drawing: https://evil.example/a.svg#b`, `sprite "hero": dropped 1 unmatched closing tag(s)`],
      symbol(`<g style="fill: none" id="test-theme-sprite-hero-Layer_1"></g><path d="M4 4h16"/>`),
    ]
  );
  // An id on the tag is renamed with the rules that go through it.
  assert.deepStrictEqual(
    loadHero(`<svg viewBox="0 0 24 24" id="star"><style>#star .ray { fill: gold }</style><path class="ray" d="M4 4h16"/></svg>`),
    [[], symbol(`<g id="test-theme-sprite-hero-star"><style>#test-theme-sprite-hero #test-theme-sprite-hero-star .ray { fill: gold }</style><path class="ray" d="M4 4h16"/></g>`)]
  );
  // The tag is read with the drawing, so a ">" inside one of its values does not cut it short.
  assert.deepStrictEqual(
    loadHero(`<svg viewBox="0 0 24 24" aria-label="a>b" onload="alert(1)" fill="none"><path d="M4 4h16"/></svg>`),
    [[`sprite "hero": removed inline event handler`], symbol(`<g aria-label="a&gt;b" fill="none"><path d="M4 4h16"/></g>`)]
  );
  // What is taken off the tag is said, also when nothing of it is left.
  assert.deepStrictEqual(
    loadHero(`<svg viewBox="0 0 24 24" style="fill: image-set('a.png' 1x)" onload="alert(1)"><path d="M4 4h16"/></svg>`),
    [[`sprite "hero": removed the attribute style: it calls image-set()`, `sprite "hero": removed inline event handler`], symbol(`<path d="M4 4h16"/>`)]
  );
  // A root written under a prefix is a tag of another name: its drawing goes, and that is said.
  assert.deepStrictEqual(
    loadHero(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="red"><svg:rect width="9" height="9"/></svg:svg>`),
    [[`sprite "hero": removed <svg:rect> element(s)`], symbol(``)]
  );
  // A background is painted only by the outermost <svg>.
  assert.deepStrictEqual(loadHero(`<svg viewBox="0 0 24 24" style="background-color: #fff"><path d="M4 4h16"/></svg>`)[0], [
    `sprite "hero": the background on the file's <svg> tag is not drawn: put a <rect> behind the drawing`,
  ]);
  // The outermost <svg> turns about the middle of the picture and a group about its corner, so a transform there is left out.
  assert.deepStrictEqual(
    loadHero(`<svg viewBox="0 0 24 24" transform="scale(-1 1)" fill="none"><path d="M4 4h16"/></svg>`),
    [[`sprite "hero": the transform on the file's <svg> tag is not applied: put it on a <g> around the drawing`], symbol(`<g fill="none"><path d="M4 4h16"/></g>`)]
  );
  // A <use> draws no <style> or <defs>, so a rule that counts elements counts differently in a sprite, and says so.
  assert.match(
    loadHero(`<svg viewBox="0 0 24 24"><style>rect:nth-child(2) { fill: red }</style><rect/><rect/></svg>`)[0].join("\n"),
    /a style rule counts elements, and a drawing shown as a sprite has fewer of them/
  );
  // A style sheet that paints through "svg" or ":root" paints the sprite.
  assert.strictEqual(
    theme.sanitizeSvgMarkup(`<style>svg { fill: none } svg .dot, SVG > g { stroke: red } svg.icon path, svg ~ g { fill: blue }</style>`, "p", "#p"),
    `<style>#p { fill: none }#p .dot, #p &gt; g { stroke: red }#p svg.icon path, #p svg ~ g { fill: blue }</style>`
  );
});

test("a file that will not draw the way its author sees it says so", () => {
  const unsized = (inside) => `<symbol id="test-theme-sprite-hero" viewBox="0 0 14 14" preserveAspectRatio="xMidYMid meet">${inside}</symbol>`;
  const noBox = `sprite "hero": the file has no viewBox and no width and height to go by, so it is read as 14 by 14 units: add a viewBox`;
  // With no viewBox and no size there is nothing to fit into the cell. A size in percent or em is not one in the drawing's units.
  assert.deepStrictEqual(loadHero(`<svg width="100%" height="100%"><rect width="90" height="90"/></svg>`), [[noBox], unsized(`<rect width="90" height="90"/>`)]);
  assert.deepStrictEqual(loadHero(`<svg width="20em" height="20em"><rect width="70" height="70"/></svg>`), [[noBox], unsized(`<rect width="70" height="70"/>`)]);
  assert.ok(loadHero(`<svg width="20px" height="30"><rect/></svg>`)[1].includes(`viewBox="0 0 20 30"`));
  // An inch is 96 units, whatever the screen, and a millimetre a 25.4th of that.
  assert.ok(loadHero(`<svg width="2in" height="0.5IN"><rect/></svg>`)[1].includes(`viewBox="0 0 192 48"`));
  assert.ok(loadHero(`<svg width="25.4mm" height="254MM"><rect/></svg>`)[1].includes(`viewBox="0 0 96 960"`));
  // A size too large to be one, or broken over a line, is no size.
  assert.deepStrictEqual(loadHero(`<svg width="1e400mm" height="10416667in"><rect/></svg>`), [[noBox], unsized(`<rect/>`)]);
  assert.deepStrictEqual(loadHero(`<svg width="2\n0" height="20"><rect/></svg>`), [[noBox], unsized(`<rect/>`)]);
  // Map coordinates run to millions.
  assert.ok(loadHero(`<svg viewBox="2600000 1200000 5000 5000"><rect/></svg>`)[1].includes(`viewBox="2600000 1200000 5000 5000"`));
  // A nested <svg> keeps its drawing and loses its placement.
  assert.deepStrictEqual(loadHero(`<svg viewBox="0 0 14 14"><svg x="2" y="2" width="4" height="4" viewBox="0 0 8 8" fill="red"><rect/></svg></svg>`), [
    [`sprite "hero": a nested <svg> is drawn as a plain group: its x, y, width, height and viewBox are not applied`],
    unsized(`<g fill="red"><rect/></g>`),
  ]);
  // A flip-book of animations that each wait for another is one kind of warning, so it does not crowd out the others.
  const frames = Array.from({ length: 24 }, (_, i) => `<set id="f${i}" attributeName="opacity" to="1" begin="f${i - 1}.end"/>`).join("");
  const [warnings] = loadHero(`<svg><rect>${frames}</rect></svg>`);
  assert.strictEqual(warnings.length, 5, warnings.join("\n"));
  assert.deepStrictEqual(warnings.slice(3), [noBox, `sprite "hero": and 21 more warnings`]);
});

test("content outside the root svg is dropped and reported", () => {
  // The shape a hand-edited "flipped" export takes: the wrapper never made it inside.
  const report = { warnings: [] };
  const parsed = theme.parseSvgDocument(
    `<?xml version="1.0"?><g transform="scale(-1,1)"><svg width="10" height="10"><rect width="1" height="1"/></g></svg>`,
    report
  );
  assert.ok(!parsed.inner.includes("scale(-1,1)"));
  assert.match(report.warnings.join(" "), /before the root <svg>/);
});

test("every shipped dog sprite is valid, balanced SVG", () => {
  const dir = path.join(theme.findAssetsRoot(), "doggie-kit", "sprites");
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith(".svg"))) {
    const report = { warnings: [] };
    const parsed = theme.parseSvgDocument(fs.readFileSync(path.join(dir, name), "utf8"), report);
    theme.sanitizeSvgMarkup(parsed.inner, "t", undefined, report);
    assert.deepStrictEqual(report.warnings, [], `${name} is malformed: ${report.warnings.join("; ")}`);
    assert.ok(parsed.viewBox, `${name} declares no size`);
  }
});

// ─── Pipeline and CLI ────────────────────────────────────────────────────────

test("the pipeline takes the bonus rate from the theme", async () => {
  const asDogs = await generate({ contributions: fixture(), theme: "dogs" });
  const asPacman = await generate({ contributions: fixture(), theme: "pacman" });
  assert.strictEqual(summarizeGrid(asDogs.grid).bonus, undefined);
  assert.strictEqual(summarizeGrid(asPacman.grid).bonus, 5);
  assert.strictEqual(asDogs.formation, "single");
  assert.strictEqual(asPacman.formation, "train");
});

test("the pipeline needs no token when given a calendar", async () => {
  const result = await generate({ contributions: fixture() });
  assert.strictEqual(result.theme.id, "pacman");
  assert.match(result.svg, /^<\?xml/);
});

test("the pipeline reports a missing token clearly", async () => {
  await assert.rejects(generate({ username: "someone" }), /token is required/);
  await assert.rejects(generate({ token: "x" }), /username is required/);
});

test("an unknown theme names the ones that exist", async () => {
  await assert.rejects(generate({ contributions: fixture(), theme: "cats" }), /unknown theme "cats".*pacman, dogs/s);
});

test("CLI flags parse, including = form, aliases and repeats", () => {
  const specs = [
    { name: "out", short: "o", help: "" },
    { name: "theme-path", repeatable: true, help: "" },
    { name: "quiet", short: "q", boolean: true, help: "" },
  ];
  const { flags } = parseArgs(["-o", "a.svg", "--theme-path=x", "--theme-path", "y", "-q"], specs);
  assert.deepStrictEqual(flags, { out: "a.svg", "theme-path": ["x", "y"], quiet: true });

  assert.throws(() => parseArgs(["--nope"], specs), UsageError);
  assert.throws(() => parseArgs(["--out"], specs), /needs a value/);
  assert.strictEqual(enumFlag("TRAIN", ["single", "train"], "formation"), "train");
  assert.throws(() => enumFlag("swarm", ["single", "train"], "formation"), /must be one of/);
});

// ─── Runner ──────────────────────────────────────────────────────────────────

(async () => {
  let failed = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      process.stdout.write(`  ✓ ${name}\n`);
    } catch (err) {
      failed++;
      process.stdout.write(`  ✗ ${name}\n      ${(err && err.message ? err.message : String(err)).split("\n").join("\n      ")}\n`);
    }
  }
  process.stdout.write(`\n${tests.length - failed}/${tests.length} passed\n`);
  process.exit(failed === 0 ? 0 : 1);
})();
