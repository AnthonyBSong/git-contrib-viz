# Writing a theme

A theme is the skin of the animation: the artwork, what gets eaten, and who walks
the path. Themes are **data, not code** — a directory with a `theme.json` manifest
and some SVG files. The built-in Pac-Man and Doggie kits are written against this
same format and use no capability your own theme lacks.

```
my-theme/
  theme.json
  sprites/
    hero_right.svg
    snack.svg
```

Preview it without a token or a GitHub Action:

```bash
# a saved calendar: {"weeks":[{"contributionDays":[{"contributionCount":3}, …]}, …]}
npx git-viz --theme ./my-theme --contributions calendar.json --out preview.svg
```

Drop the directory in `./themes` (or any directory passed to `--theme-path`, or
listed in `GIT_VIZ_THEME_PATH`) and you can refer to it by id instead:

```bash
npx git-viz --theme my-theme --formation train
```

`themes/example-shapes` in this repository is a complete, dependency-free theme
built entirely from inline markup — the shortest thing to copy from.

## Writing it in Python instead

You do not have to write `theme.json` by hand. A theme script says the same thing
in a few lines of Python, starts from Pac-Man so you only write what you change,
and is checked with messages that name the line:

```bash
./gitvizc themes/my-theme/theme.py        # writes themes/my-theme/theme.json
```

[gitviz-dsl/README.md](../gitviz-dsl/README.md) describes the language, and
`themes/example-shapes/theme.py` is the script the example theme is compiled from.
This page describes the `theme.json` that comes out.

## The manifest

```jsonc
{
  "schemaVersion": 1,             // required, always 1
  "id": "my-theme",               // required; the same as the folder's name, which --theme looks up
  "name": "My Theme",             // required, shown in the SVG <title>
  "description": "…",
  "author": "you",
  "homepage": "https://…",

  "layout": {
    "cellSize": 14,               // sprite canvas, one grid cell (default 14)
    "cellGap": 2,                 // gap between cells (default 2)
    "padding": 20,                // border around the grid (default 20)
    "stepDuration": 0.08          // seconds per step (default 0.08)
  },

  "background": { "dark": "#0d1117", "light": "#ffffff" },

  "sprites": { /* see below */ },

  "terrain": {
    "wall": "hedge",              // inactive day no figure walks
    "floor": "ground",            // any other inactive day
    "floorUnderItems": false      // true draws the floor under the pellets and the bonus too
  },                              // all optional — omit wall or floor to draw nothing

  "collectibles": {
    "pellet": "snack",            // required: what sits on every active day
    "bonus": {                    // optional: a rarer treat
      "sprite": "golden_snack",
      "rate": 0.025,              // fraction of active days, 0–1
      "effect": { /* optional — see "When the bonus is eaten" */ }
    }
  },
  // "wall", "floor", "pellet" and the bonus "sprite" each take one sprite name,
  // or a list to mix — see "Mixing sprites" below.

  "figures": {
    "leader": { "sprite": "hero_right" },
    "followers": [ /* FigureSpec… */ ],
    "followerSpacing": 4          // steps between figures in a train (default 4)
  },

  "defaultFormation": "single",   // "single", "train" or "split"

  "environment": { "time": "night" }  // optional — see "Night and light"
}
```

Omit `collectibles.bonus` and the grid never creates a bonus cell at all — that is
how the Doggie Kit ends up with biscuits and no cherries. The rate lives in the
theme, not in the grid, so this is one field rather than a code path.

## Mixing sprites

The walls do not all have to be the same thing. Anywhere the manifest names a
sprite for a kind of cell — `terrain.wall`, `terrain.floor`, `collectibles.pellet`
and `collectibles.bonus.sprite` — it can take a list instead, and the cells are
shared out between the sprites in it.

A zombie-town theme might want mostly grass, some bushes, a few abandoned minivans
and exactly one wrecked car:

```jsonc
"terrain": {
  "wall": [
    { "sprite": "grass",   "weight": 7 },   // about 70% of what is left
    { "sprite": "bush",    "weight": 3 },   // about 30% of what is left
    { "sprite": "minivan", "count": 3 },    // exactly three
    { "sprite": "wreck",   "count": 1 }     // exactly one
  ],
  "floor": "dirt"
},
"collectibles": {
  "pellet": ["hotdog", "burger"]            // plain names: an even mix
}
```

Each entry is a sprite name, or an object with one of:

| Field | Meaning |
| --- | --- |
| `weight` | This sprite's share of the cells, relative to the other weights. Any positive number; defaults to `1`. |
| `count` | Exactly this many cells, scattered at random. |

Counted sprites are placed first, and the weighted ones share the cells that are
left — so a list needs at least one entry without a `count`. If the counts ask for
more cells than exist, the extras are left out.

Which cell gets which sprite is random but repeatable: the same calendar and theme
always draw the same picture.

## When the bonus is eaten

A theme can say what changes for a while after a bonus item is eaten: by the
leader, or in `split` by any figure. In Pac-Man terms: eat the cherry, the
ghosts turn blue.

```jsonc
"collectibles": {
  "pellet": "hotdog",
  "bonus": {
    "sprite": "brain",
    "rate": 0.03,
    "effect": {
      "duration": 25,                       // steps the effect lasts
      "swap": {                             // drawn as → drawn as, while it lasts
        "zombie":   "zombie_dazed",
        "survivor": "survivor_glowing"
      }
    }
  }
}
```

For `duration` steps after each bonus, every moving figure — the leader and the
followers — that would be drawn with a sprite on the left is drawn with the one on
the right instead. They all change on the same step, and change back together,
at the latest when the loop starts again. A step is `stepDuration` seconds. A
loop shorter than 25 steps is slowed down: a figure then stays on each cell of
its route for several steps, and the effect still counts steps.

`swap` works on sprite names, so a figure with a sprite per direction needs one
line per direction (`"dog_left": "dog_left_scared"`, `"dog_right": …`). A swapped
sprite is filled in with the same figure's `vars`, so one "scared" drawing can keep
each follower's own colour. Eating a second bonus while the first is still active
simply extends it.

## Sprites

Each entry in `sprites` gives exactly one source:

| Field | Meaning |
| --- | --- |
| `file` | An `.svg` file, path relative to the theme directory. |
| `inline` | SVG markup written straight into the manifest. |
| `from` | Derive from another sprite in this theme. |

Plus optional modifiers:

| Field | Meaning |
| --- | --- |
| `flipX`, `flipY` | Mirror the artwork about the cell's centre. Use with `from`. |
| `scale` | Size multiplier inside the cell. `1` fills it; `0.75` leaves a margin. |
| `viewBox` | Override the source coordinate box: four numbers, with a width and height above 0. |
| `series` | Direction-dependent placeholder values — see below. |

A sprite's name becomes part of the ids in the output. Each run of characters
other than the letters `a`–`z`, digits, `-` and `_` becomes one `-`, and a `-` at
either end is dropped. Two names that come out the same, like `hero` and `hero!`,
are refused. A name is at most 64 characters, and a theme may declare up to 500
sprites. `scale` is at most 100. A sprite may be derived `from` a derived sprite,
a handful of steps deep: the transforms of a chain add up, and together they may
be 500 characters long.

### File sprites versus inline sprites

The distinction is about size, and it is automatic:

- Artwork with a **viewBox** (every `file` sprite, effectively) has its own
  coordinate system. It is emitted **once** as a `<symbol>` and drawn with `<use>`,
  scaled to fit the cell with its aspect ratio preserved. A 60 KB drawing costs
  60 KB whether it appears once or three hundred times.
- Markup with **no viewBox** is assumed to be in cell coordinates already — a
  `14×14` box with `(0,0)` at the cell's top-left — and is pasted at each use site.
  Cheap for small primitives, and it can carry its own `<animate>` elements.

So a hand-drawn dot belongs `inline`, and a traced illustration belongs in a `file`.

### Deriving poses

A theme that ships one facing gets the other for free. The derived sprite reuses the
base sprite's `<symbol>`, so mirroring costs no extra bytes:

```jsonc
"sprites": {
  "hero_right": { "file": "sprites/hero_right.svg" },
  "hero_left":  { "from": "hero_right", "flipX": true }
}
```

## Figures

A figure is something that moves along the path. The leader eats; followers trail it.
In the `split` formation every figure eats instead: each is dropped on the chart and
eats its own share, and `offset` is not used.

```jsonc
{
  "id": "corgi",
  "sprites": {                    // per-direction artwork
    "right": "corgi_right",
    "up":    "corgi_right",       // vertical travel usually reads as sideways
    "left":  "corgi_left",
    "down":  "corgi_left"
  },
  "sprite": "corgi_right",        // shorthand: the same sprite for all directions
  "rotate": false,                // rotate the artwork to face the heading
  "offset": 8,                    // steps behind the leader (followers only)
  "vars": { "color": "#FF0000" }, // fills {{placeholders}} in this figure's sprites
  "light": { "reach": 3 }         // a light it carries — see "Night and light"
}
```

Two ways to face the direction of travel, and the choice matters:

- **`rotate: true`** spins the artwork (right 0°, down 90°, left 180°, up 270°).
  Correct only for something radially symmetric, like Pac-Man. A dog rotated 90°
  is a dog on its side.
- **Per-direction sprites** swap the artwork instead. Directions that share a
  sprite cost nothing; a figure whose four directions resolve to one sprite is
  drawn once, with no swapping at all.

`keep` lists `"up"`, `"down"` or both: going that way, the figure keeps the
drawing it already shows, so a corgi walking left that turns up keeps facing
left. When the animation starts, and each time it starts again, a figure faces
the way it faced at the end; one that never goes a way it does not keep shows
its `right` drawing. A kept
direction has no sprite of its own (giving it one is an error, since it would
never be drawn), and with `rotate` the figure keeps its angle too.

```jsonc
{ "sprites": { "right": "corgi_right", "left": "corgi_left" }, "keep": ["up", "down"] }
```

`offset` is for followers only — the leader must stay in lockstep with the path,
since collectibles disappear on the step they are eaten at. `offset` defaults to
`followerSpacing × (position + 1)`, which is what makes a train
walk in lockstep — each follower simply occupies where the leader was N steps ago.
Followers never meet the leader or each other: the route is planned around them.
On a route too short for the train, the followers are spaced evenly round it
instead. Where the route has no way round them, one that would still stand on
or pass another figure is left out. That happens mostly on a small chart or a
year with few contributions, or with followers close together.

## Night and light

`environment` says when the chart is seen. Its `time` is `"day"` (the default,
which changes nothing), `"dusk"` or `"night"`. The last two lay one dark
rectangle over the whole chart, figures included, which is how top-down games
do night: one layer of darkness, with holes where the lights are.

```jsonc
"environment": {
  "time": "night",                // "day", "dusk" or "night"
  "color": "#0a1a55",             // the colour of the dark (night's own is this deep blue; dusk's is #2a1a3f)
  "darkness": 0.6                 // 0 changes nothing, 1 hides all that no light falls on (night 0.6, dusk 0.35)
}
```

A figure with a `light` carries it along its route:

```jsonc
"light": {
  "reach": 3,                     // how far the beam shines, in cells (default 3)
  "spread": 45,                   // how wide it is, in degrees (default 45); 360 is a glow all round
  "color": "#ffe9a8",             // the colour of the light (default a warm white)
  "flicker": 0                    // 0 is steady; 0.3 dims it by up to 30% on steps picked at random
}
```

The beam starts at the middle of the figure's cell and points the way the figure
is going on that step, with or without `rotate`, and also when the figure
`keep`s a drawing that faces another way. A small glow round the figure keeps
the figure itself in view. Each light is drawn twice. Inside a `<mask>` on the dark
rectangle it is black, fading out toward the end of its reach, which is the
hole in the darkness; and over the chart it is drawn in its own colour, faintly,
which is the tint. Both carry the figure's own step-by-step animation. The
flicker is seeded, so a calendar always draws the same chart. By day a light
only tints.

## Placeholders

Sprite markup may contain `{{name}}` tokens:

| Token | Filled with |
| --- | --- |
| `{{children}}` | Where injected markup goes — most importantly the fade a collectible plays when it is eaten. Sprites without it get wrapped in a `<g>`, which works but gives you less control. |
| `{{anything}}` | The matching key from the figure's `vars`. |
| `{{keyTimes}}`, `{{dur}}` | The shared animation timeline, for figures' sprites that animate themselves. |
| a `series` key | A per-step list built from the figure's heading. |

A **series** is how artwork reacts to its own direction without the renderer knowing
anything about it. Pac-Man's ghosts use one to make their pupils track where they are
going:

```jsonc
"ghost": {
  "inline": "<rect y=\"6\" width=\"1\" height=\"2\"><animate attributeName=\"x\" values=\"{{pupil}}\" keyTimes=\"{{keyTimes}}\" dur=\"{{dur}}s\" repeatCount=\"indefinite\" calcMode=\"discrete\"/></rect>",
  "series": { "pupil": { "right": 4, "left": 2, "up": 4, "down": 2 } }
}
```

A placeholder's name is letters, digits and `_`, and does not start with a digit.
`children`, `keyTimes` and `dur` are the renderer's own: a var or a series cannot
be called that. A cell (wall, floor, pellet, bonus) has no vars and no heading, so
its sprite may hold `{{children}}` and nothing else. Both are checked when the
theme is read, and so is every name a figure's sprites ask for, in every
formation and after a bonus too.
Placeholders are filled in `inline` markup that has no `viewBox`: that markup is
pasted fresh into every cell. A drawing with a `viewBox`, and every `file`, is
written once and shared by all the cells that use it, so a `{{name}}` in one
would never be filled in. Such a sprite is refused, and so is any other `{{`
that is not a placeholder, in a drawing or in the theme's `name`: some web pages
(AngularJS, Vue) run what stands between `{{` and `}}`, and a chart may be pasted
into one.

An unresolved placeholder is an error naming the sprite and the token, not a silently
broken drawing. So is a value that holds anything but letters, digits, spaces and
`# . , ; % + - _`, or is longer than 200 characters: it is pasted into artwork that
has already been cleaned. A series gives a value for each of `right`, `left`, `up`
and `down`.

Because a value arrives after the cleaning, a placeholder may not stand where a
value could change what the markup means. It may not touch the name of a function
(`rotate({{angle}})` is fine, `{{f}}(1)` and `rg{{b}}(…)` are not) or sit between
the `/` and `*` of a comment mark; an attribute that does either is removed. A
placeholder in `href` or inside `url(…)` is removed with the reference. A `style`,
`begin` or `end` is checked again once a figure's values are in it: a value with a
`;` could start a setting of its own (`fill: {{c}}` filled with `red; counter-set`),
and one with a dot could name an element in a `begin`. A `style` that fails stops
the drawing with an error; a part of a `begin` or `end` that fails is left out. So
`begin="-{{phase}}s"` can start each figure at its own time. What is
filled in is not read again, so a value cannot complete a placeholder of its
own: `{{{{a}}}}` filled with `x` is the text `{{x}}`. One sprite may hold 200
placeholders, `{{children}}` included.

Typed-in markup is pasted once for each figure that shows it, ids included, and a
`url(#id)` finds the first element with that id. So a gradient or a clip path that
holds a `{{placeholder}}` shows the first figure's values in every figure. Put the
placeholder on the shape itself (`fill="{{coat}}"`); a sprite that does otherwise
gets a warning.
`{{children}}` stands for markup, so it has to sit between tags, not inside one.

## What happens to your artwork

Theme artwork is treated as untrusted, because a published SVG runs inside whoever
embeds it. The renderer cuts out comments, processing instructions, the
`DOCTYPE` and any character XML does not allow, then reads the drawing into
tags, keeps the parts it knows to be harmless, and writes those out again itself:

- Only drawing elements are kept: shapes, groups, text, gradients, patterns, clip
  paths, masks, markers, filters, `<use>`, `<image>`, `<style>` and the animation
  elements. Anything else is removed with everything inside it. That covers
  `<script>`, `<foreignObject>`, HTML, and elements from other namespaces. `<title>`,
  `<desc>`, `<metadata>` and editor extras such as `sodipodi:namedview` go without
  a warning. A nested `<svg>` is kept as a plain group. An `<a>` stays where it is
  and loses its address, so it no longer links anywhere.
- Only the attributes SVG draws with are kept: shapes, positions, presentation
  attributes (`fill`, `stroke-width`, `opacity`…), text, gradients, filters,
  animation, and `id`, `class`, `style`, `href`, `xlink:href`, `xml:space`,
  `xml:lang`, `aria-label`, `aria-hidden`, and a `role` that says the part is a
  picture (`img`, `group`, `presentation`, `none`, `graphics-symbol`…): as a
  `button`, a `link` or an `alert` a figure would pass for a part of the page.
  Any other attribute is removed: HTML
  gives some a meaning on the page around the drawing (`tabindex`, `autofocus`,
  `aria-owns`, `popovertarget`), and so do script libraries the page may load
  (`data-bs-toggle`, `hx-get`, `x-init`). An event handler or an unknown attribute
  is reported. `data-*` labels an editor leaves, `xmlns` declarations and
  attributes from other namespaces (`inkscape:label`, `xml:base`) go without a
  warning. An animation may change only an attribute that is kept, and not `id`.
- An attribute's name has to be spelled the way SVG spells it: `fill`, `viewBox`,
  `xlink:href`. Opened as a file, a drawing does nothing with `FILL` or `viewbox`,
  and pasted into a web page it would. Such an attribute is removed without a
  warning, so that the drawing is the same in both places.
- A line break or tab inside an attribute's value is written as a space, which is
  how an XML parser reads it. Path data and lists of numbers mean the same.
- References must point inside the drawing. `href`/`xlink:href` targets that are
  not a `#fragment` are dropped, and a `url()` that points anywhere else is
  replaced by `none` — so no remote images, no tracking pixels, no `javascript:`.
  Base64 `data:image/*` URIs of PNG, JPEG, GIF and WebP are allowed in `href`
  (an `<image>`, a `<pattern>` fill), not in a `url()`: a picture there is a
  pointer or a mask, and a pointer is drawn over the page. An animation
  may not change `href`, `style` or an event handler.
- A drawing may not change the page it is pasted into. CSS that sets or reads a
  name the whole page shares is removed, however a rule is scoped: counters
  (`counter-increment`, `counter-set`, `counter-reset`), scroll and view
  timelines (`scroll-timeline`, `view-timeline`, `timeline-scope`,
  `animation-timeline`), anchors (`anchor-name`, `position-anchor`), animation
  triggers and `view-transition-name`. The chart's own `<svg>` also keeps
  counters to itself (`contain: style`). A `cursor` by name (`pointer`,
  `crosshair`) is kept.
- CSS may only call ordinary functions: colours (`rgb()`, `hsl()`, `color-mix()`…),
  transforms, `url(#fragment)`, `var()`, `calc()` and the math functions, shapes
  and filter functions, and in selectors `:not()`, `:is()`, `:nth-child()` and the
  like. An attribute that calls anything else, or uses a backslash escape, is
  removed. So is a `style` attribute with a rule (`{ }`) inside it. A `/* comment */`
  in an attribute is cut out.
- Every `id` is prefixed with the theme's id, a hash of everything the theme
  holds and the sprite's name, and so is every reference in `href` and `url()`,
  whether or not the drawing declares the id it names. Two sprites that both
  define `#gradient1` do not steal each other's paint, and no sprite can point at
  something outside itself: not even at a chart from another theme with the same
  id and sprite names, pasted into the same page. The same theme gives the same
  ids every time. A selector's `#id` is rewritten
  when the drawing declares that id. An id has to be a plain name: letters,
  digits and `_ : . / -`. Any other is removed, and so is a reference to one. One
  reference cannot be rewritten: an animation that waits for another element by
  its id (`begin="first.end"`, `begin="button.click"`: any part with a dot that is
  not a time). A time is in seconds, minutes or hours like `1.5s`, `-0.5s` or
  `.25min`, written in lower case with at most 15 digits before the dot, or a
  clock in two-digit fields like `00:01.5` or `01:30:00.25`. That part of `begin`
  or `end` is taken out and reported. An event on the animation's own element may
  be followed by such a time, as in `click+0.5s`. A browser reads `1.5S` or
  `0:01.5` as an event on the element called `1` or `0:01`, so those are taken
  out too. So is a part that holds anything but letters, digits, `_ . : + -`,
  plain spaces and `{{placeholders}}`: `accessKey(…)`, `wallclock(…)`. When
  nothing is left the attribute is written as `indefinite`, so the animation does
  not start. Give it a time instead.
- `<style>` rules are scoped under the sprite's own id, the rules inside `@media`
  and `@supports` included. `:root` and `svg` at the start of a selector mean the
  sprite. `@keyframes` cannot
  be scoped this way; it stays global and is reported as a warning. A rule is left
  out, and the rest of the sheet kept, when it is any other at-rule (`@import`,
  `@font-face`, `@layer`…), calls a function that is not on the list, has another
  rule nested inside it, has selectors longer than 16 KB, or has a selector that
  is empty, starts with `>`, `+` or `~`, or holds a comma inside quoted text
  (`[fill="rgb(255, 0, 0)"]`). The
  whole `<style>` block is removed when it cannot be read rule by rule: a
  backslash escape, a `{{placeholder}}`, quoted text that holds a brace or is left
  open, a bracket that is left open or holds a brace, or a `url()` written in a
  way that cannot be read. So is one in typed-in `inline` markup that has no
  `viewBox`: that artwork is pasted into every cell, with nothing to scope its
  rules to. Presentation attributes are the safer choice. A rule that counts
  elements (`:nth-child`, `:first-child` and the like) is kept and reported: a
  sprite is drawn through `<use>`, which leaves `<style>`, `<defs>` and gradients
  out of the count, so it may pick other elements than in the file.
- Tags are balanced: stray closing tags are dropped and unclosed elements closed.
  A tag that is not well-formed XML (an attribute without quotes, or a no-break
  space where a space belongs) is not a tag: it comes out as text, which draws
  nothing. Elements may be nested 100 deep; a drawing that goes deeper is refused.
  The group that carries what the file's `<svg>` tag sets (below) counts as one
  of the 100.
- A `viewBox` on the file's `<svg>` is used when it is four plain numbers with a
  width and height above 0. Otherwise the file's `width` and `height` are used,
  as plain numbers or in `px`, `pt`, `pc`, `mm`, `cm` or `in`, and the unread
  `viewBox` is reported. A file with neither is read as one cell wide and high,
  and says so: a size in `%` or `em` says nothing about the drawing's own
  numbers. Entities declared in a `DOCTYPE` are not filled in.
- What the file's `<svg>` tag sets for the whole drawing (`fill="none"
  stroke="currentColor"` on an icon, a `class`, an `id`, a `style`, a font) is
  kept on a `<g>` around the drawing, cleaned like any other tag. A style rule
  written as `:root > path` or `svg > path` no longer matches such a drawing,
  because the group is in between. A `transform` on the `<svg>` tag is left out
  and reported: there it turns the picture about its middle, and on a group it
  would turn it about the corner, out of its cell. Put it on a `<g>` of your own.
  A transform the tag gets from its `style` or from a style rule is not caught
  this way, and does carry the drawing out of its cell. A background is not
  drawn either: put a `<rect>` behind the drawing. One in the tag's `style`
  attribute is reported; one from a style rule is not. Where the tag
  sets a property as an attribute (`fill="red"`) and a style rule on `svg` or
  `:root` sets it too, the attribute now wins. A root written under a prefix
  (`<svg:svg>`) is a tag of another name, and is removed with its drawing.
- An `<svg>` inside the drawing is written as a plain group: its drawing stays,
  and its own `x`, `y`, size and `viewBox` are not applied, which is reported.
- Files must be `.svg`, must hold an `<svg>` element, must live inside the theme
  directory, and are capped at 4 MB each and 8 MB together, where a file that two
  sprites name counts twice. Renaming makes ids and selectors longer, so there is
  a second cap on what is left after cleaning: 16 MB for one drawing, and for all
  of a theme's drawings together. A file, or `theme.json` itself, that is a link to
  somewhere outside the theme directory is refused. Breaking any of these stops
  the run with an error. Drawings that come to over 512 KB once cleaned earn a
  warning, because every page that shows the chart has to load them.
- Typed-in `inline` markup with no `viewBox` is written into every cell that shows
  it, so it is capped at 64 KB, measured after its ids are renamed. A bigger
  drawing belongs in a file, which is written once.
- `theme.json` is capped at 8 MB, and the finished SVG at 32 MB as a file. A theme
  that asks for more is refused.

The cleaner makes artwork safe to embed. It does not make it cheap to draw: a
drawing can still be slow in a browser, for instance through `<use>` elements or
markers that repeat one another many times over. Open a theme's preview before
you publish with it.

Text from `theme.json` gets the same care, and is checked when the theme is
loaded. The `id` is at most 64 characters. In the ids of the artwork it is written
with `theme-` in front when it starts with a digit. The `name` is one line of
plain text, at most 200 characters.
There are at most 100 followers, and no size, gap, spacing or weight is above
10000. A background colour must be `#rgb`,
`#rrggbb` (with or without alpha) or a colour word of at most 30 letters. A `viewBox` must be four
numbers. A value filled into a `{{placeholder}}` may hold letters and digits of
any alphabet, spaces and `# . , ; % + - _`, which covers colours, numbers, lists
of numbers and words; write a colour as `#ff0000` or `red`, not `rgb(255, 0, 0)`.

What the cleaner changes in a drawing is reported as a warning that names the
sprite, apart from the removals marked above as made without one. The CLI prints
warnings, and the Action logs them as workflow warnings. For each sprite the
first three of a kind are listed, up to 20 in all and 300 characters each, and
the rest are counted. A
run that produces warnings still
produces an SVG. A file that breaks a file rule, and text from `theme.json` that
breaks a rule above, is an error instead, and nothing is drawn.

## Validation

Manifests are checked before anything is drawn, and errors name the field at fault:

```
theme "my-theme" (/path/to/my-theme): collectibles.pellet refers to unknown
sprite "snacks" (declared: snack, hero_right, hero_left)
```

Checked: the schema version, a usable `id` and `name`, that every sprite reference
resolves, that exactly one source is given per sprite, that `from` chains do not
loop, that rates are fractions and sizes are positive, that each entry in a mix has
a `weight` or a `count` but not both, that a bonus effect has a duration and swaps
only declared sprites, that background colours are colours, that every `vars` and
`series` value is one a placeholder may be filled with, and that file paths stay
inside the theme directory.

## A marketplace, later

Nothing above is specific to the themes this repository ships. Installing a theme
from a marketplace means putting its directory somewhere on the search path; the
renderer, the CLI and the Action need no changes to draw it. The pieces already in
place for that are the manifest format, the search path, the containment and
sanitizing rules, and validation errors aimed at a theme author rather than at us.
