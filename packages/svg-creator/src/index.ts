/**
 * Turns a traversal grid plus a theme into one animated SVG.
 *
 * This module owns the timing and the geometry; the theme owns every mark on the
 * page. Nothing here knows what a ghost or a biscuit is — it asks the theme for a
 * sprite, positions it, and animates it along the path. That split is what lets a
 * new skin be a manifest rather than a code change.
 *
 * Animation is SMIL with `calcMode="discrete"`, one keyframe per path step, so a
 * figure snaps cell to cell the way an arcade sprite does. Every figure shares one
 * `keyTimes` list and one duration, which is what keeps a train in lockstep.
 */

import { placeWalls, seededRandom, slowDown, splitRoutes, trainOffsets, type CellType, type PathStep, type TraversalGrid } from "@git-contrib-viz/grid";
import {
  chooseFormation,
  placeSprite,
  renderSprite,
  type ColorScheme,
  type Direction,
  type DirectionSeries,
  type Formation,
  type ResolvedFigure,
  type ResolvedSprite,
  type SpriteVariant,
  type Theme,
} from "@git-contrib-viz/theme";

/** Rotation applied to a figure that faces its heading. Sprites face right at 0°. */
const DIR_ANGLE: Record<Direction, number> = {
  right: 0,
  down: 90,
  left: 180,
  up: 270,
};

/** No drawing is longer than this. A small theme can ask for a very large one: big typed-in sprites in every cell, long lists filled into each. */
const MAX_SVG_LENGTH = 32 * 1024 * 1024;

export interface SvgOptions {
  /**
   * `single` draws the leader alone; `train` adds the theme's followers trailing
   * behind it; `split` drops them all on the grid, each eating its own share.
   * Defaults to the theme's own preference.
   */
  formation?: Formation | null;
  colorScheme?: ColorScheme;
  /** Overrides the `<title>`, which screen readers announce. */
  title?: string;
  /** In `split`, the routes `splitRoutes` planned for this grid and theme, when they are planned already. */
  splitRoutes?: PathStep[][];
}

export function createSvg(grid: TraversalGrid, theme: Theme, options: SvgOptions = {}): string {
  const { colorScheme = "dark" } = options;
  const formation = chooseFormation(theme, options.formation ?? undefined);
  const { cellSize, cellGap, padding, stepDuration } = theme.layout;

  const step = cellSize + cellGap;
  const width = grid.cols * step + padding * 2;
  const height = grid.rows * step + padding * 2;
  const bg = theme.background[colorScheme] ?? theme.background.dark;
  const title = options.title ?? `GitHub Contributions — ${theme.name}`;

  // Where each figure is on each step. Every route has the same number of steps.
  let figures = formation === "single" ? [theme.leader] : [theme.leader, ...theme.followers];
  let routes: PathStep[][];
  if (formation === "split") {
    routes = options.splitRoutes ?? splitRoutes(grid, figures.length);
    figures = figures.slice(0, routes.length);
  } else {
    // A follower `k` steps behind is where the leader was `k` steps ago, round the route: the route ends where it
    // starts, so its last step and its first are one place, counted once. When the animation starts again the
    // followers are still behind the leader, on its way back home. On a route too short for the train they are
    // spread round it instead, and one that would meet another figure is left out.
    const steps = Math.max(1, grid.path.length - 1);
    const offsets = formation === "single" ? [] : trainOffsets(grid.path, theme.followers.map((follower) => follower.offset));
    const kept = theme.followers.flatMap((figure, j) => (offsets[j] === undefined ? [] : [{ figure, offset: offsets[j]! }]));
    figures = [theme.leader, ...kept.map(({ figure }) => figure)];
    routes = [grid.path, ...kept.map(({ offset }) => grid.path.map((_, i) => grid.path[(((i - offset) % steps) + steps) % steps]))];
  }
  // A short loop is slowed down, so that a quiet year does not flicker.
  routes = slowDown(routes);
  // The walls go where no figure walks.
  const map = placeWalls(grid, routes);
  // Following, only the leader eats. Split, everyone does.
  const eaters = formation === "split" ? routes : routes.slice(0, 1);

  const n = routes[0]?.length ?? 0;
  if (n === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${bg}"/></svg>`;
  }

  const totalDuration = n * stepDuration;

  // Shared keyTimes string — same for the leader AND every follower. One decimal more than it takes to tell the steps
  // apart, and at least four: a route over 1,000 steps, from a calendar of several years, gets more.
  const digits = Math.max(4, Math.ceil(Math.log10(Math.max(1, n - 1))) + 1);
  const tiny = 10 ** -digits;
  const keyTimes = routes[0]
    .map((_, i) => (n === 1 ? "0" : (i / (n - 1)).toFixed(digits)))
    .join(";");

  // Sprites go into <defs> when a figure or a cell uses them, and so does every sprite a mix can deal (below):
  // a `single` run never carries the followers' artwork.
  const used = new Set<string>();
  const sprite = (name: string): ResolvedSprite => {
    const found = theme.sprites[name];
    if (!found) throw new Error(`theme "${theme.id}" has no sprite named "${name}"`);
    used.add(name);
    return found;
  };

  // Every piece of the drawing is counted as it is made, so one that is too large stops early.
  let length = 0;
  const counted = (piece: string): string => {
    length += Buffer.byteLength(piece); // as the file will hold it: a letter outside Latin takes two or three bytes
    if (length > MAX_SVG_LENGTH) throw tooLarge(theme);
    return piece;
  };

  // ── Eat-time lookup: "col,row" → step index ──
  const eatTime = new Map<string, number>();
  for (const route of eaters)
    route.forEach((s, i) => {
      if (s.eating) eatTime.set(`${s.col},${s.row}`, i);
    });

  // ── Grid cells ──
  // What each kind of cell is drawn with. A bonus falls back to the pellet when
  // the grid holds one the theme does not define, so a grid and a theme can
  // always be paired.
  const mixes: Record<CellType, SpriteVariant[] | undefined> = {
    wall: theme.terrain.wall,
    floor: theme.terrain.floor,
    pellet: theme.collectibles.pellet,
    bonus: theme.collectibles.bonus?.sprite ?? theme.collectibles.pellet,
  };
  const drawn: Record<CellType, string[]> = { wall: [], floor: [], pellet: [], bonus: [] };

  for (const type of ["wall", "floor", "pellet", "bonus"] as const) {
    const mix = mixes[type];
    if (!mix) continue;

    const cells = map.cells.flat().filter((cell) => cell.cellType === type);
    const names = dealSprites(mix, cells.length);

    cells.forEach((cell, i) => {
      // A collectible disappears the moment the figure that eats it arrives.
      const arrival = eatTime.get(`${cell.col},${cell.row}`);
      let eatAnim = "";
      if (arrival !== undefined) {
        const t0 = Math.min(Math.max(tiny, arrival / Math.max(1, n - 1)), 1 - 2 * tiny); // below t1, or a browser drops the fade
        const t1 = Math.min(t0 + Math.min(0.005, 2 / Math.max(1, n - 1)), 1 - tiny); // gone within two steps
        eatAnim = `<animate attributeName="opacity" values="1;1;0;0"
            keyTimes="0;${t0.toFixed(digits)};${t1.toFixed(digits)};1"
            dur="${totalDuration}s" repeatCount="indefinite"/>`;
      }

      const x = padding + cell.col * step;
      const y = padding + cell.row * step;
      drawn[type].push(counted(placeSprite(sprite(names[i]), x, y, { children: eatAnim })));
    });
  }

  // ── Bonus effect: the steps that fall inside the window after a bonus is eaten ──
  const effect = theme.collectibles.bonus?.effect;
  const boosted = routes[0].map(() => false);
  if (effect) {
    for (const route of eaters)
      route.forEach((s, i) => {
        if (!s.eating || grid.cells[s.col][s.row].cellType !== "bonus") return;
        for (let k = i; k < i + effect.duration && k < n; k++) boosted[k] = true;
      });
  }

  // ── Figures ──
  const context = {
    theme, sprite, keyTimes, totalDuration, step, padding, cellSize,
    boosted, swap: effect?.swap ?? {},
  };
  const leader = counted(renderFigure(figures[0], routes[0], context));
  const followers = figures.slice(1).map((figure, i) => counted(renderFigure(figure, routes[i + 1], context)));
  // Every drawing a mix can deal is carried, whichever this calendar dealt: which drawings a chart carries does not
  // depend on the calendar.
  for (const mix of Object.values(mixes)) for (const variant of mix ?? []) sprite(variant.sprite);

  const defs = counted(collectDefs(theme, used));

  const content = `  <title>${escapeText(title)}</title>
  <rect width="${width}" height="${height}" fill="${bg}" rx="6"/>
${defs}
  <!-- Walls (empty days no figure walks) -->
  ${drawn.wall.join("\n  ")}

  <!-- Floor (the other empty days) -->
  ${drawn.floor.join("\n  ")}

  <!-- Collectibles (disappear when eaten) -->
  ${[...drawn.pellet, ...drawn.bonus].join("\n  ")}

  <!-- Followers -->
  ${followers.join("\n")}

  <!-- Leader -->
  ${leader}
</svg>`;

  // Artwork may write its references as xlink:href, which only reads as XML when the prefix is declared.
  const xlink = content.includes("xlink:href") ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"${xlink}
     viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="contain: style">
${content}`;
}

/**
 * Picks a sprite for each of `total` cells of one kind. Counted sprites go in
 * first, weighted ones fill the rest, and then the lot is shuffled so the counted
 * ones land anywhere. Seeded, so the same calendar always draws the same picture.
 */
function dealSprites(mix: SpriteVariant[], total: number): string[] {
  const random = seededRandom(1);
  const names: string[] = [];

  for (const variant of mix) {
    const count = Math.min(variant.count ?? 0, total);
    for (let i = 0; i < count; i++) names.push(variant.sprite);
  }

  const weighted = mix.filter((variant) => variant.count === undefined);
  const totalWeight = weighted.reduce((sum, variant) => sum + (variant.weight ?? 1), 0);
  while (names.length < total) {
    let roll = random() * totalWeight;
    let pick = weighted[0];
    for (const variant of weighted) {
      pick = variant;
      roll -= variant.weight ?? 1;
      if (roll < 0) break;
    }
    names.push(pick.sprite);
  }

  // Fisher–Yates shuffle.
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }

  // More counted sprites than cells: the ones that do not fit are left out.
  return names.slice(0, total);
}

interface FigureContext {
  theme: Theme;
  sprite: (name: string) => ResolvedSprite;
  keyTimes: string;
  totalDuration: number;
  step: number;
  padding: number;
  cellSize: number;
  /** Per path step: is a bonus effect active? */
  boosted: boolean[];
  /** While boosted, a figure drawn with a key here is drawn with its value instead. */
  swap: Record<string, string>;
}

/** Draws one figure and animates it along its route, one step per keyframe. */
function renderFigure(figure: ResolvedFigure, route: PathStep[], context: FigureContext): string {
  const { keyTimes, totalDuration, step, padding, cellSize } = context;

  // Which way the figure faces on each step. Going a way it keeps, it faces the way it faced before: at first, the
  // way it faced at the end, since the animation goes round.
  const headings: Direction[] = [];
  let facing: Direction = "right";
  for (const at of route) if (!figure.keep.includes(at.direction)) facing = at.direction;
  for (const at of route) {
    if (!figure.keep.includes(at.direction)) facing = at.direction;
    headings.push(facing);
  }

  const translate = route.map((at) => `${padding + at.col * step},${padding + at.row * step}`).join(";");

  // Sprite-declared direction series become per-step animation values.
  const series = (table: DirectionSeries): string => headings.map((d) => table[d]).join(";");
  const vars = { ...figure.vars, keyTimes, dur: String(totalDuration) };

  const body = renderPoses(figure, headings, context, { vars, series });

  const inner = figure.rotate
    ? `<g>
      <animateTransform attributeName="transform" type="rotate"
        values="${headings.map((heading) => `${DIR_ANGLE[heading]},${cellSize / 2},${cellSize / 2}`).join(";")}"
        keyTimes="${keyTimes}"
        dur="${totalDuration}s" repeatCount="indefinite" calcMode="discrete"/>
      ${body}
    </g>`
    : body;

  return `
  <g>
    <animateTransform attributeName="transform" type="translate"
      values="${translate}" keyTimes="${keyTimes}"
      dur="${totalDuration}s" repeatCount="indefinite" calcMode="discrete"/>
    ${inner}
  </g>`;
}

/**
 * Renders the figure's artwork in every pose it has.
 *
 * A figure whose four directions resolve to one sprite — anything that rotates, or
 * ignores its heading — is drawn once. A figure with distinct poses draws each one
 * and cross-fades between them on the step clock, since swapping artwork is not
 * something a transform can express. A bonus effect is just more poses: while it
 * is active the figure shows its swapped sprite instead.
 */
function renderPoses(
  figure: ResolvedFigure,
  headings: Direction[],
  context: FigureContext,
  spriteContext: { vars: Record<string, string>; series: (table: DirectionSeries) => string }
): string {
  const { keyTimes, totalDuration, boosted, swap } = context;
  // Every figure changes on the same step — the one a bonus is eaten on.
  const perStep = headings.map((d, i) => {
    const name = figure.sprites[d];
    return boosted[i] ? swap[name] ?? name : name;
  });
  // Every pose the figure has, whether this route shows it or not, so that how large the drawing is depends on the
  // route's length and not on which ways it happens to go. The swapped poses only when a bonus is eaten at all.
  const own = Object.values(figure.sprites);
  const swapped = boosted.some(Boolean) ? own.map((name) => swap[name]).filter((name) => name !== undefined) : [];
  const distinct = [...new Set([...perStep, ...own, ...swapped])];

  if (distinct.length === 1) {
    return renderSprite(context.sprite(distinct[0]), spriteContext);
  }

  // Each pose is counted as it is made, so that a figure too large for any drawing stops before all of it is built.
  // A pose's length in UTF-16 units is never more than its bytes, which the drawing's own count goes by.
  let size = 0;
  return distinct
    .map((name) => {
      const pose = renderSprite(context.sprite(name), spriteContext);
      size += pose.length;
      if (size > MAX_SVG_LENGTH) throw tooLarge(context.theme);
      const values = perStep.map((p) => (p === name ? 1 : 0));
      return `<g opacity="${values[0]}">
      <animate attributeName="opacity" values="${values.join(";")}"
        keyTimes="${keyTimes}" dur="${totalDuration}s" repeatCount="indefinite" calcMode="discrete"/>
      ${pose}
    </g>`;
    })
    .join("\n      ");
}

function tooLarge(theme: Theme): Error {
  return new Error(
    `theme "${theme.id}" makes a drawing of more than ${MAX_SVG_LENGTH / (1024 * 1024)} MB: ` +
      `use smaller sprites, and put large typed-in ones in files`
  );
}

/** Emits `<defs>` for the symbol sprites in `used`: those the drawing draws, and every one a mix can deal. */
function collectDefs(theme: Theme, used: Set<string>): string {
  const symbols = new Map<string, string>();
  for (const name of used) {
    const sprite = theme.sprites[name];
    if (sprite?.kind === "symbol" && sprite.symbolId && sprite.symbolDefs) {
      symbols.set(sprite.symbolId, sprite.symbolDefs);
    }
  }
  if (symbols.size === 0) return "";
  return `\n  <defs>\n    ${[...symbols.values()].join("\n    ")}\n  </defs>\n`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
