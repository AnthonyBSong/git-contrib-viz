# git-contrib-viz
[![GitHub Workflow Status](https://img.shields.io/github/actions/workflow/status/AnthonyBSong/git-contrib-viz/main.yml?label=action&style=flat-square)](https://github.com/AnthonyBSong/git-contrib-viz/actions/)
[![GitHub release](https://img.shields.io/github/release/AnthonyBSong/git-contrib-viz.svg?style=flat-square)](https://github.com/AnthonyBSong/git-contrib-viz/releases/latest)
[![GitHub marketplace](https://img.shields.io/badge/marketplace-git--contrib--viz-blue?logo=github&style=flat-square)](https://github.com/marketplace/actions/git-contrib-viz)

![Pac-Man contributions](https://raw.githubusercontent.com/AnthonyBSong/git-contrib-viz/output/pacman.svg)

Turns your GitHub contribution chart into an animated SVG you can embed in any
profile README. Pac-Man eating dots with ghosts in tow is the default — and it is
just one **theme**. Pick another, or bring your own artwork.

![Pac-Man and the dogs on the same contribution calendar](docs/images/pacman-and-dogs.gif)

The same year of contributions in two themes, each a short theme script:
[Pac-Man](gitviz-dsl/examples/pacman/theme.py) on the left, and on the right
[four dogs](gitviz-dsl/examples/dogs/theme.py) who share out a grassy yard, each
collecting the bones on its own patch. Those dogs are the example script, not the
built-in `dogs` theme: draw them with `--theme gitviz-dsl/examples/dogs`, or copy
that folder to `themes/dogs` in your profile repository and set the Action's
`theme: dogs` (a folder anywhere else needs its path, like `theme: ./dogs`).

![At night, a survivor with a torch and four zombies on the same contribution calendar](docs/images/apocalypse.gif)

The same year once more, as an [apocalypse](apocalypse-theme/theme.py): at night, a
survivor with a torch gathers hot dogs along the road through a dead town, four zombies
close behind. Draw it with `--theme ./apocalypse-theme`. The night and the torch are
two settings in the theme script: `environment=Environment(time="night")` on the
theme and `light=Light(...)` on the survivor.

And the SVG itself, as the Action writes it:

![The apocalypse theme as an animated SVG](docs/images/apocalypse.svg)

## How it works

1. A GitHub Action fetches your contribution calendar via the GraphQL API.
2. Active days become collectibles on a 53×7 grid. A theme decides what a
   collectible looks like, and whether a rare bonus one exists at all.
3. The route comes first, planned on open ground one cell at a time: from where
   it stands, the figure goes to the nearest contribution it has not eaten yet,
   until all are eaten, and then walks home. In a train it also keeps off the
   cells where its followers will stand, where it has another way. Then the
   inactive days no figure walks become maze walls. Nothing ever jumps, walks
   through a wall, or runs into another figure.
4. An animated SVG is generated: the theme's leader moves along the route eating
   everything on it, alone or with followers trailing behind. Or every figure is
   dropped on the chart and eats its own share.
5. The SVG is pushed to the `output` branch and served via raw.githubusercontent.com.

## Themes and formations

Two knobs, both available to the Action and the CLI:

| `theme` | |
| --- | --- |
| `pacman` *(default)* | Pac-Man eats dots and cherries. |
| `dogs` | Dogs work through a yard of biscuits. No cherries. |
| a directory path | Your own artwork — see [docs/themes.md](docs/themes.md). |

| `formation` | |
| --- | --- |
| `single` | One figure walks the path eating everything on it. |
| `train` | The figure is followed by the theme's others, each trailing a few steps behind — Pac-Man's ghosts, or the rest of the pack. They never meet: where the route leaves no way round them, the ones that would are left out. That happens mostly on a small chart or a year with few contributions, or with followers close together. |
| `split` | The figure and the theme's others are dropped on the chart at random, and each eats the contributions nearest to it. Each has its own part of the chart, so they never meet. One that is done stands still until the loop starts again. The same calendar always drops them in the same places. |

Leave `formation` empty and each theme picks its own default: Pac-Man brings the
ghosts, the built-in dogs send one dog, and the dogs example sends all four,
each to its own patch. In every formation a loop shorter than 25 steps (two
seconds at the usual speed) is slowed down, so that a quiet year does not flicker.

## Usage Guide

Add this to a workflow in your `YOUR_USERNAME/YOUR_USERNAME` profile repository:

```yaml
- uses: AnthonyBSong/git-contrib-viz@main
  with:
    github_user_name: ${{ github.repository_owner }}
    github_token: ${{ secrets.GITHUB_TOKEN }}
```

### 1. Create `.github/workflows/contributions.yml`:

```yaml
name: Generate contribution animation

on:
  schedule:
    - cron: "0 0 * * *"   # runs daily at midnight UTC
  workflow_dispatch:

jobs:
  generate:
    runs-on: ubuntu-latest
    permissions:
      contents: write

    steps:
      - uses: actions/checkout@v4

      - uses: AnthonyBSong/git-contrib-viz@main
        with:
          github_user_name: ${{ github.repository_owner }}
          github_token: ${{ secrets.GITHUB_TOKEN }}
          svg_out_path: dist/pacman.svg
          # theme: dogs         # pacman (default), dogs, or a folder in ./themes
          # formation: single   # single, train or split

      - name: Push SVG to output branch
        run: |
          cd dist
          git init -b output
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add pacman.svg
          git commit -m "chore: update pacman animation [skip ci]"
          git push -f "https://x-access-token:${{ secrets.GITHUB_TOKEN }}@github.com/${{ github.repository }}.git" output:output
```

### 2. Add the embed to your profile README

```md
![Pac-Man contributions](https://raw.githubusercontent.com/YOUR_USERNAME/YOUR_USERNAME/output/pacman.svg)
```

### 3. Trigger it

Run **Actions → Generate contribution animation → Run workflow** once to generate the first SVG. It will update automatically every day after that.

### Action inputs

| Input | Default | Description |
|-------|---------|-------------|
| `github_user_name` | repository owner | Whose calendar to draw |
| `github_token` | `github.token` | Token for the GraphQL API |
| `svg_out_path` | `dist/pacman.svg` | Where to write the SVG |
| `color_scheme` | `dark` | `dark` or `light` background |
| `theme` | `pacman` | Built-in id, the id of a folder in `./themes`, or a path to a directory containing `theme.json` |
| `formation` | *(theme's own)* | `single`, `train` or `split` |

Outputs: `svg_path`, `theme`, `formation`.

## CLI

The command is `git-viz`. From a clone, `npm link` puts it on your PATH — or run
`node packages/cli/dist/cli.js` directly.

```bash
npm install && npm run build
npm link --workspace packages/cli    # optional: installs the `git-viz` command

git-viz --user YOUR_NAME --token "$GH_TOKEN" --theme dogs
```

```
  -u, --user <login>        GitHub username to draw (env: USERNAME)
  -t, --token <token>       GitHub API token (env: GH_TOKEN)
  -o, --out <path>          Where to write the SVG (default: dist/pacman.svg)
      --theme <id|dir>      Skin to use, or a directory containing theme.json
  -f, --formation <mode>    single (one figure), train (figures following) or split (each eats its own share)
  -c, --color-scheme <mode> dark or light
      --theme-path <dir>    Extra directory to search for installed themes
      --contributions <file> Read the calendar from a JSON file instead of the API
      --list-themes         List the available themes and exit
  -q, --quiet               Only report errors
  -h, --help                Show help
```

`--contributions` takes a saved calendar and skips the API entirely, which is the
quick way to iterate on a theme without a token:

```bash
git-viz --contributions calendar.json \
  --theme ./themes/example-shapes --formation train --out preview.svg
```

## Bringing your own artwork

The short way is a theme script: a small Python file that says what replaces each
part of Pac-Man, compiled to `theme.json` with `./gitvizc`. Whatever the script
leaves out stays Pac-Man's.

```python
theme = Theme(
    name="Zombie Town",
    sprites=[
        Sprite("hotdog", file="sprites/hotdog.svg"),
        Sprite("grass", file="sprites/grass.svg"),
        Sprite("wrecked-car", file="sprites/wrecked-car.svg"),
    ],
    pellet="hotdog",
    walls=["grass", Pick("wrecked-car", count=1)],
)
```

```bash
./gitvizc themes/zombie-town/theme.py     # writes themes/zombie-town/theme.json
```

[gitviz-dsl/README.md](gitviz-dsl/README.md) describes the language, with its
settings for a road under the items, the time of day and the lights figures
carry. If you work
with a coding agent, `.claude/skills/gitviz-theme/` teaches it to write the script.
The rest of this section is the `theme.json` format the script compiles to, which
you can also write by hand.

A theme is a directory with a `theme.json` manifest and some SVG files — no code.
[docs/themes.md](docs/themes.md) is the full format; `themes/example-shapes/` is a
complete theme built from inline markup that you can copy as a starting point.

The short version: name your artwork in `sprites`, say what is eaten in
`collectibles`, and describe who walks the path in `figures`.

```jsonc
{
  "schemaVersion": 1,
  "id": "my-theme",
  "name": "My Theme",
  "sprites": {
    "hero_right": { "file": "sprites/hero_right.svg" },
    "hero_left":  { "from": "hero_right", "flipX": true },
    "snack":      { "file": "sprites/snack.svg", "scale": 0.75 }
  },
  "collectibles": { "pellet": "snack" },
  "figures": {
    "leader": {
      "sprites": { "right": "hero_right", "up": "hero_right",
                   "left": "hero_left",  "down": "hero_left" }
    }
  }
}
```

```bash
git-viz --theme ./my-theme --contributions calendar.json
```

Every kind of cell can be a mix rather than one sprite — mostly grass, some bushes,
and exactly one wrecked car:

```jsonc
"terrain": {
  "wall": [
    { "sprite": "grass", "weight": 7 },
    { "sprite": "bush",  "weight": 3 },
    { "sprite": "wreck", "count": 1 }
  ]
}
```

The same works for the floor, the pellets and the bonus item — see
[Mixing sprites](docs/themes.md#mixing-sprites).

Artwork is loaded as untrusted input: scripts, event handlers and external
references are stripped, ids are namespaced per sprite, and files must stay inside
the theme directory. Large artwork is emitted once as a `<symbol>` and referenced
per cell, so a detailed drawing costs its bytes once. See
[docs/themes.md](docs/themes.md) for the details and the warnings you may see.

Theme resolution order: an explicit directory path, then `./themes` and any
`--theme-path` / `GIT_VIZ_THEME_PATH` directory, then the built-in ids. This is
the seam a theme marketplace plugs into — installing a theme will mean dropping its
directory on that search path, with no change to the renderer, the CLI or the Action.
A theme on the search path is found by its folder's name, so the folder is named
after the theme's `id`; `--list-themes` warns about one whose `theme.json` says another.

Since the search path includes `./themes` in the working directory, a theme committed
to your own profile repository works in the Action with no extra wiring:

```yaml
      - uses: actions/checkout@v4          # your repo, containing themes/my-theme/
      - uses: AnthonyBSong/git-contrib-viz@main
        with:
          theme: my-theme
```

### A note on size

Detailed artwork makes a large SVG. The dogs' hand-traced sprites are ~60 KB each,
so `--theme dogs --formation single` produces ~180 KB and `--formation train` about
375 KB. Pac-Man's sprites are hand-written primitives and cost almost nothing.
Anything over 512 KB of artwork earns a warning.

## Project structure

```
action.yml                          — GitHub Action definition
dist/index.js                       — Bundled action entry point (auto-built)
docs/themes.md                      — Theme manifest format
themes/example-shapes/              — Reference theme, inline markup only
scripts/test.js                     — Test suite (npm test)
gitvizc                             — Theme compiler: theme.py in, theme.json out
gitviz-dsl/                         — The Python language theme scripts are written in
gitviz/                             — The compiler behind gitvizc, and Pac-Man as a theme script
.claude/skills/gitviz-theme/        — Agent skill for writing a theme script
.github/workflows/
  main.yml                          — Self-test on AnthonyBSong's contributions
  build.yml                         — Tests and rebuilds dist/ on changes
packages/
  github-contributions/             — GraphQL API client
  theme/                            — Manifest format, sprite resolution, registry
  grid/                             — Grid builder + the routes through it
  svg-creator/                      — Positions and animates a theme's sprites
  generator/                        — Pipeline shared by the CLI and the Action
  cli/                              — Command-line front-end
  action/                           — GitHub Action front-end
assets/
  pacman-kit/                       — Pac-Man reference artwork
  doggie-kit/                       — Dog and biscuit artwork (used by the dogs theme)
```

The split that matters: `grid` decides *what kind* of thing is in each cell,
`theme` decides what that looks like, and `svg-creator` owns timing and geometry
without knowing about either Pac-Man or dogs. Adding a skin is a manifest, not a
code change.

## Local development

```bash
npm install
npm run build
npm test

# generate without a token, using a saved calendar
git-viz --contributions calendar.json --out dist/pacman.svg
open dist/pacman.svg
```

Inspired by [Platane/snk](https://github.com/Platane/snk), reimagined with maze-path
traversal, a themeable sprite layer, and whatever artwork you want walking it.
