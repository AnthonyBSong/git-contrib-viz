---
name: gitviz-theme
description: Write or change a git-contrib-viz theme as a Python theme script (theme.py) and compile it to theme.json with gitvizc. Use when someone wants to restyle the contribution animation with their own SVG drawings - swap Pac-Man, the dots, the cherry, the ghosts, the walls or the floor, mix several drawings into the walls, or change what happens when the bonus is eaten.
---

# Writing a git-contrib-viz theme

A theme restyles the animation that walks a GitHub contribution calendar. The
author writes one Python file, `theme.py`, saying what replaces each part of
Pac-Man. The compiler, `gitvizc`, turns it into the `theme.json` the renderer
reads. Whatever the script leaves out stays as Pac-Man has it.

`gitvizc` is at the root of the git-contrib-viz repository and needs only
Python 3. The theme folder can be anywhere, inside that repository or not; run
the compiler by its path, for example
`/path/to/git-contrib-viz/gitvizc --check themes/<id>/theme.py`.

## Steps

1. Find out what the person wants in each slot (table below) and where their
   SVG files are. Use the drawings they give you. Do not draw artwork for them
   unless they ask you to. If a drawing is missing, leave that slot out of the
   script so it stays Pac-Man's, and tell them which one is missing. If they
   replace the ghosts, ask whether they also have a "scared" drawing for when
   the bonus is eaten; without one, eating the bonus changes nothing.
2. Make the theme folder: `themes/<id>/theme.py`, with the drawings in
   `themes/<id>/sprites/`. The folder's name is the theme's id, so use
   the lowercase letters a to z, digits and dashes.
3. Write `theme.py` in the shape below.
4. Run `gitvizc --check themes/<id>/theme.py`. It prints mistakes as
   `file:line:column error: message`. Fix them and run it again until it prints
   `Valid theme`. A `note:` line is not a mistake, but read it: it usually
   means a sprite was declared and never used.
5. Run `gitvizc themes/<id>/theme.py` to write `theme.json` beside the script.
   Never edit `theme.json` by hand; change the script and compile again.
6. Draw a preview and check it (see Preview).

## The slots

| In Pac-Man | Setting | Takes |
| --- | --- | --- |
| the dots | `pellet` | a sprite name, or a list to mix |
| the cherry | `bonus` | `Bonus(...)`, or `None` for no bonus item |
| the blue boxes | `walls` | a sprite name, a list to mix, or `None` to draw nothing |
| the dark tiles the leader walks over | `floor` | same as `walls` |
| Pac-Man | `leader` | `Figure(...)` |
| the four ghosts | `followers` | a list of any number of `Figure(...)`; `[]` for none |

Which day gets what: a day with contributions holds a pellet, or now and then a
bonus. The routes are planned first, and an empty day that no figure walks is a
wall, except that large blocks of wall get a little floor. The other empty days
are floor. So the number of walls depends on the calendar and the formation; a
year with 180 empty days has roughly 90 walls. A pellet or bonus has no floor tile under it:
the page background shows around it and after it is eaten. For anyone who asks
for a floor or a road under the items, set `floor_under_items=True`, which draws
the floor there too.

Pac-Man's own settings, for when a request is relative to them ("twice as many
cherries"): the cherry's `rate` is 0.025 and it has no effect, there are four
ghosts, and `follower_spacing` is 4.

## The shape of a script

A script is one `theme = Theme(...)` and nothing else. `gitvizc` reads the
script without running it, so these are errors: variables, loops, functions,
f-strings, arithmetic, any import other than `from gitviz_dsl import ...`.
Write every value out in place, even when that repeats a line.

Everything is imported from `gitviz_dsl`: `Background`, `Bonus`, `Current`,
`Effect`, `Environment`, `Figure`, `Layout`, `Light`, `Pick`, `Sprite`, `Theme`.

```python
from gitviz_dsl import Bonus, Effect, Figure, Pick, Sprite, Theme

theme = Theme(
    name="Zombie Town",
    description="A survivor eats hotdogs through town with zombies close behind.",

    sprites=[
        Sprite("hotdog", file="sprites/hotdog.svg", scale=0.8),
        Sprite("medkit", file="sprites/medkit.svg"),

        Sprite("grass", file="sprites/grass.svg"),
        Sprite("bush", file="sprites/bush.svg"),
        Sprite("minivan", file="sprites/minivan.svg"),
        Sprite("wrecked-car", file="sprites/wrecked-car.svg"),

        # Each figure is drawn facing right; the left-facing one is its mirror.
        Sprite("survivor-right", file="sprites/survivor.svg"),
        Sprite("survivor-left", mirror="survivor-right"),
        Sprite("zombie-right", file="sprites/zombie.svg"),
        Sprite("zombie-left", mirror="zombie-right"),
        Sprite("zombie-scared-right", file="sprites/zombie-scared.svg"),
        Sprite("zombie-scared-left", mirror="zombie-scared-right"),
    ],

    # Mostly grass, some bushes, three minivans and exactly one wrecked car.
    walls=[
        Pick("grass", weight=7),
        Pick("bush", weight=3),
        Pick("minivan", count=3),
        Pick("wrecked-car", count=1),
    ],

    pellet="hotdog",

    # For 25 steps (2 seconds) after a medkit is eaten, the zombies are scared.
    bonus=Bonus("medkit", rate=0.03, effect=Effect(
        steps=25,
        swap={
            "zombie-right": "zombie-scared-right",
            "zombie-left": "zombie-scared-left",
        },
    )),

    leader=Figure(right="survivor-right", left="survivor-left"),
    followers=[
        Figure(right="zombie-right", left="zombie-left"),
        Figure(right="zombie-right", left="zombie-left"),
        Figure(right="zombie-right", left="zombie-left"),
    ],
)
```

This script does not set `floor`, so the floor stays Pac-Man's. It has three
followers because the author wanted three; any number works.

## Every setting

`Theme(...)`

| Setting | Meaning |
| --- | --- |
| `sprites` | List of `Sprite(...)`: every drawing the theme uses. |
| `pellet`, `walls`, `floor`, `bonus`, `leader`, `followers` | The slots above. |
| `name` | The title. Defaults to the folder's name. |
| `description`, `author`, `homepage` | Text about the theme. |
| `follower_spacing` | Whole number of steps between one figure and the next. |
| `formation` | What is drawn when nobody passes `--formation`: `"train"` for the leader and followers, `"single"` for the leader alone, `"split"` for all of them dropped on the chart, each eating its own share. For a theme with no followers at all, use `followers=[]`. |
| `background` | `Background(dark="#0d1117", light="#ffffff")`. A colour is `#rgb`, `#rrggbb` or a word like `black`. |
| `layout` | `Layout(cell_size=14, cell_gap=2, padding=20, step_duration=0.08)`. `step_duration` is seconds per step. |
| `floor_under_items` | `True` draws the floor under the pellets and the bonus too: a road with the items lying on it. |
| `environment` | `Environment(time="night")`. `"day"` changes nothing; `"dusk"` and `"night"` lay darkness over the whole chart. `color=` and `darkness=` (0 to 1) change the time's own. |

Every argument of `Background` and `Layout` is optional and the values shown are
the defaults, so `Layout(cell_size=20)` changes only the cell size.

`Sprite(name, ...)` takes exactly one of `file`, `svg`, `mirror`. A name is
the letters a to z, digits, `-` and `_`, starting and ending with a letter or
digit, whatever language the drawing's file is named in.

| Setting | Meaning |
| --- | --- |
| `file` | An `.svg` file, as a path from the theme folder: `"sprites/hotdog.svg"`. |
| `svg` | SVG markup typed in place, in a box `cell_size` wide (14 unless `layout` changes it) with (0,0) at the cell's top left. No `<svg>` wrapper. |
| `mirror` | The name of another sprite, drawn flipped left to right at the same size. |
| `scale` | Optional, default 1. `1` fills the cell; `0.75` leaves a margin, with the page background showing around it. Not allowed with `mirror`: put it on the mirrored sprite. |

`Pick(sprite, weight=..., count=...)` is one entry of a mix.

- `weight` is a share of the cells: weights 7 and 3 give about 70% and 30%.
- `count` is an exact number of cells, placed at random.
- Give one or neither, not both. A bare sprite name means weight 1.
- A mix needs at least one entry without `count`, to fill the remaining cells.
- If the counts add up to more cells than the calendar has, the extras are
  left out.

`Bonus(sprite, rate=0.025, effect=None)`: `rate` is the fraction of active
days that hold a bonus, from 0 to 1. The number of bonus items is active days
times `rate`, rounded down: 182 active days at 0.025 gives 4, and a low rate on
a quiet calendar gives none, so the effect never happens there.

`Effect(steps=..., swap={...})`: for `steps` steps after a bonus is eaten (by
the leader, or in split by any figure), a figure drawn with a sprite on the left of `swap` is drawn with the
one on the right. A step lasts `step_duration` seconds, 0.08 unless `layout`
changes it, so 3 seconds is about 38 steps (seconds / 0.08). Eating another
bonus while the effect is running starts the count again, so a high `rate`
with a long effect can leave the figures swapped for most of the animation.
The effect ends when the loop starts again.

`Figure(...)`: either one sprite for every direction, `Figure("blob")`, or a
sprite per direction, `Figure(right="dog-right", left="dog-left")`, with
optional `up=` and `down=`. The two can be combined: a direction that is not
given is drawn with the first sprite, so
`Figure("fish-front", right="fish-right", left="fish-left")` shows the front
view going up and down. With no first sprite, up is drawn as `right` and down
as `left`. `rotate=True` spins the drawing to face its heading. `up=Current` or
`down=Current` keeps whatever the figure shows when it turns that way (a zombie
walking left that turns up stays facing left); `Current` is only for `up=` and
`down=`, and is imported with the classes. A left profile can be its own file,
`Sprite("survivor-left", file="sprites/survivor-left.svg")`, instead of a
mirror.

`light=Light(reach=3, spread=45, color="#ffe9a8", flicker=0)` gives a figure a
light to carry: a beam `reach` cells long and `spread` degrees wide, pointing
where the figure is going, with a little glow round the figure. It shines
through the dark of `Environment(time="night")`. `spread=360` is a lantern, and
`flicker=0.3` dims the light by up to 30% on steps picked at random. For "a
torch at night" write `environment=Environment(time="night")` on the theme and
`light=Light(flicker=0.3)` on the leader.

The route moves one cell per step, and a figure faces the way it moves. It walks
back over eaten cells to reach the next contribution, and turns around at dead
ends. In a train the route keeps off where the followers will stand, so no two
figures meet; where it has no way round them, the followers that would meet
another are left out. That happens mostly on a small chart or a year with few
contributions, or with followers close together. A loop shorter than 25 steps
is slowed down: a figure then stays on each cell of its route for several
steps, and an effect still counts steps.

## Things that go wrong

- **Pac-Man's names are taken.** `wall`, `floor`, `dot`, `cherry`, `pacman`
  and `ghost` are Pac-Man's own sprites. You can refer to them
  (`leader=Figure("pacman", rotate=True)`), but name your own sprites something
  else: `zombie`, not `ghost`.
- **`ghost` needs a colour.** It only works on a figure, and the figure has to
  say `vars={"color": "#FF0000"}`. It cannot be a wall or a pellet. A `vars`
  value is a hex colour or a colour word; `rgb(...)` is refused.
- **Left-facing figures.** If the person drew a figure facing one way only,
  declare the other with `mirror=`.
- **`rotate=True` is for round things.** It turns a figure on its side when it
  goes up or down. For a person, an animal or a car, use `right=` and `left=`.
- **`swap` goes by sprite name.** A figure with `right=` and `left=` needs both
  names in `swap`. The left side must be a sprite some figure is drawn with;
  the compiler rejects one that is not.
- **Keeping Pac-Man's ghosts but scaring them.** The ghosts are drawn with
  `ghost`, and the bonus has to be written out in full, rate included, because
  setting `bonus` replaces all of it:
  `bonus=Bonus("cherry", rate=0.025, effect=Effect(steps=38, swap={"ghost": "scared-ghost"}))`.
- **`cell_size`.** Pac-Man's sprites are drawn for 14. Change `cell_size` only
  in a theme where nothing of Pac-Man's is drawn: every slot is set to your own
  sprite, or to `None` or `[]`. The compiler names any Pac-Man sprite still in
  use.
- **A typed-in collectible.** For a `pellet` or `bonus` given as `svg=`, put
  `{{children}}` inside the shape,
  `<circle cx="7" cy="7" r="3" fill="#7dd3fc">{{children}}</circle>`, so the
  renderer can attach the animation that makes it vanish when eaten. It also
  works without. For size: Pac-Man's dot is a circle of radius 3.5 at the
  centre of the 14-wide cell, (7, 7), and his cherry fills most of the cell.
- **Files.** Paths start at the theme folder and must stay inside it. Only
  `.svg`. Write a name as it is spelled on disk, capitals and accents included,
  with `/` between folders: GitHub runs the Action on Linux, where
  `Sprites/Hotdog.svg` is not `sprites/hotdog.svg`. A drawing should have a `viewBox`; it is scaled to fit the cell.
  A size in `%` on the `<svg>` tag does not count as one. A `transform` on that
  tag is left out, with a warning: put it on a `<g>` around the drawing.
- **Size.** `svg=` markup is written into every cell that shows it and may be
  at most 64 KB; anything bigger goes in a file. At most 500 sprites and 100
  followers. A value in `vars` or `series` is at most 200 characters.
- **Placeholders.** A `{{name}}` may not touch the name of a function:
  `rotate({{angle}})` is fine, `{{f}}(1)` is removed with a warning. One sprite
  may hold 200 of them. `children`, `keyTimes` and `dur` are taken: do not use
  them as var or series names. A sprite used for walls, floor, pellet or bonus
  may hold only `{{children}}`. Put a `{{var}}` on the shape itself, not inside a
  gradient: every figure shares the gradient's id. A `{{` that is not a
  placeholder, or that sits in a file, is an error: some web pages run what
  stands between `{{` and `}}`. So is one in the theme's `name`.
- **What the renderer removes from artwork.** It keeps drawing elements and the
  attributes SVG draws with, and drops everything else: scripts, links to
  outside addresses, event handlers, `data-*` and other attributes a page's
  scripts read, `<title>`, editor extras. Most removals are named in a warning when the
  preview is drawn; `<title>` and editor extras go without one.
  If a drawing loses its colours, look for a warning about a removed `<style>`
  block or rule; the list of what is allowed is in `docs/themes.md`. A
  `<style>` only works in a file, not in `svg=` markup.
- **Reading `theme.json`.** A slot set to `None` is simply missing there, and
  a slot the script left out shows Pac-Man's value. Check the preview instead.

## Preview

The renderer is `packages/cli/dist/cli.js` in the git-contrib-viz repository.
If that file does not exist yet, run `npm install && npm run build` there once.

```bash
node /path/to/git-contrib-viz/packages/cli/dist/cli.js --theme ./themes/<id> \
  --contributions calendar.json --out preview.svg
```

`--theme` takes any folder that holds a `theme.json`. `--contributions` takes a
saved calendar, so no GitHub token is needed. The file looks like this, with
one entry per week and seven days in each:

```json
{"weeks": [{"contributionDays": [{"contributionCount": 3}, {"contributionCount": 0}]}]}
```

To draw someone's real calendar instead, use `--user NAME --token "$GH_TOKEN"`.
Add `--formation single` to draw the leader alone and `--color-scheme light`
for light mode. Leave `--theme` off to draw Pac-Man on the same calendar, for
comparison.

What to check:

- The renderer prints a summary such as
  `Zombie Town (zombie-town) · train · 53×7 grid · 269 steps · 178 pellets, 4 bonus`.
  It confirms the formation, the number of bonus items and the length.
- Open `preview.svg` in a browser to watch it.
- Without a browser, read the file as text. Its `<defs>` holds one
  `<symbol id="<id>-<hash>-sprite-<name>">` per drawing file in use, and each
  place one is drawn is a `<use href="#<id>-<hash>-sprite-<name>">`, so a `count=` can be
  counted. Sections are labelled with comments (Walls, Floor, Collectibles,
  Followers, Leader). A Pac-Man sprite still in use shows up as his markup in
  those sections.
- A typed-in `svg=` sprite has no `<symbol>`; its markup is repeated in every
  cell that draws it. A `mirror=` sprite is a `<use>` of the original inside a
  `<g>` with `scale(-1,1)`.
- A figure with more than one drawing (a sprite per direction, or an effect)
  holds them all, and each has an `<animate attributeName="opacity">` list with
  one value per step: 1 when shown, 0 when hidden. To confirm an effect, find
  the swapped-in drawings' lists: taken together, their 1s should start where
  a figure eats a bonus (the leader, or in split any figure) and run for
  `steps` steps. The run is shorter where it reaches the end of the loop, and
  longer where another bonus is eaten before it ends.

## Where to look for more

- `gitviz-dsl/README.md`: the language.
- `gitviz-dsl/examples/zombie-town/` and `blue-dots/`: complete themes that
  start from Pac-Man.
- `gitviz-dsl/examples/pacman-at-night/`: night, a torch and a road under the
  dots, in three settings.
- `themes/example-shapes/theme.py`: a theme that replaces every slot, with
  typed-in drawings.
- `gitviz/lib/pacman/theme.py`: Pac-Man itself, including `series` and `vars`
  for drawings that change with direction or colour.
- `docs/themes.md`: the `theme.json` format and how artwork is cleaned.
