import type { ContributionGrid } from "@git-contrib-viz/github-contributions";
import type { Direction } from "@git-contrib-viz/theme";

export type { Direction };

/**
 * What occupies a cell. Deliberately theme-neutral: the grid decides *what kind*
 * of thing is in a cell, and a theme decides what that looks like. A `pellet` is
 * a dot to Pac-Man and a biscuit to the dogs.
 */
export type CellType =
  /** An active contribution day — holds the theme's common collectible. */
  | "pellet"
  /** An active day promoted to the theme's rare collectible, if it has one. */
  | "bonus"
  /** Inactive day: open ground. */
  | "floor"
  /** Inactive day that no figure walks, drawn as a wall: see {@link placeWalls}. */
  | "wall";

export interface Cell {
  col: number;
  row: number;
  contributionCount: number;
  cellType: CellType;
}

export interface PathStep {
  col: number;
  row: number;
  direction: Direction;
  /** True when the figure on this route collects something on arriving here. */
  eating: boolean;
}

/**
 * The calendar as a grid, and the route the leader takes through it: one cell per step, eating every
 * contribution. The routes are planned on open ground, and the walls are placed afterwards, where no
 * figure walks: see {@link placeWalls}.
 */
export interface TraversalGrid {
  cells: Cell[][];
  cols: number;
  rows: number;
  path: PathStep[];
}

/** @deprecated Use {@link TraversalGrid} — the grid is not Pac-Man-specific. */
export type PacmanGrid = TraversalGrid;

export interface GridOptions {
  /**
   * Fraction of active days promoted to the theme's rare collectible, 0–1.
   * Pass 0 — or leave it, for a theme with no bonus item — and no cell becomes a
   * bonus at all. Comes from the theme's `collectibles.bonus.rate`.
   */
  bonusRate?: number;
  /**
   * How many steps behind the leader each follower trails, for a train. The route then keeps off the cells
   * where a follower will stand, and its own last steps as far back as the last follower (at most 16),
   * where it has another way, and the start is picked so that the figures meet as seldom as they can.
   */
  followers?: number[];
}

const CARDINAL: { dc: number; dr: number; dir: Direction }[] = [
  { dc: 1, dr: 0, dir: "right" },
  { dc: 0, dr: 1, dir: "down" },
  { dc: -1, dr: 0, dir: "left" },
  { dc: 0, dr: -1, dir: "up" },
];

const MAX_WALL_CLUSTER = 8;

/**
 * The most steps back a route keeps off: as far as Pac-Man's last ghost. Keeping off more of its own
 * route sends it the long way round, and a theme can trail its followers as far back as it likes.
 */
const LONGEST_TRAIL = 16;

/**
 * The most starts a train's route is tried from: every contribution of a year. Each is a whole walk, so a train
 * whose figures meet from every start (many followers, or followers a step or two apart) takes a few seconds to plan.
 */
const MOST_STARTS = 400;

export function buildGrid(
  contributions: ContributionGrid,
  options: GridOptions = {}
): TraversalGrid {
  const rows = 7;
  const cols = contributions.weeks.length;

  // A short week starts on its first day's weekday: GitHub's first week, a calendar of one week (this week, from
  // Sunday on), and the weeks round each new year in a calendar stitched from yearly answers. A short first week
  // without dates holds the last days of its week: they are the bottom rows.
  const shifts = Array.from({ length: cols }, (_, col) => {
    const days = contributions.weeks[col]?.contributionDays ?? [];
    const weekday = new Date(`${String(days[0]?.date).slice(0, 10)}T00:00:00Z`).getUTCDay();
    const undated = col === 0 && cols > 1 ? rows - days.length : 0;
    return Math.min(Number.isNaN(weekday) ? undated : weekday, rows - days.length);
  });
  const cells: Cell[][] = Array.from({ length: cols }, (_, col) =>
    Array.from({ length: rows }, (_, row) => {
      const days = contributions.weeks[col]?.contributionDays ?? [];
      const count = days[row - shifts[col]]?.contributionCount ?? 0;
      return {
        col, row, contributionCount: count,
        cellType: (count > 0 ? "pellet" : "floor") as CellType,
      };
    })
  );

  // A fraction of the active cells become the bonus collectible, evenly spaced across the grid in scan order.
  // Themes without a bonus item pass no rate and this does nothing.
  sprinkleBonus(cells, cols, rows, options.bonusRate ?? 0);

  // The route first, on open ground, from the contribution nearest the middle. Walls come later, where no figure walks.
  if (!cells.flat().some(isFood)) return { cells, cols, rows, path: [] };
  const center = findCenter(cells, cols, rows);
  const offsets = options.followers ?? [];
  if (offsets.length === 0) return { cells, cols, rows, path: walk(cells, cols, rows, center[0], center[1], () => true) };

  // A train: from the middle first, then from every other contribution (spread through them on a calendar of
  // several years), until the figures never meet; or else the route on which they meet least.
  const trail = Math.min(Math.max(...offsets), LONGEST_TRAIL);
  const starts = [center];
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++)
      if (isFood(cells[c][r]) && (c !== center[0] || r !== center[1])) starts.push([c, r]);
  const every = Math.ceil(starts.length / MOST_STARTS);
  let best: PathStep[] = [];
  let fewest = Infinity;
  for (const [c, r] of starts.filter((_, i) => i % every === 0)) {
    let path = walk(cells, cols, rows, c, r, () => true, trail, offsets);
    // On a route too short for the train, its followers are spread round it: walked again, keeping clear of them there.
    const spread = placed(path, offsets);
    if (spread !== offsets) {
      const again = walk(cells, cols, rows, c, r, () => true, Math.min(Math.max(...spread), LONGEST_TRAIL), spread);
      if (meetings(again, placed(again, offsets), Infinity) < meetings(path, spread, Infinity)) path = again;
    }
    const met = meetings(path, placed(path, offsets), fewest);
    if (met < fewest) [best, fewest] = [path, met];
    if (met === 0) break;
  }
  return { cells, cols, rows, path: best };
}

/**
 * How many steps each follower in a train trails the leader round its route, or undefined for one left out.
 * A follower trails by its own offset. On a route too short for that, the followers are spread evenly round
 * it instead. One that would stand on another figure, or pass one head-on, is left out: in a train no two
 * figures ever meet.
 */
export function trainOffsets(path: PathStep[], offsets: number[]): (number | undefined)[] {
  if (path.length === 0) return offsets.map(() => undefined);
  const spread = placed(path, offsets);
  if (meetings(path, spread, 1) === 0) return spread;
  const kept: number[] = [];
  return spread.map((offset) => {
    if (meetings(path, [...kept, offset], 1) > 0) return undefined;
    kept.push(offset);
    return offset;
  });
}

/** The followers' own offsets, or, on a route too short for them, offsets spread evenly round it. */
function placed(path: PathStep[], offsets: number[]): number[] {
  const steps = Math.max(1, path.length - 1);
  if (offsets.every((offset) => offset < steps)) return offsets;
  return offsets.map((_, j) => Math.floor(((j + 1) * steps) / (offsets.length + 1)));
}

/**
 * How often figures meet on a route that goes round, the leader on it and followers at these offsets behind:
 * on each step, each figure standing on another's cell, and each two passing each other. Counting stops at
 * `enough`, when a route already met that often.
 */
function meetings(path: PathStep[], offsets: number[], enough: number): number {
  const steps = Math.max(1, path.length - 1); // the last step is the start again
  const at = (i: number, offset: number): string => {
    const step = path[(((i - offset) % steps) + steps) % steps];
    return `${step.col},${step.row}`;
  };
  const figures = [0, ...offsets];
  let count = 0;
  for (let i = 0; i < steps && count < enough; i++) {
    const here = new Map<string, number>();
    figures.forEach((offset, j) => here.set(at(i, offset), j));
    count += figures.length - here.size;
    figures.forEach((offset, j) => {
      const k = here.get(at(i + 1, offset)); // who stands where this one goes next
      if (k !== undefined && k > j && at(i + 1, figures[k]) === at(i, offset)) count++;
    });
  }
  return count;
}

/**
 * The grid with its walls: every inactive day that no route walks becomes a wall, so no figure ever
 * meets one. Large blocks of wall are broken up with a little floor, as a maze has, for looks: no
 * figure needs to go there.
 */
export function placeWalls(grid: TraversalGrid, routes: PathStep[][]): TraversalGrid {
  const walked = new Set(routes.flat().map((step) => `${step.col},${step.row}`));
  const cells = grid.cells.map((column) =>
    column.map((cell) => ({
      ...cell,
      cellType: cell.cellType === "floor" && !walked.has(`${cell.col},${cell.row}`) ? ("wall" as CellType) : cell.cellType,
    }))
  );
  breakLargeWallBlobs(cells, grid.cols, grid.rows);
  return { ...grid, cells };
}

/** How many ways of dropping the figures are tried. The best is kept. */
const SPLIT_TRIES = 20;
/** The fewest steps a loop that moves has, two seconds at the usual 0.08 s a step, so that a quiet year does not flicker. */
export const SHORTEST_LOOP = 25;

/**
 * The routes slowed down to at least SHORTEST_LOOP steps, when they are shorter: each step is held for as many steps
 * as it takes, the same for every route, so the figures go the same way as before, only slower, and never meet. A
 * held step eats only when it is first shown. The last step, where the loop starts again, is not held.
 */
export function slowDown(routes: PathStep[][]): PathStep[][] {
  const n = routes[0]?.length ?? 0;
  const hold = n > 1 ? Math.ceil((SHORTEST_LOOP - 1) / (n - 1)) : 1;
  if (hold === 1) return routes;
  return routes.map((route) =>
    route.flatMap((at, i) => (i === n - 1 ? [at] : Array.from({ length: hold }, (_, k) => (k === 0 ? at : { ...at, eating: false })))),
  );
}

/**
 * Routes for `count` figures that share the grid out instead of following each other.
 *
 * Each figure starts on a contribution picked at random (the same ones for the same
 * calendar; beside one, or on any open cell, when that leaves a figure that never moves), and
 * gets the cells nearer to its start than to any other figure's. It
 * eats only there, so no two figures are ever on the same cell. A figure that starts
 * in a corner can be shut in with little to eat, so several ways of dropping them are tried.
 * The one kept has the fewest figures that never move, and then the shortest longest route:
 * that is the one where the work is shared out best. Every route has the same number of steps: a figure that is done
 * stands still. A grid with fewer open cells than figures gets fewer routes.
 */
export function splitRoutes(grid: TraversalGrid, count: number): PathStep[][] {
  const { cells, cols, rows } = grid;
  const open: [number, number][] = [];
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++)
      if (cells[c][r].cellType !== "wall") open.push([c, r]);
  const food = open.filter(([c, r]) => isFood(cells[c][r]));
  if (food.length === 0) return []; // nothing to eat: no figure is drawn, as when one walks alone

  // The starts are spread out: one in each run of the cells, taken left to right. From the contributions first. When
  // that leaves a figure standing on the only one it has, never moving, from beside them too, then from any open cell,
  // then from the open cells with no contribution on them. The contributions are passed over when there are fewer of
  // them than figures: a figure on each would never move. When a later pass has fewer cells than there are figures,
  // a figure starts on each, and the others anywhere else.
  const spread = (from: [number, number][], m: number, random: () => number): [number, number][] =>
    Array.from({ length: m }, (_, j) => {
      const first = Math.floor((j * from.length) / m);
      const last = Math.floor(((j + 1) * from.length) / m);
      return from[first + Math.floor(random() * (last - first))];
    });
  const beside = open.filter(([c, r]) => !isFood(cells[c][r]) && CARDINAL.some(({ dc, dr }) => {
    const next = cells[c + dc]?.[r + dr];
    return next !== undefined && isFood(next);
  }));
  const empty = open.filter(([c, r]) => !isFood(cells[c][r]));
  const k = Math.min(count, open.length);
  let best: PathStep[][] = [];
  const longest = (routes: PathStep[][]): number => Math.max(...routes.map((route) => route.length));
  const still = (routes: PathStep[][]): number => routes.filter((route) => route.length === 1).length;
  for (const pool of [food.length < k ? [] : food, beside, open, empty]) {
    if (pool.length === 0 || (best.length > 0 && still(best) === 0)) continue;
    const rest = open.filter((cell) => !pool.includes(cell));
    const random = seededRandom(pool.length);
    for (let attempt = 0; attempt < SPLIT_TRIES; attempt++) {
      const starts = pool.length >= k ? spread(pool, k, random) : [...pool, ...spread(rest, k - pool.length, random)];
      const owner = shareOut(cells, cols, rows, starts);
      const routes = starts.map(([c, r], j) => walk(cells, cols, rows, c, r, (cc, rr) => owner[cc][rr] === j));
      const better = still(routes) < still(best) || (still(routes) === still(best) && longest(routes) < longest(best));
      if (best.length === 0 || better) best = routes;
    }
  }

  const steps = longest(best);
  for (const route of best) while (route.length < steps) route.push({ ...route[route.length - 1], eating: false });
  return best;
}

/**
 * Which figure owns each open cell, for figures that start at `starts`: grown from
 * all the starts at once, a cell goes to the start that reaches it first. Its
 * neighbour on the way there has the same owner, so every share is in one piece.
 */
function shareOut(cells: Cell[][], cols: number, rows: number, starts: [number, number][]): number[][] {
  const owner = Array.from({ length: cols }, () => new Array<number>(rows).fill(-1));
  const queue: [number, number][] = [];
  starts.forEach(([c, r], j) => {
    owner[c][r] = j;
    queue.push([c, r]);
  });
  for (let qi = 0; qi < queue.length; qi++) {
    const [cc, rr] = queue[qi];
    for (const { dc, dr } of CARDINAL) {
      const nc = cc + dc, nr = rr + dr;
      if (nc >= 0 && nc < cols && nr >= 0 && nr < rows &&
          owner[nc][nr] === -1 && cells[nc][nr].cellType !== "wall") {
        owner[nc][nr] = owner[cc][rr];
        queue.push([nc, nr]);
      }
    }
  }
  return owner;
}

/** A tiny repeatable random number generator (mulberry32), returning 0 ≤ n < 1. */
export function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────────────────────────────────────────────────────────

/** Iteratively finds wall blobs larger than MAX_WALL_CLUSTER and promotes one
 *  cell to floor, preferring cells already next to floor, so that the new floor
 *  joins open ground. Repeats until all blobs fit. */
function breakLargeWallBlobs(cells: Cell[][], cols: number, rows: number): void {
  let changed = true;
  while (changed) {
    changed = false;
    const wallVis = Array.from({ length: cols }, () => new Array<boolean>(rows).fill(false));

    for (let c0 = 0; c0 < cols; c0++) {
      for (let r0 = 0; r0 < rows; r0++) {
        if (cells[c0][r0].cellType !== "wall" || wallVis[c0][r0]) continue;

        const blob: [number, number][] = [];
        const q: [number, number][] = [[c0, r0]];
        wallVis[c0][r0] = true;
        let qi = 0;
        while (qi < q.length) {
          const [cc, rr] = q[qi++];
          blob.push([cc, rr]);
          for (const { dc, dr } of CARDINAL) {
            const nc = cc + dc, nr = rr + dr;
            if (nc >= 0 && nc < cols && nr >= 0 && nr < rows &&
                !wallVis[nc][nr] && cells[nc][nr].cellType === "wall") {
              wallVis[nc][nr] = true;
              q.push([nc, nr]);
            }
          }
        }

        if (blob.length <= MAX_WALL_CLUSTER) continue;

        const avgC = blob.reduce((s, [c]) => s + c, 0) / blob.length;
        const avgR = blob.reduce((s, [, r]) => s + r, 0) / blob.length;

        // Prefer a wall cell adjacent to an existing floor cell (already connected)
        const boundary = blob.filter(([cc, rr]) =>
          CARDINAL.some(({ dc, dr }) => {
            const nc = cc + dc, nr = rr + dr;
            return nc >= 0 && nc < cols && nr >= 0 && nr < rows &&
                   cells[nc][nr].cellType === "floor";
          })
        );

        const pool = boundary.length > 0 ? boundary : blob;
        let best = pool[0], bestDist = Infinity;
        for (const cell of pool) {
          const d = (cell[0] - avgC) ** 2 + (cell[1] - avgR) ** 2;
          if (d < bestDist) { bestDist = d; best = cell; }
        }

        cells[best[0]][best[1]].cellType = "floor";
        changed = true;
      }
    }
  }
}

/** The contribution closest to the grid's center — where the leader starts. */
function findCenter(cells: Cell[][], cols: number, rows: number): [number, number] {
  const cc = cols / 2, cr = rows / 2;
  let bestC = 0, bestR = 0, bestDist = Infinity;
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      if (!isFood(cells[c][r])) continue;
      const d = Math.abs(c - cc) + Math.abs(r - cr);
      if (d < bestDist) { bestDist = d; bestC = c; bestR = r; }
    }
  return [bestC, bestR];
}

/**
 * Promotes floor(rate × active cells) pellets to the bonus collectible, spaced
 * uniformly through the left-to-right scan order so they appear distributed
 * across the whole chart rather than clustered.
 */
function sprinkleBonus(cells: Cell[][], cols: number, rows: number, rate: number): void {
  if (!(rate > 0)) return;

  const active: [number, number][] = [];
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++)
      if (cells[c][r].cellType === "pellet") active.push([c, r]);

  const count = Math.floor(active.length * rate);
  if (count === 0) return;

  // Pick `count` evenly-spaced indices through the active list. All of them at rate 1, where rounding would pick
  // the last one twice.
  for (let i = 0; i < count; i++) {
    const idx = count === active.length ? i : Math.round(((i + 0.5) / count) * active.length);
    const [c, r] = active[Math.min(idx, active.length - 1)];
    cells[c][r].cellType = "bonus";
  }
}

function isFood(cell: Cell): boolean {
  return cell.cellType === "pellet" || cell.cellType === "bonus";
}

/**
 * The route of a figure that starts at (startC, startR) and walks to the nearest
 * contribution it has not eaten, again and again, one cell per step, until none is
 * left that it can reach without leaving the cells `mine` allows. Then it walks back
 * to where it started, so that when the animation starts again it does not jump.
 *
 * Where it has another way, it steps onto no cell where a follower `offsets` steps behind
 * it will stand, passes none head-on, and leaves no two followers to meet. It also keeps
 * off the cells it walked in its last `trail` steps, and on its way home off the cells it
 * set out by, so that it seldom turns back into its own train, even when the animation
 * starts again. Followers that still meet are left out when the train is drawn
 * (trainOffsets).
 */
function walk(
  cells: Cell[][], cols: number, rows: number,
  startC: number, startR: number,
  mine: (col: number, row: number) => boolean,
  trail = 0,
  offsets: number[] = []
): PathStep[] {
  const eaten = Array.from({ length: cols }, () => new Array<boolean>(rows).fill(false));
  const path: PathStep[] = [];
  const visits = new Map<string, number[]>(); // the steps on which the figure stood on each cell
  const arrive = (col: number, row: number, direction: Direction): void => {
    path.push({ col, row, direction, eating: isFood(cells[col][row]) && !eaten[col][row] });
    eaten[col][row] = true;
    if (!visits.has(`${col},${row}`)) visits.set(`${col},${row}`, []);
    visits.get(`${col},${row}`)!.push(path.length - 1);
  };

  // Whether the figure, stepping from (c, r) onto (nc, nr) `ahead` steps from now, would land where a follower
  // stands then, or pass one head-on. A follower `k` steps behind stands where the figure stood `k` steps before,
  // and two followers `k` steps apart meet where the route comes back to a cell `k` steps later: every gap counts.
  const behind = new Set([0, ...offsets].flatMap((a) => offsets.map((b) => b - a)).filter((gap) => gap > 0));
  const meets = (c: number, r: number, nc: number, nr: number, ahead: number): boolean => {
    const now = path.length - 1 + ahead;
    return (visits.get(`${nc},${nr}`) ?? []).some((was) =>
      behind.has(now - was) || (behind.has(now - 1 - was) && path[was + 1]?.col === c && path[was + 1]?.row === r));
  };

  // The way, step by step, from where the figure stands to the nearest cell that is a target, through the
  // cells it may walk and not through the cells kept off, nor, when it dodges, onto a follower; or null when
  // there is none.
  type Move = { c: number; r: number; dir: Direction };
  const search = (isTarget: (c: number, r: number) => boolean, kept: Set<string>, dodge = false): Move[] | null => {
    const { col: fromC, row: fromR } = path[path.length - 1];
    const cameFrom = Array.from({ length: cols }, () => new Array<Move | null>(rows).fill(null));
    const seen = Array.from({ length: cols }, () => new Array<boolean>(rows).fill(false));
    const depth = Array.from({ length: cols }, () => new Array<number>(rows).fill(0));
    seen[fromC][fromR] = true;
    const queue: [number, number][] = [[fromC, fromR]];
    for (let qi = 0; qi < queue.length; qi++) {
      const [cc, rr] = queue[qi];
      for (const { dc, dr, dir } of CARDINAL) {
        const nc = cc + dc, nr = rr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows || seen[nc][nr]) continue;
        if (cells[nc][nr].cellType === "wall" || !mine(nc, nr)) continue;
        if (dodge && meets(cc, rr, nc, nr, depth[cc][rr] + 1)) continue; // another way may reach it later
        depth[nc][nr] = depth[cc][rr] + 1;
        seen[nc][nr] = true;
        cameFrom[nc][nr] = { c: cc, r: rr, dir };
        if (isTarget(nc, nr)) {
          // Back from the target to where the figure stands, then turned round.
          const way: Move[] = [];
          for (let [c, r] = [nc, nr]; c !== fromC || r !== fromR; ) {
            const back = cameFrom[c][r]!;
            way.push({ c, r, dir: back.dir });
            [c, r] = [back.c, back.r];
          }
          return way.reverse();
        }
        if (!kept.has(`${nc},${nr}`)) queue.push([nc, nr]);
      }
    }
    return null;
  };

  arrive(startC, startR, "right");
  let home = false; // everything is eaten, and the figure is on its way back to the start
  for (;;) {
    const isTarget = (c: number, r: number): boolean => (home ? c === startC && r === startR : isFood(cells[c][r]) && !eaten[c][r]);
    // One step more than the trail, so the last follower is not passed head-on either.
    const lately = trail > 0 ? path.slice(-(trail + 1)) : [];
    const setOut = home && trail > 0 ? path.slice(1, trail + 2) : [];
    const kept = new Set([...lately, ...setOut].map((at) => `${at.col},${at.row}`));
    // Keeping off both if it can, then dodging the followers alone, then any way at all.
    const way = search(isTarget, kept, true) ?? search(isTarget, new Set(), true) ?? search(isTarget, new Set());
    if (way) {
      for (const { c, r, dir } of way) arrive(c, r, dir);
    } else if (!home) {
      home = true;
    } else {
      // Back at the start, or it never left. The route goes round, so its first step faces the way its last went.
      if (path.length > 1) path[0] = { ...path[0], direction: path[path.length - 1].direction };
      return path;
    }
  }
}
