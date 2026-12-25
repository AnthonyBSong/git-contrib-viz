#!/usr/bin/env python3
"""The shop's upload step: python3 gitviz/shop.py path/to/uploaded-folder

An upload is a theme script, theme.py, and the SVG drawings it names. This step
turns it into a theme folder that anyone can download and use at once:

1. It makes every folder and file readable, moves the theme up when the upload
   is the theme folder itself, and deletes what a Mac or Windows computer adds
   to a folder (.DS_Store, __MACOSX, Thumbs.db and the like) and a theme.json
   that came with the upload.
2. It looks at every other file. Only theme.py and .svg files are allowed, with
   no links, within the renderer's size limits, with names that a Mac and a
   Windows computer can both make and keep apart.
3. It compiles theme.py into theme.json, as ./gitvizc does. The script is read,
   never run.
4. It draws the theme in each formation on three made-up calendars, with the
   same renderer the Action uses, and holds each drawing to 10 MB. That is
   where the drawings are cleaned and checked, so a theme that would fail for
   the people who download it fails here instead. theme.json is written into
   the folder only after that.

It prints what it found, and exits with
  0  accepted: theme.json is written;
  1  refused: the upload has to change;
  2  the shop called it wrongly: with a folder name that is not a theme id, or
     with a Python older than 3.10. The folder is left as it was;
  3  the shop could not check the upload (no Node, a full disk): try again
     later, from the upload as it came, since the folder may be half tidied.
Act on the exit code, not on whether a theme.json is there: only 0 leaves one the shop wrote. The folder's name
is the theme's id, so the shop names the folder before this runs.
"""

import errno
import json
import os
from datetime import date, timedelta
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from gitviz.compiler.checker import ID_PATTERN, INVISIBLE, LONGEST_NAME, UNSEEN, called, hidden_at  # noqa: E402
from gitviz.compiler.main import OUTPUT_NAME, compile_script, printable  # noqa: E402

SCRIPT_NAME = "theme.py"
CLI = ROOT / "packages" / "cli" / "dist" / "cli.js"

# The renderer's limits on drawings, applied to everything uploaded.
LARGEST_DRAWING = 4 * 1024 * 1024
LARGEST_UPLOAD = 8 * 1024 * 1024
MOST_DRAWINGS = 500
# The renderer stops at 32 MB. Every pose a figure has is drawn whatever its route, and every drawing a mix can deal
# whichever it dealt. The theme is drawn once for each way a figure can head, as if it headed that way on every step,
# and once with every cell of a mix given the pick the renderer writes largest. So what a drawing can grow to
# depends on the walls and the route's length alone, and a search for the worst calendar found at most 1.7 times the
# walls, or the route, that the made-up calendars give. Drawings held to a third of the limit here stay under it.
LARGEST_CHART = 10 * 1024 * 1024
# A theme the renderer accepts draws in well under a second, so all the drawings together get this long.
LONGEST_CHECK = 120
MOST_PROBLEMS = 20
# Files and folders that are kept: a theme with every drawing in a folder of its own stays well under. Everything
# the walk looks at, what it deletes too, has a larger limit. A folder that is deleted is deleted whole, unlooked at.
MOST_ENTRIES = 2000
MOST_SEEN = 10000
# A name counted from the top folder: deep folders and long names make paths some computers cannot open.
LONGEST_PATH = 200

# What a Mac or Windows computer adds to a folder, or to a zip of one. Nobody draws them, and nobody sees them.
JUNK_FILES = {".DS_Store", "Thumbs.db", "desktop.ini", "Icon\r"}
JUNK_FOLDER = "__MACOSX"
# Files people add when they share something. What they say can go in a comment at the top of theme.py.
NOTES = {"license", "licence", "readme", "copying", "notice", "credits", "authors"}
# How to see a file whose name starts with a dot, which a Mac hides.
HIDDEN_HOW = "Finder shows such files after you press Command-Shift-."
# What the renderer says when this machine, not the theme, stops it: a full disk, too many open files.
SYSTEM_ERRORS = ("ENOSPC", "EDQUOT", "EIO", "EMFILE", "ENFILE", "EROFS")
# Names Windows keeps for devices, with or without an extension: aux.svg cannot be made there.
WINDOWS_DEVICES = {"con", "prn", "aux", "nul", "conin$", "conout$", *(port + n for port in ("com", "lpt") for n in "0123456789¹²³")}


def accept(folder):
    """Runs the upload step on a folder. Returns (accepted, messages).

    Raises OSError when the upload cannot be checked here. The folder holds a theme.json the shop wrote only when
    the upload is accepted: the theme is drawn from a copy, and theme.json is written into the upload last.
    """
    folder = Path(folder)
    if folder.is_symlink() or not folder.is_dir():
        return False, [f"{folder.name} is not a folder"]
    folder = folder.resolve()  # so that "." and "sprites/.." have the folder's own name

    # The folder is the shop's own copy of the upload. Whatever its modes say, every part of it is read and checked.
    os.chmod(folder, 0o755)
    notes = []
    output = folder / OUTPUT_NAME
    try:
        removed = 0
        for name in os.listdir(folder):  # first, so that a zipped theme folder is the one thing left
            if is_junk(name):
                remove(folder / name)
                removed += 1
        lifted = lift(folder)
        if lifted:
            notes.append(f"the upload was one folder, {shown(lifted)}/, with {SCRIPT_NAME} in it: what it held was moved up")
        if os.path.lexists(output):
            notes.append(f"the {OUTPUT_NAME} that came with the upload was replaced by one compiled from {SCRIPT_NAME}")
        remove(output)
        problems, deleted = look_at_files(folder)
    except (OSError, RecursionError) as error:
        # Folders nested past what this computer can name, in a folder that is deleted without being looked at; or,
        # before Python 3.12, which walks and deletes folders one call per level, past what Python can call.
        if isinstance(error, OSError) and error.errno != errno.ENAMETOOLONG:
            raise
        return False, [f"the upload has folders nested so deep that they cannot be opened: keep names under {LONGEST_PATH} characters, counted from the top folder"]
    if removed + deleted:
        notes.insert(0, "deleted what a Mac or Windows computer adds to folders (.DS_Store, __MACOSX, Thumbs.db and the like)")
    if problems:
        return False, problems

    text, errors, compiled = compile_script(folder / SCRIPT_NAME)
    if errors:
        return False, [shown(f"{SCRIPT_NAME}:{e.line}:{e.column} error: {e.message}" if e.line else f"{SCRIPT_NAME}: error: {e.message}")
                       for e in errors]
    problem, warnings = draw(folder, text)
    if problem:
        return False, problem.split("\n")
    output.write_text(text, encoding="utf-8")
    return True, [f"note: {note}" for note in notes + compiled] + warnings


def remove(path):
    """Deletes what is at path, whatever it is and whatever its modes say. A link is removed, not what it leads to."""
    if path.is_dir() and not path.is_symlink():
        os.chmod(path, 0o755)
        for top, folders, files in os.walk(path):
            for entry in folders:
                inner = os.path.join(top, entry)
                if not os.path.islink(inner):
                    os.chmod(inner, 0o755)  # before os.walk goes in, and so that it can be emptied
        shutil.rmtree(path)
    elif os.path.lexists(path):
        path.unlink()


def is_junk(entry):
    """What a Mac or Windows computer adds to a folder. ._name is a Mac's note about name, and name:Zone.Identifier
    is the note Windows keeps about a download, which comes along when it is copied into Linux on Windows."""
    return entry == JUNK_FOLDER or entry in JUNK_FILES or entry.startswith("._") or entry.endswith(":Zone.Identifier")


def lift(folder):
    """When the upload is one folder with theme.py in it, as zipping a theme folder makes it, moves what it holds up.

    Returns that folder's name, or None.
    """
    names = os.listdir(folder)
    if len(names) != 1:
        return None
    inner = folder / names[0]
    if inner.is_symlink() or not inner.is_dir():
        return None
    os.chmod(inner, 0o755)
    script = inner / SCRIPT_NAME
    if script.is_symlink() or not script.is_file():
        return None
    held = os.listdir(inner)
    # Moved aside first, since it may hold something with its own name, and under a name it does not hold.
    taken = {name.casefold() for name in held}
    number = 0
    while f"-lifted{number}" in taken:
        number += 1
    aside = folder / f"-lifted{number}"
    inner.rename(aside)
    for name in held:
        if (aside / name).is_dir() and not (aside / name).is_symlink():
            os.chmod(aside / name, 0o755)  # a folder can be moved only when it can be written
        (aside / name).rename(folder / name)
    aside.rmdir()
    return names[0]


def shown(name):
    """The name as a message prints it, with what does not show spelled out, like \\u3164."""
    return "".join(c.encode("unicode_escape").decode() if c in INVISIBLE | UNSEEN else c for c in printable(name))


def name_problem(entry):
    """What is wrong with one part of a name, or None.

    A name has to show as it is, and has to be one a Mac, a Windows computer and Linux can make, since people download
    the theme onto all three and GitHub runs the Action on Linux.
    """
    for character in entry:
        # Unknown to this Python, and so most likely to an older Mac. The joiners and selectors are known here anyway.
        if unicodedata.category(character) == "Cn" and character not in UNSEEN:
            return (f"the name holds U+{ord(character):04X}, a character newer than this shop knows, which an older computer "
                    f"cannot put in a name (a new emoji, perhaps)")
    index = hidden_at(entry)  # England's, Scotland's and Wales's flags hold letters that show nothing, and show whole
    hidden = None if index is None else entry[index]
    if hidden in UNSEEN:
        return f"the name holds {called(hidden)} where no letter or emoji needs one, so it could hide text in the name"
    if hidden:
        return f"the name holds {called(hidden)}, which does not show, or changes how a terminal or a list of files shows the name"
    bare = "".join(character for character in entry if character not in UNSEEN and not character.isspace())
    if bare in ("", ".", "..") or (bare.startswith(".") and not entry.startswith(".")):  # "\u3000.svg" too
        return "the name shows as nothing"
    if bare.casefold() in (".git", "git~1"):  # git refuses these, and git~1 too, which Windows can read as .git
        return "git cannot keep a file or folder with this name, so the theme could not be kept in a repository"
    if len(entry.encode("utf-8")) > 255:
        return "a name is at most 255 bytes, about 85 Chinese or Japanese letters, since Linux, where GitHub runs the Action, cannot hold a longer one"
    if any(character in '<>:"|?*\\' for character in entry):
        return 'a name cannot hold < > : " | ? * or \\, since Windows cannot make such a file'
    if entry.endswith((".", " ")):
        return "a name cannot end in a dot or a space, since Windows drops them"
    if entry != entry.strip():  # a no-break or ideographic space, say
        return "a name cannot start or end with a space, which looks like none"
    stem = entry.split(".")[0].rstrip(" ")  # "con .svg" too: Windows drops the space
    if stem.lower() in WINDOWS_DEVICES:
        return f"{stem} is a name Windows keeps for itself"
    return None


def look_at_files(folder):
    """Readies an upload's files, and says what is wrong with them.

    Every folder and file is made readable, so that nothing is passed over, and what a Mac or Windows computer adds
    is deleted. Returns (messages, how many were deleted). The messages are about the upload as a whole first, then
    about each file.
    """
    wrong, removed, seen, kept, drawings, total, script, scripts_below = [], 0, 0, 0, 0, 0, False, []
    folded = {OUTPUT_NAME: OUTPUT_NAME}  # each name as it looks, and the name it was first seen as: theme.json is written

    def unreadable(error):
        """A folder that cannot be read even now cannot be checked: os.walk would pass over it without a word."""
        wrong.append(f"{printable(os.path.relpath(error.filename, folder))}: a folder that cannot be read")

    for top, folders, files in os.walk(folder, onerror=unreadable):  # does not go into linked folders
        for entry in sorted(folders) + sorted(files):
            seen += 1
            if seen > MOST_SEEN:
                return [f"the upload has more than {MOST_SEEN} files and folders, counting what a Mac or Windows computer adds"], removed
            path = Path(top) / entry
            name = path.relative_to(folder).as_posix()
            if is_junk(entry):
                remove(path)
                removed += 1
                if entry in folders:
                    folders.remove(entry)
                continue
            kept += 1
            if kept > MOST_ENTRIES:
                return [f"the upload has more than {MOST_ENTRIES} files and folders"], removed
            problem = name_problem(entry)
            if entry == ".git":  # zipped along with a theme kept in git, or a pack of drawings cloned into it
                wrong.append(f"{shown(name)}: a git repository's history cannot be uploaded. Zip the theme without it: delete it "
                             f"from a copy of the theme folder ({HIDDEN_HOW}), or use GitHub's Download ZIP of a repository "
                             f"that holds only theme.py and the drawings")
                if entry in folders:
                    folders.remove(entry)
                continue
            if not problem and len(name) > LONGEST_PATH:
                problem = f"the name is longer than {LONGEST_PATH} characters, counted from the top folder"
            named = entry in folders or entry.lower().endswith(".svg")  # what a file= can name
            if problem:
                wrong.append(f"{shown(name)}: {problem}: rename it" + (f", and its file= in {SCRIPT_NAME}" if named else ""))
            elif entry.startswith("."):  # .gitignore, .vscode, .bush.svg: the uploader cannot see it, nor could a downloader
                wrong.append(f"{shown(name)}: a name that starts with a dot is hidden, so it would come along unseen: delete it "
                             f"({HIDDEN_HOW})" + (f", or rename it without the dot, and its file= in {SCRIPT_NAME}" if named else ""))
            if problem or entry.startswith("."):
                if entry in folders:  # not gone into: the upload is refused anyway
                    folders.remove(entry)
                continue
            looks = "".join(" " if character.isspace() else character for character in name if character not in UNSEEN)
            # NFKC as well: a Roman numeral ⅿ or a digraph ǉ is drawn as the letters it stands for.
            twin = folded.setdefault(unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", looks).casefold()), name)
            if twin == OUTPUT_NAME:
                wrong.append(f"{shown(name)}: looks the same as {OUTPUT_NAME}, which the shop writes there: rename it, and "
                             f"its file= in {SCRIPT_NAME}")
            elif twin != name:
                wrong.append(f"{shown(name)}: looks the same as {shown(twin)}, or a Mac or Windows computer would keep only one "
                             f"of the two: rename one of them, and its file= in {SCRIPT_NAME}")
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                os.chmod(path, 0o755)  # before os.walk lists it
                continue
            if not stat.S_ISREG(info.st_mode):
                wrong.append(f"{shown(name)}: links and special files cannot be uploaded")
            elif info.st_nlink > 1:  # its mode is also the other name's, so it is left as it is
                wrong.append(f"{shown(name)}: a file that is also somewhere else (a hard link) cannot be uploaded")
            else:
                os.chmod(path, 0o644)
                if name == SCRIPT_NAME:
                    script = True
                elif entry == SCRIPT_NAME:
                    scripts_below.append(name)
                    wrong.append(f"{shown(name)}: {SCRIPT_NAME} has to be in the top folder of the upload")
                elif name.lower() in (SCRIPT_NAME, SCRIPT_NAME + ".txt"):  # Theme.py, or theme.py.txt from Notepad
                    wrong.append(f"{shown(name)}: the script has to be called {SCRIPT_NAME}, in small letters and with nothing after it")
                elif path.suffix.lower() != ".svg":
                    notes = path.stem.lower() in NOTES or path.suffix.lower() in (".txt", ".md")
                    hint = f": a licence or notes can go in a comment at the top of {SCRIPT_NAME}" if notes else ""
                    wrong.append(f"{shown(name)}: only {SCRIPT_NAME} and .svg drawings can be uploaded{hint}")
                elif info.st_size > LARGEST_DRAWING:
                    wrong.append(f"{shown(name)}: a drawing is at most {LARGEST_DRAWING // 2**20} MB")
                else:
                    drawings += 1
                    total += info.st_size
    if len(wrong) > MOST_PROBLEMS:
        wrong[MOST_PROBLEMS:] = [f"and {len(wrong) - MOST_PROBLEMS} more files"]

    # Said first, so that a long list of files cannot hide it.
    upload = []
    if not script and scripts_below:
        inside = scripts_below[0].rsplit("/", 1)[0]
        upload.append(f"the upload has no {SCRIPT_NAME} in its top folder, only in {inside}/: zip what is inside your theme folder, not the folder itself")
    elif not script:
        upload.append(f"the upload has no {SCRIPT_NAME} in its top folder: upload the theme script with its drawings (the shop makes {OUTPUT_NAME} from it)")
    if drawings > MOST_DRAWINGS:
        upload.append(f"the upload has {drawings} drawings: the most is {MOST_DRAWINGS}")
    if total > LARGEST_UPLOAD:
        upload.append(f"the drawings come to more than {LARGEST_UPLOAD // 2**20} MB in all")
    return upload + wrong, removed


def draw(folder, text):
    """Draws the theme as the Action will, from a copy of the folder with theme.json in it.

    Returns (what went wrong or None, the renderer's warnings). Raises OSError when this machine cannot draw at all,
    which is not the upload's fault.
    """
    node = shutil.which("node")
    if not node or not CLI.is_file():
        raise FileNotFoundError(f"checking an upload needs the renderer: install Node, then run npm run build in {ROOT}")

    warnings = {}  # in the order first said: most come again from every drawing, since each cleans the same files
    deadline = time.monotonic() + LONGEST_CHECK
    with tempfile.TemporaryDirectory() as scratch:
        # The shop's own files start with "_", which no theme id does, so the copy cannot be one of them.
        chart = Path(scratch) / "_chart.svg"
        copy = Path(scratch) / folder.name
        shutil.copytree(folder, copy, symlinks=True)  # the upload holds no links by now; symlinks=True follows none
        where = str(copy.resolve())

        def plain(line):
            """A line from the renderer as the uploader reads it: about their files, not about the shop's disk."""
            line = line.replace(f" ({where})", "").replace(where, folder.name)
            return line[len("git-viz: "):] if line.startswith("git-viz: ") else line

        def render(theme, calendar, formation):
            # The calendar and the chart by their names in the scratch folder, so that no message can name the shop's disk.
            command = [node, str(CLI), "--quiet", "--contributions", calendar.name, "--theme", theme,
                       "--formation", formation, "--out", chart.name]
            left = max(1.0, deadline - time.monotonic())
            return subprocess.run(command, cwd=scratch, capture_output=True, text=True, errors="replace", timeout=left)

        # A year with some quiet days, one with none and one with a single busy day: long routes, many pellets, and
        # many empty cells, which typed-in walls and floor are copied into.
        calendars = []
        for kind in ("mixed", "busy", "quiet"):
            calendars.append(Path(scratch) / f"_calendar-{kind}.json")
            calendars[-1].write_text(json.dumps(made_up_calendar(kind)), encoding="utf-8")

        # Pac-Man first. When it does not draw, nothing can be drawn here, and the upload is not at fault.
        try:
            check = render("pacman", calendars[0], "single")
        except subprocess.TimeoutExpired:
            raise TimeoutError(f"the renderer took more than {LONGEST_CHECK} s to draw Pac-Man")
        if check.returncode != 0:
            # What Node said names the shop's own folders, and the uploader may read this: run the CLI by hand to see it.
            raise OSError("the renderer does not work here: it could not draw Pac-Man")

        # Drawn as it is, and once for each way a figure can head, as if it headed that way on every step: a series
        # can give each heading a value of another length, and a real calendar can head one way more often than these
        # do. A theme whose series give every heading the same value is drawn once.
        ways = [json.dumps(json.loads(text))] + [one_way(text, heading) for heading in ("right", "left", "up", "down")]
        # And with each mix's largest pick in every cell of the mix, measured by the renderer. A theme that does not load
        # is not measured: drawing it as written says why.
        (copy / OUTPUT_NAME).write_text(ways[0], encoding="utf-8")
        try:
            measured = subprocess.run([node, "-e", MEASURE, str(ROOT / "packages" / "theme" / "dist" / "index.js"), where],
                                      cwd=scratch, capture_output=True, text=True, errors="replace", timeout=max(1.0, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            return f"the theme took more than {LONGEST_CHECK} s to draw in all", list(warnings)
        largest = largest_cells(text, json.loads(measured.stdout)) if measured.returncode == 0 else ways[0]
        for manifest in dict.fromkeys(ways + [largest]):
            how = ", with each mix's largest drawing in all its cells" if manifest == largest and manifest not in ways else ""
            (copy / OUTPUT_NAME).write_text(manifest, encoding="utf-8")
            for calendar in calendars:
                for formation in ("single", "train", "split"):
                    try:
                        run = render(where, calendar, formation)
                    except subprocess.TimeoutExpired:
                        return f"the theme took more than {LONGEST_CHECK} s to draw in all", list(warnings)
                    lines = run.stderr.splitlines()
                    if run.returncode != 0:
                        # Only the renderer's own message: Node, when it fails, names the shop's own files.
                        said = [plain(line) for line in lines if line.startswith("git-viz: ")]
                        # Node's own errors start with their code, said alone or after the theme or the file it was
                        # reading. A theme's own errors name a setting there, or a sprite in quotes.
                        code = next((part for part in said[0].split(": ")[:2] if part in SYSTEM_ERRORS), None) if said else None
                        if code:
                            raise OSError(f"the renderer could not draw here ({code})")
                        return "\n".join(said) or "the renderer stopped without saying why, most likely for want of memory: use smaller drawings", list(warnings)
                    size = chart.stat().st_size
                    if size > LARGEST_CHART:
                        return (f"the theme makes a drawing of {size / 2**20:.1f} MB ({formation}, on a made-up calendar{how}): the shop "
                                f"takes themes whose drawings stay under {LARGEST_CHART // 2**20} MB, so that they draw on every "
                                f"calendar. Use smaller drawings, and put large typed-in ones in files"), list(warnings)
                    warnings.update(dict.fromkeys(plain(line) for line in lines if line.startswith("warning: ")))
    return None, list(warnings)


def one_way(text, heading):
    """The compiled theme with every series giving all four headings the value it gives `heading`."""
    manifest = json.loads(text)
    for sprite in manifest.get("sprites", {}).values():
        for table in (sprite.get("series") or {}).values():
            if heading in table:  # the renderer refuses a series without it anyway
                for way in table:
                    table[way] = table[heading]
    return json.dumps(manifest)  # escaped, as the compiler writes it: a lone surrogate cannot be written as UTF-8


def largest_cells(text, sizes):
    """The compiled theme with every cell of a mix given its largest pick, by `sizes`: what the renderer writes for each
    sprite in a cell. Picks can be counted and weighted so that a calendar with more cells than the made-up ones deals
    the largest to every cell past theirs, so this is the most any cell can hold."""
    manifest = json.loads(text)
    terrain, collectibles = manifest.get("terrain", {}), manifest.get("collectibles", {})
    for table, key in ((terrain, "wall"), (terrain, "floor"), (collectibles, "pellet"), (collectibles.get("bonus") or {}, "sprite")):
        mix = table.get(key)
        if not isinstance(mix, list):  # one sprite: drawn as written
            continue
        names = [pick if isinstance(pick, str) else pick["sprite"] for pick in mix]
        largest = max(names, key=lambda name: sizes.get(name, 0), default=None)
        if len(set(names)) > 1 and sizes.get(largest, 0) > 0:  # a file's drawing is carried once, whichever cells get it
            table[key] = largest
    return json.dumps(manifest)


# Prints what the renderer writes for each typed-in sprite of the theme in a folder, in bytes: cleaned, ids renamed.
MEASURE = """
const { loadTheme, renderSprite } = require(process.argv[1]);
const sizes = {};
for (const [name, sprite] of Object.entries(loadTheme(process.argv[2]).sprites)) {
  try {
    sizes[name] = sprite.kind === "inline" ? Buffer.byteLength(renderSprite(sprite, {})) : 0;
  } catch {
    sizes[name] = Buffer.byteLength(sprite.markup);  // asks for what only a figure has: drawn in no cell anyway
  }
}
console.log(JSON.stringify(sizes));
"""


def made_up_calendar(kind="mixed"):
    """A year of contributions that is the same every time.

    A mixed year has empty days, busy days, and some of each in between. A busy year has no empty days, and a quiet
    year has one day with contributions.
    """
    seed, first = 12345, date(2026, 1, 4)
    weeks = []
    for week in range(53):
        days = []
        for day in range(7):
            seed = (seed * 1103515245 + 12345) % 2**31
            share = seed / 2**31
            when = first + timedelta(days=week * 7 + day)
            count = 0 if share < 0.45 and kind == "mixed" else int(share * 12) + 1
            if kind == "quiet":
                count = 5 if (week, day) == (26, 3) else 0
            days.append({"date": when.isoformat(), "contributionCount": count})
        weeks.append({"contributionDays": days})
    return {"weeks": weeks, "username": "shop"}


def main(argv):
    if len(argv) != 1 or argv[0].startswith("-"):
        print("usage: python3 gitviz/shop.py path/to/uploaded-folder", file=sys.stderr)
        return 2
    # A file name may hold characters the terminal cannot show; print them as \x.. instead of failing.
    sys.stdout.reconfigure(errors="backslashreplace")
    sys.stderr.reconfigure(errors="backslashreplace")
    # Python 3.9 can crash on some scripts built to nest deep, with no message: no refusal, and no verdict.
    if sys.version_info < (3, 10):
        print("shop: run the upload step with Python 3.10 or newer", file=sys.stderr)
        return 2
    folder = Path(argv[0])
    # The name becomes the theme's id, as the compiler reads it. The shop chose it, so the uploader cannot change it.
    name = folder.resolve().name
    if not ID_PATTERN.fullmatch(name) or len(name) > LONGEST_NAME:
        print(printable(f"shop: the folder is called {name!r}, and its name becomes the theme's id: name it with letters, digits, "
                        f"dots, dashes and _, starting with a letter or digit, at most {LONGEST_NAME} characters"), file=sys.stderr)
        return 2
    try:
        accepted, messages = accept(folder)
    except Exception as error:  # the shop's own trouble: Node missing, a full disk, too many processes
        # Said without the shop's own folders, since what the shop prints may reach the uploader.
        message = str(error)
        scratch = tempfile.gettempdir()
        places = {str(folder.resolve()): name, str(ROOT): "the shop", os.path.realpath(scratch): "scratch", scratch: "scratch"}
        for place in sorted(places, key=len, reverse=True):
            message = message.replace(place, places[place])
        print(printable(f"shop: the upload could not be checked, try again: {message}"), file=sys.stderr)
        return 3
    for message in messages:  # indented, so that no file's name can start a line as the verdict does
        print(printable("  " + message), file=sys.stderr)
    print("accepted: theme.json written" if accepted else "refused")
    return 0 if accepted else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
