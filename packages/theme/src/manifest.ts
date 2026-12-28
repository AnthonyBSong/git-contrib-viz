/**
 * Manifest validation and resolution.
 *
 * `resolveTheme` is the single door every theme comes through — built-in skins
 * and installed ones alike — so a third-party theme is never a second-class
 * citizen, and a broken one fails with a message naming the field at fault
 * rather than emitting a subtly wrong drawing.
 */

import { DIRECTIONS, TIMES, type TimeOfDay } from "./types";
import type {
  ColorScheme,
  Direction,
  FigureSpec,
  Formation,
  ResolvedFigure,
  ResolvedSprite,
  SpriteMix,
  SpriteVariant,
  Theme,
  ThemeManifest,
} from "./types";
import { createHash } from "crypto";
import { FILLED, RESERVED, placeholderUnderId, resolveSprites, valueProblem, type SpriteLoader } from "./sprite";
import { isXmlText, truncate, type SanitizeReport } from "./svg-asset";

export const DEFAULT_LAYOUT = {
  cellSize: 14,
  cellGap: 2,
  padding: 20,
  stepDuration: 0.08,
} as const;

export const DEFAULT_BACKGROUND: Record<ColorScheme, string> = {
  dark: "#0d1117",
  light: "#ffffff",
};

const DEFAULT_FOLLOWER_SPACING = 4;

/** A torch: a narrow warm beam, steady. */
const DEFAULT_LIGHT = { reach: 3, spread: 45, color: "#ffe9a8", flicker: 0 };
/** What each time of day lays over the chart: by day nothing, at dusk a dim purple, at night a deep blue that leaves the chart readable. */
const TIME_OF_DAY: Record<TimeOfDay, { color: string; darkness: number }> = {
  day: { color: "#000000", darkness: 0 },
  dusk: { color: "#2a1a3f", darkness: 0.35 },
  night: { color: "#0a1a55", darkness: 0.6 },
};

/** A theme's id is written into every id of its artwork, so it is kept short. */
const LONGEST_ID = 64;

/** The name is one line: a title, and what --list-themes shows. */
const LONGEST_NAME = 200;
/** What the drawings may come to, once cleaned, before the author is told that the chart will be large. */
const LARGE_DRAWINGS = 512 * 1024;

/** More figures than this is not a train any more, and each one is drawn on every step. */
const MOST_FOLLOWERS = 100;

/** No size, gap, spacing or weight is larger than this. It keeps every number that is worked out from them finite. */
const LARGEST_NUMBER = 10000;

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;

/** A colour the page background may be: `#rgb`, `#rrggbb` (with or without alpha), or a colour word. */
const COLOUR_PATTERN = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{1,30})$/i;

export interface ResolveThemeOptions {
  /** Where the manifest came from, for error messages: a directory or `built-in`. */
  source: string;
  /** Reads sprite files referenced by the manifest. Themes with none need no loader. */
  loader?: SpriteLoader;
  /** Collects non-fatal problems found while loading artwork. */
  report?: SanitizeReport;
}

/**
 * Validates a manifest and resolves every reference in it: sprite artwork is
 * read and sanitized, derived poses are built, figures get a sprite for all four
 * directions. The result is self-contained — the renderer never touches disk.
 */
export function resolveTheme(manifest: ThemeManifest, options: ResolveThemeOptions): Theme {
  const { source } = options;
  const fail = (message: string): never => {
    const id = typeof manifest?.id === "string" && manifest.id ? `"${manifest.id.slice(0, LONGEST_ID)}" ` : "";
    throw new Error(`theme ${id}(${source}): ${message}`);
  };

  if (!manifest || typeof manifest !== "object") fail("manifest is not an object");
  for (const field of ["layout", "sprites", "terrain", "collectibles", "figures"] as const) {
    const value = manifest[field];
    if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
      fail(`"${field}" must be a table, written in { }`);
    }
  }
  if (manifest.schemaVersion !== 1) {
    fail(`unsupported schemaVersion ${quote(manifest.schemaVersion)} (expected 1)`);
  }
  if (typeof manifest.id !== "string" || !ID_PATTERN.test(manifest.id) || manifest.id.length > LONGEST_ID) {
    const got = typeof manifest.id === "string" ? JSON.stringify(manifest.id.slice(0, 80)) : typeof manifest.id;
    fail(`"id" must be a name like "doggie-kit", at most ${LONGEST_ID} characters (got ${got})`);
  }
  if (typeof manifest.name !== "string" || manifest.name.trim() === "") fail(`"name" is required`);
  // The name is printed in logs and written into the SVG's title.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(manifest.name) || !isXmlText(manifest.name) || manifest.name.length > LONGEST_NAME) {
    fail(`"name" must be one line of plain text, at most ${LONGEST_NAME} characters`);
  }
  // Some web pages run what stands between {{ and }}, and the name is the chart's title.
  if (manifest.name.includes("{{")) fail(`"name" may not hold "{{": some web pages run what stands between {{ and }}`);

  const layout = {
    cellSize: positive(manifest.layout?.cellSize, DEFAULT_LAYOUT.cellSize, "layout.cellSize", fail),
    cellGap: nonNegative(manifest.layout?.cellGap, DEFAULT_LAYOUT.cellGap, "layout.cellGap", fail),
    padding: nonNegative(manifest.layout?.padding, DEFAULT_LAYOUT.padding, "layout.padding", fail),
    stepDuration: positive(
      manifest.layout?.stepDuration,
      DEFAULT_LAYOUT.stepDuration,
      "layout.stepDuration",
      fail
    ),
  };

  // The colour is written into the SVG as it is, so it has to be nothing but a colour.
  const given = manifest.background;
  if (given !== undefined && (!given || typeof given !== "object" || Array.isArray(given))) {
    fail(`"background" must be like { "dark": "#0d1117", "light": "#ffffff" }`);
  }
  const background = { ...DEFAULT_BACKGROUND, ...given };
  for (const scheme of ["dark", "light"] as const) {
    if (typeof background[scheme] !== "string" || !COLOUR_PATTERN.test(background[scheme])) {
      fail(`background.${scheme} must be a colour like "#0d1117" or "black" (got ${quote(background[scheme])})`);
    }
  }

  if (!manifest.sprites || typeof manifest.sprites !== "object" || Object.keys(manifest.sprites).length === 0) {
    fail(`"sprites" must declare at least one sprite`);
  }

  const loader: SpriteLoader =
    options.loader ??
    {
      readFile(relativePath) {
        throw new Error(
          `sprite file "${relativePath}" cannot be read: this theme was loaded without a file loader`
        );
      },
    };

  let sprites;
  try {
    sprites = ownIds(
      manifest,
      resolveSprites(manifest.sprites, { cellSize: layout.cellSize, idPrefix: idPrefix(manifest.id), loader, report: options.report })
    );
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }

  // What the chart carries, measured once the drawings are cleaned: an editor's own data in a file goes, and so does
  // whatever is not drawing. Every drawing is written once; typed-in markup once more for each cell that shows it.
  let drawn = 0;
  for (const drawing of new Set(Object.values(sprites).map((sprite) => sprite.symbolDefs ?? sprite.markup))) drawn += drawing.length;
  if (drawn > LARGE_DRAWINGS) {
    options.report?.warnings.push(
      `the drawings come to ${Math.round(drawn / 1024)} KB once cleaned, and every chart carries them: a page that shows the chart has to load all of it`
    );
  }

  const requireSprite = (name: unknown, field: string): string => {
    if (typeof name !== "string" || name === "") fail(`${field} must name a sprite`);
    if (!sprites[name as string]) {
      fail(`${field} refers to unknown sprite "${truncate(name as string)}" (declared: ${truncate(Object.keys(sprites).join(", "), 300)})`);
    }
    return name as string;
  };

  // A cell has no vars and no heading: it fills in only {{children}}. Said when the theme is read, on every calendar.
  // Each sprite is read once, however many times a list names it.
  const fitForCells = new Set<string>();
  const cellSprite = (name: unknown, field: string): string => {
    const found = requireSprite(name, field);
    if (fitForCells.has(found)) return found;
    const token = sprites[found].kind === "inline" ? sprites[found].markup.match(FILLED)?.[0] : undefined;
    if (token) fail(`${field}: sprite "${found}" holds ${truncate(token)}, which only a figure fills in; a cell fills in only {{children}}`);
    fitForCells.add(found);
    return found;
  };

  // A mix is one sprite name or a list of variants; either way it becomes a list.
  const resolveMix = (value: SpriteMix, field: string): SpriteVariant[] => {
    const isList = Array.isArray(value);
    const entries = isList ? value : [value];
    if (entries.length === 0) fail(`${field} must name at least one sprite`);

    const mix = entries.map((entry, i): SpriteVariant => {
      const at = isList ? `${field}[${i}]` : field;
      if (typeof entry === "string") return { sprite: cellSprite(entry, at), weight: 1 };
      if (!entry || typeof entry !== "object") fail(`${at} must be a sprite name or { "sprite": … }`);

      const sprite = cellSprite(entry.sprite, `${at}.sprite`);
      if (entry.count === undefined) {
        return { sprite, weight: positive(entry.weight, 1, `${at}.weight`, fail) };
      }
      if (entry.weight !== undefined) fail(`${at} sets both "weight" and "count" — pick one`);
      if (!Number.isInteger(entry.count) || entry.count < 0) {
        fail(`${at}.count must be a whole number ≥ 0 (got ${quote(entry.count)})`);
      }
      return { sprite, count: entry.count };
    });

    if (mix.every((variant) => variant.count !== undefined)) {
      fail(`${field} needs at least one sprite without a "count", to fill the remaining cells`);
    }
    return mix;
  };

  if (!manifest.collectibles || typeof manifest.collectibles !== "object") {
    fail(`"collectibles" is required (the leader has to eat something)`);
  }
  const pellet = resolveMix(manifest.collectibles.pellet, "collectibles.pellet");

  let bonus: Theme["collectibles"]["bonus"];
  if (manifest.collectibles.bonus) {
    const rate = manifest.collectibles.bonus.rate;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 1) {
      fail(`collectibles.bonus.rate must be a fraction between 0 and 1 (got ${quote(rate)})`);
    }
    bonus = { sprite: resolveMix(manifest.collectibles.bonus.sprite, "collectibles.bonus.sprite"), rate };

    const effect = manifest.collectibles.bonus.effect;
    if (effect) {
      const at = "collectibles.bonus.effect";
      if (!Number.isInteger(effect.duration) || effect.duration < 1) {
        fail(`${at}.duration must be a whole number of steps ≥ 1 (got ${quote(effect.duration)})`);
      }
      if (!effect.swap || typeof effect.swap !== "object" || Array.isArray(effect.swap) || Object.keys(effect.swap).length === 0) {
        fail(`${at}.swap must name at least one sprite to swap, like { "ghost": "ghost_scared" }`);
      }
      for (const [from, to] of Object.entries(effect.swap)) {
        requireSprite(from, `${at}.swap`);
        requireSprite(to, `${at}.swap["${from}"]`);
      }
      // No prototype, for the same reason as the sprite table: these keys are sprite names.
      bonus.effect = { duration: effect.duration, swap: Object.assign(Object.create(null), effect.swap) };
    }
  }

  const underItems = manifest.terrain?.floorUnderItems === undefined ? false : manifest.terrain.floorUnderItems;
  if (typeof underItems !== "boolean") fail(`terrain.floorUnderItems must be true or false (got ${quote(underItems)})`);
  const terrain = {
    wall: manifest.terrain?.wall === undefined ? undefined : resolveMix(manifest.terrain.wall, "terrain.wall"),
    floor: manifest.terrain?.floor === undefined ? undefined : resolveMix(manifest.terrain.floor, "terrain.floor"),
    floorUnderItems: underItems,
  };

  let darkness: Theme["darkness"];
  if (manifest.environment !== undefined) {
    const given = manifest.environment;
    if (!given || typeof given !== "object" || Array.isArray(given)) fail(`"environment" must be like { "time": "night" }`);
    const time = given.time === undefined ? "day" : given.time;
    if (!TIMES.includes(time)) fail(`environment.time must be one of ${TIMES.map((name) => `"${name}"`).join(", ")} (got ${quote(time)})`);
    const amount = share(given.darkness, TIME_OF_DAY[time].darkness, "environment.darkness", fail);
    const color = colour(given.color, TIME_OF_DAY[time].color, "environment.color", fail); // checked by day too
    if (amount > 0) darkness = { color, amount };
  }

  if (!manifest.figures?.leader) fail(`"figures.leader" is required`);
  const spacing = positive(
    manifest.figures.followerSpacing,
    DEFAULT_FOLLOWER_SPACING,
    "figures.followerSpacing",
    fail
  );
  if (!Number.isInteger(spacing)) fail(`figures.followerSpacing must be a whole number of steps (got ${spacing})`);

  // The leader must walk the path in lockstep with it: collectibles disappear on the
  // step index they are eaten at, so a leader trailing its own path would eat things
  // it had not reached yet.
  if (manifest.figures.leader.offset !== undefined && manifest.figures.leader.offset !== 0) {
    fail(`figures.leader.offset must be 0 — only followers trail the path`);
  }
  const leader = resolveFigure(manifest.figures.leader, "figures.leader", "leader", 0, requireSprite, fail);
  if (manifest.figures.followers !== undefined && !Array.isArray(manifest.figures.followers)) {
    fail(`"figures.followers" must be a list of figures`);
  }
  if ((manifest.figures.followers ?? []).length > MOST_FOLLOWERS) {
    fail(`"figures.followers" may hold at most ${MOST_FOLLOWERS} figures (this one has ${manifest.figures.followers!.length})`);
  }
  const followers = (manifest.figures.followers ?? []).map((spec, i) =>
    resolveFigure(
      spec,
      `figures.followers[${i}]`,
      `follower-${i + 1}`,
      spacing * (i + 1),
      requireSprite,
      fail
    )
  );

  // What a figure's sprites ask to have filled in is checked here as well, so that a theme does not draw in
  // one formation and fail in the other, or before a bonus is eaten and not after.
  const own = (table: object | undefined, key: string): boolean => !!table && Object.prototype.hasOwnProperty.call(table, key);
  const drawers = new Map<string, { name: string; figures: Set<number> }>(); // typed-in markup, and who draws it
  [leader, ...followers].forEach((figure, i) => {
    const field = i === 0 ? "figures.leader" : `figures.followers[${i - 1}]`;
    const names = new Set(Object.values(figure.sprites));
    for (const name of [...names]) if (bonus?.effect && own(bonus.effect.swap, name)) names.add(bonus.effect.swap[name]);
    for (const name of names) {
      const sprite = sprites[name];
      if (sprite.kind !== "inline") continue;
      if (!drawers.has(sprite.markup)) drawers.set(sprite.markup, { name, figures: new Set() });
      drawers.get(sprite.markup)!.figures.add(i);
      for (const [, key] of sprite.markup.matchAll(/\{\{\s*([a-zA-Z_]\w*)\s*\}\}/g)) {
        if (RESERVED.includes(key) || own(figure.vars, key) || own(sprite.series, key)) continue;
        fail(`${field}: sprite "${name}" references {{${truncate(key)}}}, which the theme does not define (add it to the figure's "vars" or the sprite's "series")`);
      }
    }
  });

  // Typed-in markup is pasted once for each figure that draws it, ids and all (a mirrored sprite shares its base's),
  // and a url(#id) finds the first of them.
  for (const [markup, { name, figures }] of drawers) {
    if (figures.size > 1 && placeholderUnderId(markup)) {
      options.report?.warnings.push(
        `sprite "${name}": ${figures.size} figures draw it, and they share its ids, so a gradient, clip path or filter reached by url(#…) shows the first figure's values: put the {{placeholder}} on the shape itself, or give each figure a sprite of its own`
      );
    }
  }

  const defaultFormation = manifest.defaultFormation ?? (followers.length > 0 ? "train" : "single");
  if (!FORMATIONS.includes(defaultFormation)) {
    fail(`"defaultFormation" must be "single", "train" or "split" (got ${quote(defaultFormation)})`);
  }

  return {
    id: manifest.id,
    name: manifest.name,
    description: manifest.description,
    author: manifest.author,
    homepage: manifest.homepage,
    source,
    layout,
    background: { dark: background.dark, light: background.light },
    sprites,
    terrain,
    collectibles: { pellet, bonus },
    leader,
    followers,
    defaultFormation,
    darkness,
  };
}

/** A value from theme.json as a message quotes it: written as JSON, and shortened. */
function quote(value: unknown): string {
  return truncate(String(JSON.stringify(value)));
}

/**
 * Makes every id in the artwork the theme's own. The id from theme.json alone is
 * not: another theme can give the same one, and a page that shows both charts
 * would let each reach into the other, through its style rules and its <use>.
 * A hash of what the theme holds goes into every id, after the theme's id.
 * It is put in by replacing the one prefix every generated id starts with, and
 * is letters and digits only, so it changes no meaning.
 */
function ownIds(manifest: ThemeManifest, sprites: Record<string, ResolvedSprite>): Record<string, ResolvedSprite> {
  // A sprite made "from" another shares its drawing, the same string. Each drawing is read once, and renamed once,
  // so that they share one again.
  const drawings = new Set<string>();
  for (const sprite of Object.values(sprites)) drawings.add(sprite.symbolDefs ?? sprite.markup);
  const hash = createHash("sha256").update(JSON.stringify(manifest));
  for (const drawing of drawings) hash.update(`\0${drawing}`);
  const from = `${idPrefix(manifest.id)}-sprite-`;
  const to = `${idPrefix(manifest.id)}-${hash.digest("hex").slice(0, 16)}-sprite-`;
  const renamed = new Map<string, string>();
  const swap = (text: string | undefined): string | undefined => {
    if (text === undefined) return undefined;
    if (!renamed.has(text)) renamed.set(text, text.split(from).join(to));
    return renamed.get(text);
  };

  const owned: Record<string, ResolvedSprite> = Object.create(null);
  for (const [name, sprite] of Object.entries(sprites)) {
    owned[name] = { ...sprite, markup: swap(sprite.markup)!, symbolId: swap(sprite.symbolId), symbolDefs: swap(sprite.symbolDefs) };
  }
  return owned;
}

/**
 * What a theme's id looks like in front of the ids in its artwork. It has to
 * start with a letter: "#8bit-sprite-hero" is not a selector a browser reads,
 * and every style rule of a sprite is written under one like it.
 */
function idPrefix(id: string): string {
  const plain = id.replace(/[^a-zA-Z0-9_-]+/g, "-");
  return /^[a-zA-Z]/.test(plain) ? plain : `theme-${plain}`;
}

function resolveFigure(
  spec: FigureSpec,
  field: string,
  fallbackId: string,
  defaultOffset: number,
  requireSprite: (name: unknown, field: string) => string,
  fail: (message: string) => never
): ResolvedFigure {
  if (!spec || typeof spec !== "object") fail(`${field} must be an object`);
  if (spec.sprite === undefined && (!spec.sprites || Object.keys(spec.sprites).length === 0)) {
    fail(`${field} must set "sprite" or "sprites"`);
  }

  const keep = spec.keep ?? [];
  if (!Array.isArray(keep) || keep.some((way) => way !== "up" && way !== "down") || new Set(keep).size !== keep.length) {
    fail(`${field}.keep must list "up", "down" or both: the directions in which the figure keeps the drawing it shows (got ${quote(spec.keep)})`);
  }
  for (const way of keep) {
    if (spec.sprites?.[way] !== undefined) {
      fail(`${field}.sprites.${way} is never drawn, because "keep" lists "${way}": remove one of the two`);
    }
  }

  const sprites = {} as Record<Direction, string>;
  for (const direction of DIRECTIONS) {
    const name = spec.sprites?.[direction] ?? spec.sprite;
    if (name === undefined && keep.includes(direction)) continue; // never drawn
    if (name === undefined) {
      fail(`${field} has no sprite for direction "${direction}" (add it to "sprites", or set "sprite")`);
    }
    sprites[direction] = requireSprite(name, spec.sprites?.[direction] === undefined ? `${field}.sprite` : `${field}.sprites.${direction}`);
  }
  for (const direction of keep) sprites[direction] = sprites.right;

  const offset = spec.offset ?? defaultOffset;
  if (!Number.isInteger(offset) || offset < 0) {
    fail(`${field}.offset must be a whole number of steps ≥ 0 (got ${quote(spec.offset)})`);
  }

  if (spec.vars !== undefined && (!spec.vars || typeof spec.vars !== "object" || Array.isArray(spec.vars))) {
    fail(`${field}.vars must be a table like { "color": "#ff0000" }`);
  }
  for (const [key, value] of Object.entries(spec.vars ?? {})) {
    if (RESERVED.includes(key)) fail(`${field}.vars.${key}: the renderer fills in {{${key}}} itself, so a var cannot be called that`); // a short name
    const problem = valueProblem(value);
    if (problem) fail(`${field}.vars.${truncate(key)} ${problem}`);
  }

  let light: ResolvedFigure["light"];
  if (spec.light !== undefined) {
    const given = spec.light;
    if (!given || typeof given !== "object" || Array.isArray(given)) fail(`${field}.light must be like { "reach": 3, "spread": 45 }`);
    const spread = given.spread === undefined ? DEFAULT_LIGHT.spread : given.spread;
    if (typeof spread !== "number" || !(spread > 0 && spread <= 360)) fail(`${field}.light.spread is in degrees: a number above 0, 360 at most (got ${quote(spread)})`);
    light = {
      reach: positive(given.reach, DEFAULT_LIGHT.reach, `${field}.light.reach`, fail),
      spread,
      color: colour(given.color, DEFAULT_LIGHT.color, `${field}.light.color`, fail),
      flicker: share(given.flicker, DEFAULT_LIGHT.flicker, `${field}.light.flicker`, fail),
    };
  }

  return {
    id: spec.id ?? fallbackId,
    sprites,
    keep: [...keep],
    rotate: spec.rotate === true,
    offset,
    vars: { ...spec.vars },
    light,
  };
}

/** A colour that is written into the SVG as it is, so it has to be nothing but a colour. */
function colour(value: string | undefined, fallback: string, field: string, fail: (message: string) => never): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !COLOUR_PATTERN.test(value)) fail(`${field} must be a colour like "#0d1117" or "black" (got ${quote(value)})`);
  return value;
}

/** A number from 0 to 1. */
function share(value: number | undefined, fallback: number, field: string, fail: (message: string) => never): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) fail(`${field} must be a number from 0 to 1 (got ${quote(value)})`);
  return value;
}

function positive(
  value: number | undefined,
  fallback: number,
  field: string,
  fail: (message: string) => never
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !(value > 0 && value <= LARGEST_NUMBER)) {
    fail(`${field} must be a positive number, at most ${LARGEST_NUMBER} (got ${quote(value)})`);
  }
  return value;
}

function nonNegative(
  value: number | undefined,
  fallback: number,
  field: string,
  fail: (message: string) => never
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !(value >= 0 && value <= LARGEST_NUMBER)) {
    fail(`${field} must be a number from 0 to ${LARGEST_NUMBER} (got ${quote(value)})`);
  }
  return value;
}

export const FORMATIONS: Formation[] = ["single", "train", "split"];

/** The formation a caller ends up with, given the theme's default and any override. */
export function chooseFormation(theme: Theme, requested?: Formation | null): Formation {
  const formation = requested ?? theme.defaultFormation;
  if (!FORMATIONS.includes(formation)) {
    throw new Error(`unknown formation "${formation}" (expected "single", "train" or "split")`);
  }
  return formation;
}
