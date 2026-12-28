# gitviz-dsl

The language themes are written in. A theme script is a short Python file that
says what replaces each part of the Pac-Man animation. `gitvizc` compiles it into
the `theme.json` the renderer reads.

```text
gitviz-dsl/
├─ gitviz_dsl/
│  ├─ nodes.py       - the node classes; their arguments are the whole language
│  └─ __init__.py    - exports them
├─ examples/
│  ├─ pacman/        - the default theme, every drawing written out
│  ├─ dogs/          - four dogs share out a grassy yard, each collecting its own bones
│  ├─ blue-dots/     - Pac-Man with one thing changed
│  ├─ pacman-at-night/ - Pac-Man at night with a torch: the three settings for a road, the time of day and a light
│  └─ zombie-town/   - new artwork in almost every slot, on placeholder tiles
└─ README.md
```

The compiler is in [`../gitviz`](../gitviz/README.md).

## A theme script

A theme lives in its own folder: the script, the drawings it uses, and the
`theme.json` the compiler writes. The folder's name is the theme's id, the
name you give to `--theme`.

```text
themes/zombie-town/
├─ theme.py          - you write this
├─ sprites/          - your SVG drawings
└─ theme.json        - gitvizc writes this
```

The script always has the same shape: one `theme = Theme(...)`.

```python
from gitviz_dsl import Bonus, Effect, Figure, Pick, Sprite, Theme

theme = Theme(
    name="Zombie Town",

    sprites=[
        Sprite("hotdog", file="sprites/hotdog.svg"),
        Sprite("grass", file="sprites/grass.svg"),
        Sprite("bush", file="sprites/bush.svg"),
        Sprite("wrecked-car", file="sprites/wrecked-car.svg"),
        Sprite("zombie-right", file="sprites/zombie.svg"),
        Sprite("zombie-left", mirror="zombie-right"),
    ],

    pellet="hotdog",
    walls=[Pick("grass", weight=7), Pick("bush", weight=3), Pick("wrecked-car", count=1)],
    followers=[
        Figure(right="zombie-right", left="zombie-left"),
        Figure(right="zombie-right", left="zombie-left"),
    ],
)
```

A `file=` path starts at the folder the script is in. Write it as the name is
spelled on disk, capitals and accents included, with `/` between folders:
GitHub runs the Action on Linux, where `Sprites/Hotdog.svg` is not
`sprites/hotdog.svg`, and the compiler says so on any computer.

Compile it, then draw with it:

```bash
./gitvizc themes/zombie-town/theme.py
git-viz --theme zombie-town --contributions calendar.json --out preview.svg
```

**Anything the script leaves out stays as Pac-Man has it.** The script above
still has Pac-Man as the leader, his cherry and his dark floor tiles. The
compiled `theme.json` holds only what the theme draws, so the dots and ghosts it
replaced are gone from it.

## What goes where

| In Pac-Man | Setting | Takes |
| --- | --- | --- |
| the dots | `pellet` | a sprite name, or a list to mix |
| the cherry | `bonus` | `Bonus(...)`, or `None` for no bonus item |
| the blue boxes | `walls` | a sprite name, a list to mix, or `None` to draw nothing |
| the dark tiles Pac-Man walks over | `floor` | same as `walls` |
| Pac-Man | `leader` | `Figure(...)` |
| the four ghosts | `followers` | a list of any number of `Figure(...)`; `[]` for none |

A sprite name is the first value of a `Sprite(...)` in `sprites`: the letters
a to z, digits, `-` and `_`, starting and ending with a letter or digit. Pac-Man's own sprites are `wall`, `floor`, `dot`, `cherry`,
`pacman` and `ghost`. You can use them, but not give a sprite of yours one of
those names. `ghost` only works on a figure that gives it a colour:
`Figure("ghost", vars={"color": "#FF0000"})`.

Which day gets what: a day with contributions holds a pellet or a bonus. The
routes are planned first; an empty day that no figure walks is a wall (large
blocks of wall get a little floor), and the other empty days are floor. A pellet or bonus has no floor tile under it; the page background
shows there. `floor_under_items=True` draws the floor there too, which makes the whole way one road with the items lying on it.

## The classes

**`Theme`** takes the settings above, plus:

| Setting | Meaning |
| --- | --- |
| `sprites` | The list of `Sprite(...)` the theme draws with. |
| `name` | The title, on one line. Defaults to the folder's name. |
| `description`, `author`, `homepage` | Text about the theme. |
| `follower_spacing` | Steps between one figure and the next. Pac-Man uses 4. |
| `formation` | What is drawn when nobody passes `--formation`: `"train"` for the leader and followers, `"single"` for the leader alone, `"split"` for all of them dropped on the chart, each eating its own share. |
| `background` | `Background(dark="#0d1117", light="#ffffff")`, for GitHub's two modes. A colour is `#rgb`, `#rrggbb` or a word like `black`. |
| `layout` | `Layout(cell_size=14, cell_gap=2, padding=20, step_duration=0.08)`. Sizes are in SVG units; `step_duration` is seconds per step. |
| `floor_under_items` | `True` draws the floor under the pellets and the bonus too, so the whole way is one road. Pac-Man has `False`. |
| `environment` | `Environment(time="night")`: when the chart is seen. See [Night and light](#night-and-light). |

Every argument of `Background` and `Layout` is optional, and the values shown
are the defaults.

**`Sprite(name, ...)`** is one drawing. Give exactly one of:

| Setting | Meaning |
| --- | --- |
| `file` | An `.svg` file, as a path from the theme folder. |
| `svg` | SVG markup typed in place, without an `<svg>` wrapper, drawn in a box `cell_size` wide (14 unless `Layout` changes it). |
| `mirror` | The name of another sprite, drawn flipped left to right at the same size. |

and optionally `scale`: `1`, the default, fills the cell and `0.75` leaves a
margin. A mirror takes its size from the sprite it mirrors, so `scale` goes on
that one.

**`Pick(sprite, weight=..., count=...)`** is one sprite in a mix. `weight` is its
share of the cells, `count` is an exact number of cells. Give one or neither,
not both. A plain sprite name in a mix is a `Pick` with weight 1. Every mix
needs at least one entry without a `count`, to fill the cells that are left. If
the counts add up to more cells than a calendar has, the extras are left out.

**`Bonus(sprite, rate=0.025, effect=None)`** is the rare collectible. `rate` is
the fraction of active days that hold one, rounded down to a whole number of
items; Pac-Man's cherry uses 0.025 and has no effect.

**`Effect(steps=..., swap={...})`** is what eating the bonus does. For `steps`
steps afterwards, every figure drawn with a sprite named on the left of `swap`
is drawn with the one on the right:

```python
bonus=Bonus("medkit", effect=Effect(steps=25, swap={
    "zombie-right": "zombie-scared-right",
    "zombie-left": "zombie-scared-left",
}))
```

`swap` goes by sprite name, so a figure with a sprite per direction needs a
line per direction. A step lasts `step_duration` seconds, so 25 steps is two
seconds. Eating another bonus while the effect is running starts the count
again. The effect ends when the loop starts again.

**`Figure(...)`** is the leader or a follower. Give it one sprite for every
direction, `Figure("pacman")`, or one per direction,
`Figure(right="dog-right", left="dog-left")`. The two can be combined: a
direction that is not given is drawn with the first sprite, so
`Figure("fish-front", right="fish-right", left="fish-left")` shows the front
view going up and down. With no first sprite, going up is drawn as `right` and
going down as `left`. `rotate=True` spins the drawing to face where it is going, which
suits something round like Pac-Man and turns anything with a clear top on its
side.

Every direction can have a drawing of its own, `up="zombie-up"`, and a left
profile does not have to be a mirror: `Sprite("survivor-left",
file="sprites/survivor-left.svg")` is drawn as it is. Or a figure can keep
whatever it shows when it turns up or down: with
`Figure(right="zombie-right", left="zombie-left", up=Current, down=Current)` a
zombie walking left that turns up keeps facing left. When the animation starts,
and each time it starts again, a figure faces the way it faced at the end; one
that never goes a way it does not keep shows its right drawing. `Current` is only for `up=` and
`down=`; import it with the classes, `from gitviz_dsl import Current, Figure`.

### Night and light

`environment=Environment(time="night")` says when the chart is seen. `"day"`
changes nothing. `"dusk"` and `"night"` lay darkness over the whole chart,
figures and all, the way a top-down game does: one dark layer, with holes where
the lights are.

| Time | Colour of the dark | Darkness |
| --- | --- | --- |
| `"day"` | none | 0 |
| `"dusk"` | `#2a1a3f`, a dim purple | 0.35 |
| `"night"` | `#0a1a55`, a deep blue | 0.6 |

`Environment(time="night", color="#000000", darkness=0.8)` keeps the time and
changes its colour or its darkness: 0 changes nothing, and 1 hides everything
that no light falls on.

A figure carries a light with `light=Light(...)`:

```python
leader=Figure("survivor", rotate=True, light=Light(reach=3.5, spread=50, color="#ffd966", flicker=0.3)),
```

| Setting | Meaning |
| --- | --- |
| `reach` | How far the beam shines, in cells. 3 when left out. |
| `spread` | How wide the beam is, in degrees. 45 when left out; 360 is a glow all round, like a lantern. |
| `color` | The colour of the light. A warm white, `#ffe9a8`, when left out. |
| `flicker` | 0, the default, is a steady light. 0.3 dims it by up to 30% on steps picked at random, the same ones every time the chart is drawn. |

The beam starts at the middle of the figure and points where the figure is
going on each step, whether or not the figure has `rotate=True`, and also when
`up=Current` keeps a drawing that faces another way. There is a little glow
round the figure itself so that it is seen. A light shows what it falls on
through the dark and tints it with its colour. By day it only tints. Followers
can carry lights too.

`Sprite` also takes `series`, and `Figure` takes `vars`. Both fill
`{{placeholders}}` in typed-in `svg` markup, not in a file. A value may hold
letters and digits of any alphabet, spaces and `# . , ; % + - _`, so write a
colour as `#ff0000` or `red`. They are described in
[docs/themes.md](../docs/themes.md#placeholders); `gitviz/lib/pacman/theme.py`
uses both for the ghosts.

## What a script may contain

`gitvizc` reads a script; it never runs it. That is what makes it safe to
compile a script someone else wrote. A script may hold:

- `from gitviz_dsl import ...` (optional)
- one `theme = Theme(...)`
- inside it: the classes above, text in quotes, numbers, `True`, `False`,
  `None`, `Current`, `[lists]` and `{"text": value}` tables
- comments and docstrings

Anything else (a variable, a loop, a function call, another import) is an
error that names the line. So is a character that turns text round or moves
it in a terminal (a right-to-left override, a control character such as an
escape or a carriage return on its own; a tab is fine), or that does not show
(tag letters outside the flags of England, Scotland and Wales, a zero-width
space but between two characters that show, one of them Thai, Lao, Khmer or
Burmese), anywhere in the script, comments included: whoever downloads a theme
reads its script. A joiner or selector is fine right where the letter or emoji
that uses it needs it. The theme's name, description, author and homepage
follow the same rule; a description may run over several lines. A file's name
is stricter: it may hold no character that does not show at all, not even a
joiner or selector that a word or an emoji needs.

## Changing the language

The arguments of the classes in `gitviz_dsl/nodes.py` are the language, and the
parser reads them from there. To add a setting, add an argument to a class, then
teach `gitviz/compiler/checker.py` what a valid value is and
`gitviz/compiler/lowering.py` where it goes in `theme.json`.
