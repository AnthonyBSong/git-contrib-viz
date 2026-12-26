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
├─ upload.py         - the shop's upload step: check, compile, draw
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

- Use Python 3.10 or newer for scripts from strangers, 3.13 if you can. On
  Python 3.9 a script built to nest expressions hundreds of thousands deep can
  crash the interpreter. No code runs, but there is no error message either.
  The shop's upload step will not run on 3.9.
- The compiler does not look inside artwork. Cleaning SVG files and `svg=`
  markup is the renderer's job, described in
  [docs/themes.md](../docs/themes.md#what-happens-to-your-artwork). The renderer
  also refuses a sprite file that is a link to somewhere outside the theme folder.
  The one thing the checker reads in `svg=` markup is its `{{placeholders}}`,
  with comments cut out and `&#123;` read as the brace it stands for, the way
  the renderer reads them. Any other `{{` is refused, there and in the theme's
  `name`: some web pages run what stands between `{{` and `}}`.

## The shop's upload step

A theme is shared through the shop as its `theme.py` and the SVG drawings it
names. People download it and use it at once, so the shop compiles the script
when it is uploaded:

```bash
python3 gitviz/upload.py uploads/zombie-town   # prints "accepted: theme.json written" or "refused"
```

The step:

1. **Tidies the folder.** It makes every folder and file in it readable, so
   that nothing is passed over. When the upload is a single folder with
   `theme.py` in it, as zipping the theme folder itself makes it (Finder's
   Compress, Windows' Send to, or GitHub's Download ZIP of a repository that
   holds only the theme), what that folder holds is moved up. It deletes what a Mac or Windows computer adds to a folder or a
   zip of one (`.DS_Store`, `__MACOSX`, `._` files, `Thumbs.db`,
   `desktop.ini`, and the `:Zone.Identifier` notes Windows keeps), and
   anything called `theme.json` that came with the upload. Each of these gets
   a note.
2. **Checks the files.** Only `theme.py` (in the top folder, spelled that way)
   and `.svg` files are allowed. It refuses links, hard links and special
   files, a drawing over 4 MB, more than 500 drawings, more than 8 MB of
   drawings in all, or more than 2,000 files and folders. A name has to be one
   that a Mac, a Windows computer and Linux can all make, and that shows as it
   is: no control characters and nothing that does not show (a zero-width
   space, a joiner, a selector, a right-to-left mark, a hair space, a
   private-use character, the letters hidden in a flag). That leaves out the
   emoji made with a joiner or a selector, the flags of England, Scotland and
   Wales, and words typed with a joiner or a zero-width space, as in Persian
   or Thai: where such a character is needed and where it hides text is a long
   rule, and a file can have another name. Nothing that shows as nothing (only
   spaces), no character newer than the shop's Python knows,
   none of `< > : " | ? * \`, no space at the start, no dot or space at the end, not a name Windows
   keeps for itself like `aux` or `con`, at most 255 bytes, at most 200
   characters counted from the top folder, and no two names that differ only in
   capitals, accents or a kind of space, which a Mac or Windows computer takes
   for one name or which look like one, or in a letter drawn as others, like
   the Roman numeral `ⅿ`. Nothing may look like `theme.json`,
   which the shop writes. (Letters from two alphabets that look alike, as
   in Latin `bush.svg` and Cyrillic `buѕһ.svg`, are two names.) A `.git` folder
   is refused too, at any depth, and any name git cannot keep, like `.GIT`. So
   is any file or folder whose name starts with a dot, like `.gitignore` or
   `.bush.svg`, which Finder hides: it would come along unseen. The message
   says how to see it. A licence or notes go in a comment at the top of `theme.py`.
3. **Compiles `theme.py`** into `theme.json`, as `./gitvizc` does. The script
   is read, never run, and may not hold a character that turns text round
   or moves it in a terminal, or that shows nothing where nothing needs it (a
   tab is fine). Unlike a file's name, the script's text can hold a joiner or
   selector right where the letter or emoji that uses it needs it: a joiner
   after a letter of Persian, Arabic, Syriac, NKo, Mongolian, Sinhala or
   another alphabet whose letters join (marks on the letter may come between),
   after or before a virama on a letter, or after an emoji; an emoji selector
   after an emoji, a kanji's selector after a kanji, a Mongolian one after a
   Mongolian letter; a zero-width space between two characters that show, one
   of them Thai, Lao, Khmer or Burmese, whose keyboards type it between words.
   The flags of England, Scotland and Wales are fine too. Anywhere else, or in
   a run, such a character could carry hidden text. (Each kanji or emoji can
   still carry one selector, which only Unicode's list of registered sequences
   could tell from a real one.) A sprite's file has to be named as it is spelled on disk,
   capitals and accents included, since GitHub runs the Action on Linux, and
   from the theme folder down, without `..`.
4. **Draws the theme** in each formation from a copy of the folder, with the
   renderer from `packages/` (run `npm run build` first; Node is needed). It
   draws on three made-up calendars: a mixed year, a year with no quiet days
   and a year with one busy day. Each drawing has to stay under 10 MB. The
   renderer's own limit is 32 MB. It draws every pose a figure has, whatever
   its route, and every drawing a mix of walls, floor or collectibles can deal,
   whichever it dealt. The theme is also drawn with every cell of a mix given
   the pick the renderer writes largest, since counts and weights can be set
   so that a year with more cells than the made-up ones gets the largest in
   all the rest. (A large drawing used only in a few cells is best put in a
   file, which the chart carries once.) So a
   drawing grows only with the walls and the route, and a real
   calendar can make a larger drawing than any made-up one (in a search for
   the worst, at most 1.7 times the walls, or the route): held to a third of
   the limit, a theme draws on every calendar. A theme whose `series` give the
   four headings different values is also drawn once for each heading, as if
   its figures headed that way on every step, since a real calendar can head
   one way more often than the made-up ones do. All the drawings together get two minutes. This is
   where the drawings are cleaned and checked, so a theme that would fail in
   someone's Action fails here instead. What the renderer removed from a
   drawing is printed as `warning:` lines, for the uploader to read.
   `theme.json` is written into the folder only after all of that.

The step needs Python 3.10 or newer. Run it with the newest Python there is:
a name with a character newer than its Python knows, like a new emoji, is
refused.

It exits with:

- `0` when the upload is accepted;
- `1` when it is refused, with messages for the uploader that name only their
  own files;
- `2` when the shop called it wrongly, with Python older than 3.10 or with a
  folder name that is not a theme id. The folder's name becomes the theme's
  id, so the shop names the folder before running the step: the letters a to z,
  digits, `.`, `-` and `_`, starting with a letter or digit, at most 64 characters,
  such as `zombie-town`. The folder is left as it was;
- `3` when the upload could not be checked on this machine (no Node, a full
  disk): try again later, from the upload as it came, since the folder may be
  half tidied.

Act on the exit code, not on whether a `theme.json` is there: only `0` leaves
one the shop wrote, and any other code can leave one that came with the upload.
Throw a refused folder away whole. Someone who downloads an accepted folder points the
Action's `theme:` input, or `git-viz --theme`, at it.

Unpacking an uploaded zip is the shop's job:

- Read the names as UTF-8 when the zip says they are, or when they read as
  UTF-8. A Mac's Finder writes UTF-8 without saying so; read another way, a
  drawing called `café.svg` arrives with another name and cannot be found. A
  zip whose names are in neither, as Windows makes in some languages, is
  better refused, telling the uploader to name the drawings with plain letters
  or to zip with 7-Zip.
- Read `\` in a name as `/`, as `unzip` does: Windows PowerShell writes it
  between folders.
- Refuse names longer than 200 characters, the step's own limit, so that
  nothing is unpacked deeper than a computer can open.
- Unpack with Python's `zipfile` (`metadata_encoding="utf-8"` when the names
  read as UTF-8), or with Info-ZIP's `unzip` on Linux, which restore names (and,
  for `unzip`, modes) only. The `unzip` that comes with macOS skips UTF-8 names
  from Windows zips, and `tar` on a Mac turns names into another Unicode form,
  which the compiler then refuses. A Mac's `ditto` and Archive Utility also
  restore the access lists a zip can carry in `__MACOSX`, and one of those can
  keep the step from deleting or reading a file.

The uploaded drawings themselves are not changed: the renderer cleans them each
time it draws. So the shop should show a theme through a chart it drew, and
serve the uploaded files only as downloads, never as pages or images on its own
site.

## Tests

```bash
python3 gitviz/tests/run_tests.py            # also run by npm test
python3 gitviz/tests/run_tests.py --update   # rewrite the expected outputs
python3 gitviz/tests/upload_tests.py           # the upload step; also run by npm test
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
