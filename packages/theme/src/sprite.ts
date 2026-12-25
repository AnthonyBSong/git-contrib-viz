/**
 * Sprite resolution and rendering.
 *
 * A `SpriteSpec` says where artwork comes from; a `ResolvedSprite` is that
 * artwork ready to emit. The split matters for size: artwork with its own
 * coordinate system is declared once as a `<symbol>` and drawn with `<use>`, so a
 * 60 KB dog costs 60 KB whether it appears once or three hundred times, while a
 * hand-written primitive stays inline where it is cheapest and can carry its own
 * animation.
 */

import type { Direction, DirectionSeries, ResolvedSprite, SpriteSpec } from "./types";
import { parseSvgDocument, readViewBox, refilled, sanitizeSvgMarkup, truncate, type SanitizeReport } from "./svg-asset";

/** Marks where injected markup goes inside a sprite, e.g. an eat animation. */
const CHILDREN_TOKEN = "{{children}}";

const PLACEHOLDER = /\{\{\s*([a-zA-Z_][\w]*)\s*\}\}/g;
/** A placeholder filled with a value, not with the renderer's own markup. */
export const FILLED = /\{\{\s*(?!children\s*\}\})[a-zA-Z_]\w*\s*\}\}/;
/** One filled with a value that can differ from one figure to the next. */
const PER_FIGURE = /\{\{\s*(?!(children|keyTimes|dur)\s*\}\})[a-zA-Z_]\w*\s*\}\}/;

/** The names the renderer fills in itself. A theme's vars and series cannot use them. */
export const RESERVED = ["children", "keyTimes", "dur"];

/**
 * What a value filled into a placeholder may hold. It is pasted into artwork
 * that has already been cleaned, so it gets no characters that could turn into
 * markup, an address or a CSS function there. Colours, numbers, lists of
 * numbers and words in any alphabet need none of those.
 */
const PLAIN_VALUE = /^[\p{L}\p{M}\p{N} #.,;%+_-]*$/u;
const LONGEST_VALUE = 200;
const PLAIN_VALUE_HELP = `may only hold letters, digits, spaces and # . , ; % + - _, ${LONGEST_VALUE} characters at most`;

/** How many {{placeholders}} one sprite may hold. Each can stand for a list with a value for every step of the path. */
const MOST_PLACEHOLDERS = 200;

/** All of a theme's cleaned artwork together. Each sprite's own is capped where it is cleaned. */
const MAX_ARTWORK = 16 * 1024 * 1024;

const DIRECTIONS: Direction[] = ["right", "left", "up", "down"];

/** The compiler refuses more than this many too. It keeps a chain of "from" short. */
const MOST_SPRITES = 500;

/** A sprite's name is written into every id of its drawing, so it is kept short. The compiler has the same limit. */
const LONGEST_NAME = 64;

/** Typed-in markup is pasted into every cell that shows it. A bigger drawing belongs in a file, which is written once. */
const MAX_INLINE_BYTES = 64 * 1024;

/** Room for a chain of eight "from" steps that each flip and resize, or more that do less. */
const LONGEST_TRANSFORM = 500;

/** How many of one sprite's warnings are passed on: this many of a kind, this many in all, each this long. */
const MOST_WARNINGS_OF_A_KIND = 3;
const MOST_WARNINGS = 20;
const LONGEST_WARNING = 300;

/** Why a value from theme.json may not be filled into a placeholder, or undefined when it may. */
export function valueProblem(value: unknown): string | undefined {
  const written = typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
  if (written && String(value).length <= LONGEST_VALUE && PLAIN_VALUE.test(String(value))) return undefined;
  return `${PLAIN_VALUE_HELP} (got ${truncate(JSON.stringify(value) ?? String(value))})`;
}

/** How a sprite is read from disk. Injected so resolution stays testable. */
export interface SpriteLoader {
  /** Returns the file's text, or throws if it cannot be read. */
  readFile(relativePath: string): string;
}

export interface ResolveSpriteOptions {
  /** Cell canvas size in user units — sprites are fitted into `cellSize` square. */
  cellSize: number;
  /** Prefix for generated symbol ids and id rewriting; keeps themes isolated. */
  idPrefix: string;
  loader: SpriteLoader;
  report?: SanitizeReport;
}

/**
 * Resolves the whole sprite library at once, following `from` derivations.
 *
 * Derived sprites reuse the base sprite's `<symbol>` and only add a transform, so
 * mirroring a sprite to face the other way is free.
 */
export function resolveSprites(
  specs: Record<string, SpriteSpec>,
  options: ResolveSpriteOptions
): Record<string, ResolvedSprite> {
  // No prototype, so a sprite named "constructor" or "toString" is looked up like any other.
  const resolved: Record<string, ResolvedSprite> = Object.create(null);
  const inProgress = new Set<string>();
  let artwork = 0; // how much cleaned artwork the theme holds so far

  const resolveOne = (name: string): ResolvedSprite => {
    const done = resolved[name];
    if (done) return done;
    if (inProgress.has(name)) {
      throw new Error(`sprite "${name}" derives from itself (circular "from" chain)`);
    }
    if (!Object.prototype.hasOwnProperty.call(specs, name)) throw new Error(`unknown sprite: "${truncate(name)}"`);
    const spec = specs[name];
    if (!spec || typeof spec !== "object") throw new Error(`sprite "${name}" must be a table with "file", "inline" or "from"`);
    if (spec.from !== undefined && typeof spec.from !== "string") throw new Error(`sprite "${name}": "from" must name a sprite`);
    if (spec.scale !== undefined && !(typeof spec.scale === "number" && spec.scale > 0 && spec.scale <= 100)) {
      throw new Error(`sprite "${name}": "scale" must be a number above 0, at most 100 (got ${truncate(JSON.stringify(spec.scale))})`);
    }

    inProgress.add(name);
    try {
      const sprite = spec.from
        ? derive(name, spec, resolveOne(spec.from), options)
        : fromSource(name, spec, options);
      // A derived sprite shares its base's artwork, so only artwork read from a source counts.
      if (!spec.from) artwork += (sprite.symbolDefs ?? sprite.markup).length;
      if (artwork > MAX_ARTWORK) {
        throw new Error(`the theme's artwork comes to more than ${MAX_ARTWORK / (1024 * 1024)} MB once it is cleaned`);
      }
      resolved[name] = sprite;
      return sprite;
    } finally {
      inProgress.delete(name);
    }
  };

  if (Object.keys(specs).length > MOST_SPRITES) {
    throw new Error(`a theme may declare at most ${MOST_SPRITES} sprites (this one has ${Object.keys(specs).length})`);
  }

  // Names are cut down to make ids, and two that come out the same would share one drawing.
  const named = new Map<string, string>();
  for (const name of Object.keys(specs)) {
    if (name.length > LONGEST_NAME) {
      throw new Error(`sprite name "${name.slice(0, 20)}…" is ${name.length} characters long: the most is ${LONGEST_NAME}`);
    }
    const twin = named.get(slug(name));
    if (twin !== undefined) {
      throw new Error(`sprites "${twin}" and "${name}" are too alike: both get the id "${slug(name)}". Rename one`);
    }
    named.set(slug(name), name);
  }

  for (const name of Object.keys(specs)) resolveOne(name);
  return resolved;
}

/** Reads a sprite from its own artwork — a file, or inline markup. */
function fromSource(name: string, spec: SpriteSpec, options: ResolveSpriteOptions): ResolvedSprite {
  const { cellSize, idPrefix, loader, report } = options;
  const sources = [spec.file, spec.inline].filter((s) => s !== undefined);
  if (sources.length !== 1) {
    throw new Error(`sprite "${name}" must set exactly one of "file", "inline" or "from"`);
  }

  const scale = spec.scale ?? 1;
  checkSeries(name, spec.series);

  if (spec.inline !== undefined && typeof spec.inline !== "string") {
    throw new Error(`sprite "${name}": "inline" must be SVG markup in quotes`);
  }
  if (spec.viewBox !== undefined && typeof spec.viewBox !== "string") {
    throw new Error(`sprite "${name}": "viewBox" must be four numbers in quotes, like "0 0 14 14"`);
  }

  const symbolId = `${idPrefix}-sprite-${slug(name)}`;
  const raw = spec.file !== undefined ? loader.readFile(spec.file) : spec.inline!;
  // A file that is not a drawing is not pasted in as text: it may be something private.
  if (spec.file !== undefined && !/<svg\b/i.test(raw)) {
    throw new Error(
      `sprite file "${spec.file}" is not an SVG drawing: no <svg> element was found in it (it has to be saved as UTF-8 text)`
    );
  }

  // What the cleaner reports is passed on under the sprite's name.
  const own: SanitizeReport = { warnings: [] };
  const parsed = parseSvgDocument(raw, own);
  const viewBox = spec.viewBox === undefined ? parsed.viewBox : readViewBox(spec.viewBox);
  if (spec.viewBox !== undefined && viewBox === undefined) {
    throw new Error(
      `sprite "${name}" has a viewBox that is not four numbers with a width and height above 0: ${truncate(JSON.stringify(spec.viewBox))}`
    );
  }

  // A viewBox means the artwork has its own coordinate system and must be fitted
  // into the cell. Files always take the symbol path: they are arbitrarily large
  // and typically drawn in many cells, so inlining them would blow up the output.
  const needsSymbol = spec.file !== undefined || viewBox !== undefined;
  const scope = needsSymbol ? `#${symbolId}` : undefined;
  const clean = (markup: string, report: SanitizeReport): string => {
    try {
      return sanitizeSvgMarkup(markup, symbolId, scope, report);
    } catch (error) {
      // A RangeError is the engine giving up on one enormous tag or rule.
      const why = error instanceof RangeError ? "one of its tags or style rules is too long to read" : (error as Error).message;
      throw new Error(`sprite "${name}": ${why}`);
    }
  };
  // What the file's own <svg> tag sets for the whole drawing (fill="none", a class, an id its style rules go
  // through) is kept by reading that tag as a group around the drawing. A tag that sets nothing gets no group.
  const tag = `<g${parsed.rootAttributes ?? ""}`;
  const fromTag: SanitizeReport = { warnings: [] };
  const setsNothing = /^<g[ \t\n\r]*\/>$/.test(clean(`${tag}/>`, fromTag));
  if (setsNothing) own.warnings.push(...fromTag.warnings); // what was taken off the tag is still said
  const inner = clean(setsNothing ? parsed.inner : `${tag}>${parsed.inner}</g>`, own);

  if (spec.file !== undefined && viewBox === undefined) {
    own.warnings.push(`the file has no viewBox and no width and height to go by, so it is read as ${cellSize} by ${cellSize} units: add a viewBox`);
  }
  // The DOCTYPE is cut out, so a reference to something it declared is left as text.
  if (/<!ENTITY/i.test(raw) && /&amp;[A-Za-z_][\w.-]*;/.test(inner)) {
    own.warnings.push("the drawing uses entities its DOCTYPE declares, which are not filled in: export without them");
  }
  reportWarnings(name, own.warnings, report);

  if (!needsSymbol && inner.length > MAX_INLINE_BYTES) {
    throw new Error(
      `sprite "${name}": typed-in markup is written into every cell that shows it, so the most is ${MAX_INLINE_BYTES / 1024} KB ` +
        `once its ids are renamed (this comes to ${Math.ceil(inner.length / 1024)} KB): put a bigger drawing in a file`
    );
  }

  // Some web pages run what stands between {{ and }} (AngularJS, Vue), and a chart may be pasted into one. Only a
  // placeholder may hold them, and it is filled in. A symbol is one drawing shared by every cell: nothing is filled into it.
  if ((needsSymbol ? inner : inner.replace(PLACEHOLDER, "")).includes("{{")) {
    throw new Error(
      `sprite "${name}" holds a "{{" that is never filled in, and some web pages run what stands between {{ and }}: ` +
        `{{placeholders}} are filled in only in "inline" markup that has no viewBox`
    );
  }
  // What goes in there is markup, which cannot sit inside a tag.
  if (/<[^<>]*\{\{\s*children\s*\}\}/.test(inner)) {
    throw new Error(`sprite "${name}": {{children}} has to stand between tags, not inside one`);
  }
  // Counted here, where the theme is read, so that a theme is refused on every calendar or on none.
  const placeholders = needsSymbol ? 0 : inner.match(PLACEHOLDER)?.length ?? 0;
  if (placeholders > MOST_PLACEHOLDERS) {
    throw new Error(`sprite "${name}" has ${placeholders} {{placeholders}}: the most is ${MOST_PLACEHOLDERS}`);
  }

  if (!needsSymbol) {
    return {
      name,
      kind: "inline",
      markup: inner,
      transform: scaleTransform(scale, cellSize),
      series: spec.series ?? {},
    };
  }

  const box = viewBox ?? `0 0 ${cellSize} ${cellSize}`;
  return {
    name,
    kind: "symbol",
    markup: useElement(symbolId, scale, cellSize),
    symbolId,
    symbolDefs:
      `<symbol id="${symbolId}" viewBox="${box}" preserveAspectRatio="xMidYMid meet">` +
      `${inner}</symbol>`,
    series: spec.series ?? {},
  };
}

/**
 * Builds a variant of an already-resolved sprite: mirrored, resized, or both.
 *
 * The artwork itself is shared — a derived sprite points at the same `<symbol>` or
 * carries the same inline markup, and only wraps it in a transform. Mirroring a
 * 60 KB drawing therefore costs nothing.
 *
 * Transforms compose outward-in: this sprite's mirror, then whatever the base
 * already applied, then this sprite's own scale. A `scale` on a derived sprite
 * multiplies the base's rather than replacing it.
 */
function derive(
  name: string,
  spec: SpriteSpec,
  base: ResolvedSprite,
  options: ResolveSpriteOptions
): ResolvedSprite {
  if (spec.file !== undefined || spec.inline !== undefined) {
    throw new Error(`sprite "${name}" cannot combine "from" with "file" or "inline"`);
  }
  const { cellSize } = options;
  const scale = spec.scale ?? 1;
  checkSeries(name, spec.series);

  const parts: string[] = [];

  // Mirror about the cell's centre so the artwork stays inside its cell.
  if (spec.flipX || spec.flipY) {
    const tx = spec.flipX ? cellSize : 0;
    const ty = spec.flipY ? cellSize : 0;
    parts.push(`translate(${tx},${ty})`, `scale(${spec.flipX ? -1 : 1},${spec.flipY ? -1 : 1})`);
  }
  if (base.transform) parts.push(base.transform);
  if (spec.scale !== undefined) {
    const own = scaleTransform(scale, cellSize);
    if (own) parts.push(own);
  }

  // Every step of a chain adds to the transform, which is written out with each cell the sprite is drawn in.
  const transform = parts.join(" ");
  if (transform.length > LONGEST_TRANSFORM) {
    throw new Error(`sprite "${name}" is derived through too many steps: derive it from the first sprite of the chain`);
  }

  return {
    name,
    kind: base.kind,
    markup: base.markup,
    symbolId: base.symbolId,
    symbolDefs: base.symbolDefs,
    transform: transform || undefined,
    series: spec.series ?? base.series,
  };
}

/** Passes a sprite's warnings on under its name: a few of each kind, and a count of the rest. */
function reportWarnings(name: string, warnings: string[], report?: SanitizeReport): void {
  const ofKind = new Map<string, number>();
  let shown = 0;
  for (const warning of warnings) {
    const kind = warning.split(":")[0]; // "removed a link: https://…" is one kind, whatever the address
    ofKind.set(kind, (ofKind.get(kind) ?? 0) + 1);
    if (ofKind.get(kind)! > MOST_WARNINGS_OF_A_KIND || shown === MOST_WARNINGS) continue;
    report?.warnings.push(`sprite "${name}": ${warning.length > LONGEST_WARNING ? `${warning.slice(0, LONGEST_WARNING)}…` : warning}`);
    shown++;
  }
  if (warnings.length > shown) report?.warnings.push(`sprite "${name}": and ${warnings.length - shown} more warnings`);
}

/**
 * Whether a placeholder that can differ from one figure to the next sits in an element that the markup reaches by
 * its id, or inside one: what a url(#id) or href="#id" finds shows only the first figure's values. Goes tag by tag
 * through cleaned markup, with a stack of the elements open there, each marked when it or one around it is reached.
 */
export function placeholderUnderId(markup: string): boolean {
  const reached = new Set([...markup.matchAll(/url\(\s*['"]?#([^)'"\s]+)|href="#([^"]+)"/g)].map((m) => m[1] ?? m[2]));
  const open: boolean[] = [];
  let after = 0; // where the text since the last tag starts
  for (const tag of markup.matchAll(/<(\/?)[^>]*>/g)) {
    const under = open.length > 0 && open[open.length - 1];
    if (under && PER_FIGURE.test(markup.slice(after, tag.index))) return true;
    after = tag.index! + tag[0].length;
    if (tag[1]) {
      open.pop();
      continue;
    }
    const id = /[ \t\n\r]id="([^"]*)"/.exec(tag[0]);
    const marked = under || (id !== null && reached.has(id[1]));
    if (marked && PER_FIGURE.test(tag[0])) return true;
    if (!tag[0].endsWith("/>")) open.push(marked);
  }
  return false;
}

/** Refuses a series that could not be filled into a placeholder, where theme.json is read. */
function checkSeries(name: string, series: SpriteSpec["series"]): void {
  for (const [key, table] of Object.entries(series ?? {})) {
    if (RESERVED.includes(key)) throw new Error(`sprite "${name}": series "${key}": the renderer fills in {{${key}}} itself, so a series cannot be called that`); // a short name
    // A direction left out would leave a gap in the list of steps, and a browser drops an animation with one.
    if (!table || typeof table !== "object" || DIRECTIONS.some((direction) => table[direction] === undefined)) {
      throw new Error(`sprite "${name}": series "${truncate(key)}" must give a value for each direction: right, left, up and down`);
    }
    for (const [direction, value] of Object.entries(table)) {
      const problem = valueProblem(value);
      if (problem) throw new Error(`sprite "${name}": series "${truncate(key)}" for "${direction}" ${problem}`);
    }
  }
}

/** Centres a `<use>` box of `scale × cellSize` inside the cell. */
function useElement(symbolId: string, scale: number, cellSize: number): string {
  const size = round(cellSize * scale);
  const offset = round((cellSize - cellSize * scale) / 2);
  const position = offset === 0 ? "" : ` x="${offset}" y="${offset}"`;
  return `<use href="#${symbolId}" xlink:href="#${symbolId}"${position} width="${size}" height="${size}">${CHILDREN_TOKEN}</use>`;
}

function scaleTransform(scale: number, cellSize: number): string | undefined {
  if (scale === 1) return undefined;
  const offset = round((cellSize - cellSize * scale) / 2);
  return offset === 0 ? `scale(${scale})` : `translate(${offset},${offset}) scale(${scale})`;
}

// ─── Rendering ───────────────────────────────────────────────────────────────

/** Everything an instance of a sprite needs beyond the artwork itself. */
export interface SpriteContext {
  /** Values for `{{name}}` placeholders in the markup. */
  vars?: Record<string, string>;
  /**
   * Expands a direction series the sprite declared into a per-step `values`
   * string. Supplied for figures, which know their own heading at each step.
   */
  series?: (table: DirectionSeries) => string;
  /** Markup injected at the sprite's `{{children}}` point, e.g. an `<animate>`. */
  children?: string;
}

/**
 * Renders one instance of a sprite in cell coordinates, with the origin at the
 * cell's top-left corner. Callers position it themselves — grid cells with a
 * `translate`, figures with an animated transform.
 */
export function renderSprite(sprite: ResolvedSprite, context: SpriteContext = {}): string {
  const children = context.children ?? "";
  let points = 0; // how many {{children}} points the markup has
  let filled = false;

  // One pass: what is filled in is never read again, so no value can make a placeholder, or a {{children}} point, of its own.
  // A {{children}} point is marked with a character no markup holds, and the renderer's markup goes there last.
  let markup = sprite.markup.replace(PLACEHOLDER, (all, key: string) => {
    if (key === "children") {
      points++;
      return HOLE;
    }
    filled = true;
    return valueFor(sprite, key, context);
  });
  // A value can start a setting of its own in a style, or name an element in a begin: those are checked again. A
  // style is refused, not dropped: dropped, how large a drawing is would depend on which way its route ends.
  if (filled) {
    markup = markup.replace(REFILLED, (all, space: string, name: "style" | "begin" | "end", value: string) => {
      const kept = refilled(name, value);
      if (kept === undefined) throw new Error(`sprite "${sprite.name}": a value filled into its style starts a setting the cleaner takes out`);
      return `${space}${name}="${kept}"`;
    });
  }
  markup = markup.split(HOLE).join(children);

  // A sprite that declares no point is wrapped in a group, so the injected animation still applies to the whole drawing.
  if (points === 0 && children) markup = `<g>${children}${markup}</g>`;
  if (sprite.transform) markup = `<g transform="${sprite.transform}">${markup}</g>`;
  return markup;
}

/** Marks a {{children}} point while values are filled in. Markup never holds it: XML does not allow it. */
const HOLE = "\u0000";
/** The attributes of typed-in markup a filled-in value can change the meaning of, as the cleaner writes them. */
const REFILLED = /([ \t\n\r])(style|begin|end)="([^"]*)"/g;

/** Positions a sprite instance at an absolute point in the output. */
export function placeSprite(
  sprite: ResolvedSprite,
  x: number,
  y: number,
  context: SpriteContext = {}
): string {
  // Always in a group of its own: an animation at the top of a sprite changes the element it sits in, and that must be this one.
  return `<g transform="translate(${round(x)},${round(y)})">${renderSprite(sprite, context)}</g>`;
}

/** What a `{{key}}` in a sprite's markup is filled with. */
function valueFor(sprite: ResolvedSprite, key: string, context: SpriteContext): string {
  const own = (table: object | undefined): unknown =>
    table && Object.prototype.hasOwnProperty.call(table, key) ? (table as Record<string, unknown>)[key] : undefined;

  // A series is worked out only when the markup asks for it. It wins over a var of the same name.
  const table = own(sprite.series) as DirectionSeries | undefined;
  const found = table && context.series ? context.series(table) : own(context.vars);
  if (found === undefined) {
    throw new Error(
      `sprite "${sprite.name}" references {{${truncate(key)}}}, which the theme does not define ` +
        `(add it to the figure's "vars" or the sprite's "series")`
    );
  }
  // Checked when the theme was read as well. This is the last stop before the value is pasted in.
  // A list of steps is longer than one value may be, so only the characters are checked here.
  const value = String(found);
  if (!PLAIN_VALUE.test(value)) {
    throw new Error(`sprite "${sprite.name}": the value for {{${truncate(key)}}} ${PLAIN_VALUE_HELP} (got ${truncate(JSON.stringify(value))})`);
  }
  return value;
}

function slug(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "sprite";
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
