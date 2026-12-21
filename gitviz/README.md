# gitviz

The theme compiler. It reads a theme script written in
[`gitviz-dsl`](../gitviz-dsl/README.md) and writes the `theme.json` that the
renderer in `packages/` loads. It is plain Python with no dependencies, and runs
on Python 3.9 or newer.

```text
gitviz/
├─ compiler/
│  ├─ parser.py      - script text → nodes (reads the script, never runs it)
│  ├─ checker.py     - nodes → mistakes, each with its line
│  ├─ lowering.py    - nodes + Pac-Man → manifest
│  ├─ emitter.py     - manifest → theme.json text
│  ├─ errors.py      - CompilerError, the one error type
│  └─ main.py        - the driver behind ./gitvizc
├─ lib/
│  └─ pacman/        - Pac-Man as a theme script: what every theme starts from
└─ tests/            - one script per case, with its expected output beside it
```

## Usage

```bash
./gitvizc themes/zombie-town/theme.py           # writes themes/zombie-town/theme.json
./gitvizc --check themes/zombie-town/theme.py   # report mistakes; write nothing
./gitvizc --parse themes/zombie-town/theme.py   # print what the parser read
./gitvizc --print themes/zombie-town/theme.py   # print theme.json; write nothing
```

`gitvizc` can be run from any folder, on a theme folder anywhere. Mistakes are
printed as `file:line:column error: message`:

```text
themes/zombie-town/theme.py:31:12 error: pellet: there is no sprite called "hotdgo". Did you mean "hotdog"? Sprites you can use: hotdog, grass, bush, wall, floor, dot, cherry, pacman, ghost
```

## Pipeline

```text
theme.py ─parser─▶ nodes ─check─▶ nodes ─lowering─▶ manifest ─check_manifest─▶ manifest ─emitter─▶ theme.json
                                              ▲
                        lib/pacman/theme.py ──┘  (compiled the same way, first)
```

**parser.py** uses Python's `ast` module to read the script without running it.
Only `theme = Theme(...)` built from the node classes and plain values is
accepted, so a script cannot open a file or import anything. Each node records
where it and each of its settings were written. The parser stops at the first
thing that does not fit the shape.

**checker.py** has two parts. `check` walks the nodes and reports every mistake
it finds together: a sprite name that does not exist, a file that is missing,
a value of the wrong kind. Messages name the thing and suggest the closest real
name. A mistake is reported at the line its setting starts on.

**lowering.py** builds the manifest. Each setting the script left out is taken
from Pac-Man; each one it set is converted to the manifest's form. Then every
sprite the finished theme does not draw is dropped, Pac-Man's included.

`check_manifest`, the checker's second part, runs on the result. It holds the
rules that depend on what ends up drawn once Pac-Man's parts are filled in:

- A `{{placeholder}}` in a sprite's markup has to be filled by the figure that
  draws it. Pac-Man's `ghost` needs `vars={"color": ...}`, and cannot be used
  for a wall.
- The left side of an effect's `swap` has to be a sprite some figure is drawn
  with, or the swap would do nothing.
- A theme that changes `cell_size` cannot keep any of Pac-Man's sprites, since
  they are drawn for a 14-unit cell.

**emitter.py** writes the manifest as JSON.

## Pac-Man is the base

`lib/pacman/theme.py` is Pac-Man written in the same language as any other
theme. The compiler compiles it first and hands the result to the lowering
stage as the thing to start from. Two things follow from that:

- A script cannot name a sprite `wall`, `floor`, `dot`, `cherry`, `pacman` or
  `ghost`. Those are Pac-Man's, and a theme may still be using them.
- `lib/pacman/theme.json` has to draw exactly what the renderer's built-in
  `pacman` theme draws. `scripts/test.js` compares the two.

## Compiling a script you did not write

The compiler never runs a script, so a script cannot execute code. It also
never opens a sprite file; it only checks that each one exists inside the theme
folder. The one file it writes is `theme.json` in the script's folder, replacing
whatever is there.

The compiler holds a script to the renderer's limits: 500 sprites counting the
Pac-Man ones still in use, 100 followers, names and the folder's name up to 64
characters, `svg=` markup up to 64 KB, values in `vars` and `series` up to 200
characters, 8 mirrors of a mirror in a row, `scale` up to 100, and sizes, gaps,
spacing and weights up to 10000. It reports the first 100 errors of a script.
A script is at most 256 KB, and a `file=` path 1024 characters.
The renderer has the last word: it measures `svg=` markup after cleaning it,
when its ids have grown longer, and it caps the finished drawing at 32 MB.
Both allow 200 placeholders in one sprite and keep the names `children`,
`keyTimes` and `dur` for the renderer.

Two limits to know about:

- Use Python 3.13 or newer for scripts from strangers. On Python 3.9 a script
  built to nest expressions hundreds of thousands deep can crash the
  interpreter. No code runs, but there is no error message either.
- The compiler does not look inside artwork. Cleaning SVG files and `svg=`
  markup is the renderer's job, described in
  [docs/themes.md](../docs/themes.md#what-happens-to-your-artwork). The renderer
  also refuses a sprite file that is a link to somewhere outside the theme folder.
  The one thing the checker reads in `svg=` markup is its `{{placeholders}}`,
  with comments cut out and `&#123;` read as the brace it stands for, the way
  the renderer reads them. Any other `{{` is refused, there and in the theme's
  `name`: some web pages run what stands between `{{` and `}}`.

## Tests

```bash
python3 gitviz/tests/run_tests.py            # also run by npm test
python3 gitviz/tests/run_tests.py --update   # rewrite the expected outputs
```

Each test is a theme script with the output it should produce saved beside it.

| Test | Stage | Expected output |
| --- | --- | --- |
| `tests/parsetests/x.py` | parser | `x.parsedsol`: the tree, or the error |
| `tests/checktests/x.py` | both checks | `x.checkedsol`: `Valid theme`, or the errors |
| `tests/checktests/x/theme.py` | both checks | `x/theme.checkedsol`, for a test where the folder's name matters |
| the shipped themes | whole compiler | the `theme.json` beside each `theme.py` |

The shipped themes are `lib/pacman`, everything in `themes/`, and the examples
in `gitviz-dsl/examples/`. If one of their `theme.json` files is out of date
with its script, the test fails.

To add a test, write a script in the folder for its stage, run with `--update`,
and read the new expected output before keeping it.
