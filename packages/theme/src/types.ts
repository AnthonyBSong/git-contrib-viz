/**
 * The theme contract — everything a skin needs to describe itself.
 *
 * A theme is data, not code: a `ThemeManifest` plus the SVG files it points at.
 * Built-in themes are manifests written in TypeScript (so sprite markup can be
 * a readable template literal); third-party themes are a directory containing a
 * `theme.json` manifest and its artwork. Both go through the same resolver, so a
 * marketplace theme can do everything a built-in one can.
 */

/** Movement direction of a figure along the path. Sprites face RIGHT at 0°. */
export type Direction = "right" | "left" | "up" | "down";

export const DIRECTIONS: readonly Direction[] = ["right", "left", "up", "down"];

/**
 * How many figures move along the path.
 * - `single` — the leader alone (one dog, one Pac-Man).
 * - `train`  — the leader plus followers trailing at fixed offsets.
 * - `split`  — the leader and followers dropped on the grid, each eating its own share.
 */
export type Formation = "single" | "train" | "split";

export type ColorScheme = "dark" | "light";

/**
 * A value per movement direction, expanded by the renderer into a per-step
 * `values` list for a SMIL `<animate>`. Lets a sprite react to its own heading
 * without the renderer knowing anything about the artwork — Pac-Man's ghosts use
 * it to shift their pupils left and right.
 */
export type DirectionSeries = Record<Direction, string | number>;

/**
 * One piece of artwork.
 *
 * Exactly one source must be given:
 * - `file`   — an SVG file relative to the theme directory. Emitted once as a
 *              `<symbol>` and referenced with `<use>`, so large artwork costs
 *              its bytes once no matter how many cells draw it.
 * - `inline` — SVG markup authored directly in cell coordinates. Inlined at
 *              every use site, which keeps small primitives (a dot, a wall)
 *              cheap and lets them carry their own `<animate>` elements.
 * - `from`   — derive from another sprite in the same theme, optionally
 *              mirrored. A theme that ships only a right-facing sprite gets its
 *              left-facing pose for free.
 */
export interface SpriteSpec {
  file?: string;
  inline?: string;
  from?: string;
  /** Mirror horizontally. Use with `from` to derive a left-facing pose. */
  flipX?: boolean;
  /** Mirror vertically. */
  flipY?: boolean;
  /**
   * Source coordinate box, `"minX minY width height"`. Parsed from the artwork's
   * own `<svg>` tag when omitted. Artwork with a viewBox is scaled to fit the
   * cell, preserving aspect ratio; markup without one is assumed to already be
   * in cell coordinates.
   */
  viewBox?: string;
  /** Size multiplier inside the cell. 1 fills the cell; 1.2 overflows slightly. */
  scale?: number;
  /**
   * Direction-dependent `{{placeholder}}` values. Each entry is expanded into a
   * per-animation-step `values` string from the direction the figure is heading
   * on that step.
   */
  series?: Record<string, DirectionSeries>;
}

/** A moving character: the leader that eats, or a follower that trails it. */
export interface FigureSpec {
  /** Identifier used in logs and as a fallback label. */
  id?: string;
  /** Sprite used for every direction. Shorthand for a uniform `sprites` map. */
  sprite?: string;
  /**
   * Per-direction sprite names. Unlisted directions fall back to `sprite`.
   * Directions that share a sprite cost nothing extra — a figure whose four
   * directions all resolve to one sprite is drawn once, with no pose swapping.
   */
  sprites?: Partial<Record<Direction, string>>;
  /**
   * Directions in which the figure keeps the drawing it already shows: `["up", "down"]`
   * keeps a dog walking left facing left when it turns up. When the animation starts, a
   * figure faces the way it faced at the end. Only `"up"` and `"down"`, and a kept
   * direction needs no sprite of its own.
   */
  keep?: Direction[];
  /**
   * Rotate the artwork to face the direction of travel (right 0°, down 90°,
   * left 180°, up 270°). Right for radially symmetric figures like Pac-Man;
   * wrong for anything with a clear "up", which should supply per-direction
   * sprites instead.
   */
  rotate?: boolean;
  /**
   * Steps this figure trails the leader by. Followers only; defaults to
   * `followerSpacing × (index + 1)`.
   */
  offset?: number;
  /** Values substituted into `{{name}}` placeholders in this figure's sprites. */
  vars?: Record<string, string>;
  /** A light the figure carries, like a torch. */
  light?: LightSpec;
}

/**
 * A light a figure carries: a beam from the middle of the figure toward where it is going on each step, whichever
 * way its drawing faces, with a little glow round the figure itself. It shows what it falls on through the darkness of the theme's `environment`, and tints it.
 */
export interface LightSpec {
  /** How far the beam shines, in cells. Defaults to 3. */
  reach?: number;
  /** How wide the beam is, in degrees. 360 is a glow all round. Defaults to 45. */
  spread?: number;
  /** The colour of the light. Defaults to a warm white. */
  color?: string;
  /** 0, the default, is a steady light; 0.3 dims it by up to 30% on steps picked at random. */
  flicker?: number;
}

/** The times of day a theme can be seen at. `day` changes nothing. */
export const TIMES = ["day", "dusk", "night"] as const;
export type TimeOfDay = (typeof TIMES)[number];

/**
 * When and where the chart is seen. A time of day other than `day` lays darkness over the whole chart, figures
 * included, and the lights figures carry shine through it.
 */
export interface EnvironmentSpec {
  /** `day` (the default), `dusk` or `night`. Each comes with a colour and a darkness. */
  time?: TimeOfDay;
  /** The colour of the dark, in place of the one the time comes with. */
  color?: string;
  /** How dark it is, in place of the time's own: 0 changes nothing and 1 hides everything no light falls on. */
  darkness?: number;
}

/** Grid geometry and animation timing. All values are in SVG user units. */
export interface LayoutSpec {
  /** Side of one cell's sprite canvas. */
  cellSize?: number;
  /** Gap between adjacent cells. */
  cellGap?: number;
  /** Border around the grid. */
  padding?: number;
  /** Seconds each step of the animation takes. A loop shorter than 25 steps shows each cell of the route for several. */
  stepDuration?: number;
}

/**
 * One option in a mix of sprites. Give `weight` or `count`, not both.
 * - `weight` — this sprite's share of the cells (default 1). Grass at weight 8
 *              and a bush at weight 2 fills about 80% / 20%.
 * - `count`  — exactly this many cells, scattered at random. One wrecked car.
 */
export interface SpriteVariant {
  sprite: string;
  weight?: number;
  count?: number;
}

/**
 * What fills one kind of cell: a single sprite name, or a list to mix. List
 * entries are sprite names (weight 1 each) or `SpriteVariant`s. Counted sprites
 * are placed first and the weighted ones share whatever cells are left.
 */
export type SpriteMix = string | (string | SpriteVariant)[];

/** What is eaten: by the leader, or in split by every figure. */
export interface CollectiblesSpec {
  /** The common collectible on every active day (dot, biscuit). */
  pellet: SpriteMix;
  /**
   * Rare collectible sprinkled across active days. Omit for themes with no
   * bonus item at all — the dogs only ever eat biscuits.
   */
  bonus?: {
    sprite: SpriteMix;
    /** Fraction of active days promoted to a bonus, 0–1. */
    rate: number;
    /** What changes for a while after one is eaten, by any figure that eats. */
    effect?: BonusEffect;
  };
}

/**
 * What eating the bonus does: for `duration` steps of the animation afterwards, every moving
 * figure drawn with a sprite named on the left of `swap` is drawn with the one on
 * the right instead. Pac-Man's ghosts turning blue is `{ "ghost": "ghost_scared" }`.
 * The effect ends when the loop starts again.
 */
export interface BonusEffect {
  duration: number;
  swap: Record<string, string>;
}

/** Sprites for the non-collectible cells. */
export interface TerrainSpec {
  /** Empty day that no figure walks — a maze wall. Omit to draw nothing. */
  wall?: SpriteMix;
  /** Any other empty day. Omit to draw nothing. */
  floor?: SpriteMix;
  /** Draw the floor under the pellets and the bonus too, so the whole way is one road. Defaults to false. */
  floorUnderItems?: boolean;
}

/** A complete skin. This is the shape of a `theme.json`. */
export interface ThemeManifest {
  /** Manifest format version. Currently always 1. */
  schemaVersion: 1;
  /** Stable identifier, used as the `--theme` value. */
  id: string;
  /** Human-readable name. */
  name: string;
  description?: string;
  author?: string;
  homepage?: string;
  layout?: LayoutSpec;
  /** Page background per color scheme. */
  background?: Partial<Record<ColorScheme, string>>;
  /** Named artwork library. Every sprite reference elsewhere resolves here. */
  sprites: Record<string, SpriteSpec>;
  terrain?: TerrainSpec;
  collectibles: CollectiblesSpec;
  figures: {
    leader: FigureSpec;
    /** Drawn in `train` and `split`; `single` draws the leader alone. */
    followers?: FigureSpec[];
    /** Default step gap between consecutive figures in a train. */
    followerSpacing?: number;
  };
  /** Formation used when the caller does not pick one. */
  defaultFormation?: Formation;
  /** The time of day the chart is seen at. Omit for day. */
  environment?: EnvironmentSpec;
}

// ─── Resolved forms ──────────────────────────────────────────────────────────
// Produced by `resolveTheme`. The renderer only ever sees these: sources are
// already read from disk, sanitized, mirrored and sized.

/**
 * A sprite ready to render.
 *
 * `inline` sprites are pasted at each use site; `symbol` sprites are declared
 * once in `<defs>` and referenced with `<use>`.
 */
export interface ResolvedSprite {
  name: string;
  kind: "inline" | "symbol";
  /**
   * `kind: "inline"` — markup in cell coordinates, possibly containing
   * `{{placeholder}}` tokens and a `{{children}}` injection point.
   */
  markup: string;
  /** `kind: "symbol"` — id of the `<symbol>` this sprite emits into `<defs>`. */
  symbolId?: string;
  /** `kind: "symbol"` — the `<symbol>` element itself. */
  symbolDefs?: string;
  /** Transform applied around the sprite, e.g. a mirror or a scale. */
  transform?: string;
  series: Record<string, DirectionSeries>;
}

/** A figure with its poses resolved to concrete sprites. */
export interface ResolvedFigure {
  id: string;
  /** Sprite name per direction — always all four. A kept direction has the right one, and is never drawn. */
  sprites: Record<Direction, string>;
  /** Directions in which the figure keeps the drawing it already shows. */
  keep: Direction[];
  rotate: boolean;
  /** Steps behind the leader. 0 for the leader itself. */
  offset: number;
  vars: Record<string, string>;
  light?: Required<LightSpec>;
}

/** A theme with every reference resolved. What `createSvg` consumes. */
export interface Theme {
  id: string;
  name: string;
  description?: string;
  author?: string;
  homepage?: string;
  /** Where the theme was loaded from — a directory, or a built-in marker. */
  source: string;
  layout: Required<LayoutSpec>;
  background: Record<ColorScheme, string>;
  sprites: Record<string, ResolvedSprite>;
  /** Every mix is a plain list here, even when the manifest named one sprite. */
  terrain: { wall?: SpriteVariant[]; floor?: SpriteVariant[]; floorUnderItems: boolean };
  collectibles: {
    pellet: SpriteVariant[];
    bonus?: { sprite: SpriteVariant[]; rate: number; effect?: BonusEffect };
  };
  leader: ResolvedFigure;
  followers: ResolvedFigure[];
  defaultFormation: Formation;
  /** The darkness over the chart: its colour, and how dark from 0 to 1. Not set by day. */
  darkness?: { color: string; amount: number };
}
