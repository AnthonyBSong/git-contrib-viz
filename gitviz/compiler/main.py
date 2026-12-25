"""The compiler driver: runs the stages in order on one theme script."""

import argparse
import os
import sys
from pathlib import Path

from .checker import UNSEEN, called, check, check_manifest, hidden_at
from .emitter import emit
from .errors import CompilerError
from .lowering import lower
from .parser import dump, parse

# Pac-Man, written in the theme language. Every other theme starts from it.
BASE_SCRIPT = Path(__file__).resolve().parents[1] / "lib" / "pacman" / "theme.py"
LARGEST_SCRIPT = 256 * 1024

OUTPUT_NAME = "theme.json"


def compile_script(path):
    """Compiles a theme script. Returns (theme.json text, errors, notes).

    The text is None when there are errors. Notes are things worth telling the
    author that do not stop the theme from working.
    """
    folder = theme_folder(path)
    try:
        theme = read_script(path)
        # The Pac-Man script is the one theme that starts from nothing.
        base = None if os.path.samefile(path, BASE_SCRIPT) else load_base()
        manifest, errors = build(theme, folder, base)
    except CompilerError as error:
        return None, [error], []
    if errors:
        return None, errors, []

    notes = [
        f'sprite "{sprite.name}" is never drawn, so it was left out'
        for sprite in theme.sprites if sprite.name not in manifest["sprites"]
    ]
    return emit(manifest), [], notes


def build(theme, folder, base):
    """Checks a parsed theme and lowers it. Returns (manifest, errors)."""
    errors = check(theme, folder, base)
    if errors:
        return None, errors
    manifest = lower(theme, base, folder.name)
    return manifest, check_manifest(theme, manifest, base)


def theme_folder(path):
    """The folder a script is in: its sprites are there, and theme.json goes there.

    A script that is a link to a file somewhere else still belongs to the
    folder the link is in.
    """
    return Path(path).parent.resolve()


def read_script(path):
    # Older Pythons take minutes to read some scripts of a megabyte. A theme script is a few KB.
    if Path(path).stat().st_size > LARGEST_SCRIPT:
        raise CompilerError(0, 0, f"the script is over {LARGEST_SCRIPT // 1024} KB; put big drawings in files and name them with file=")
    try:
        # -sig: an editor's byte-order mark is fine. A carriage return on its own is kept, to be found below.
        with open(path, encoding="utf-8-sig", newline="") as file:
            source = file.read().replace("\r\n", "\n")
    except UnicodeDecodeError:
        raise CompilerError(0, 0, "the script is not UTF-8 text: save it with the UTF-8 encoding")
    # Whoever downloads a theme reads its script: nothing in it may read otherwise than it shows.
    for number, line in enumerate(source.split("\n"), 1):
        index = hidden_at(line.replace("\t", " "))
        if index is not None and line[index] in UNSEEN:
            raise CompilerError(number, index + 1, f"the script holds {called(line[index])} where no letter or emoji needs one, so it could hide text: delete it")
        if index is not None:
            raise CompilerError(number, index + 1, f"the script holds {called(line[index])}, which does not show, or turns the text round or moves it in a terminal, so the script does not read as it shows: delete it")
    return parse(source)


def load_base():
    """Compiles the Pac-Man script into the manifest other themes start from."""
    try:
        manifest, errors = build(read_script(BASE_SCRIPT), BASE_SCRIPT.parent, None)
        if errors:
            raise errors[0]
        return manifest
    except CompilerError as error:
        # Not the author's mistake, so do not report it as a line of their script.
        raise CompilerError(0, 0, f"Pac-Man's own script is broken ({BASE_SCRIPT}:{error.line}:{error.column}): {error.message}")


def main(argv):
    options = argparse.ArgumentParser(
        prog="gitvizc",
        description="Compile a gitviz theme script into the theme.json beside it.")
    options.add_argument("script", help="path to a theme script, e.g. themes/zombie-town/theme.py")
    stage = options.add_mutually_exclusive_group()
    stage.add_argument("--parse", action="store_true",
                       help="only read the script, and print what was read")
    stage.add_argument("--check", action="store_true",
                       help="report mistakes; write nothing")
    stage.add_argument("--print", action="store_true",
                       help="print theme.json instead of writing it")
    args = options.parse_args(argv)

    # A path may hold characters the terminal cannot show; print them as \x.. instead of failing.
    sys.stdout.reconfigure(errors="backslashreplace")
    try:
        return run(args)
    except OSError as error:
        print(f"gitvizc: {error}", file=sys.stderr)
        return 1


def run(args):
    path = Path(args.script)
    if not path.is_file():
        print(f"gitvizc: no such file: {path}", file=sys.stderr)
        return 1

    if args.parse:
        try:
            print(dump(read_script(path)))
            return 0
        except CompilerError as error:
            return report(path, [error])

    text, errors, notes = compile_script(path)
    if errors:
        return report(path, errors)
    for note in notes:
        print(printable(f"{path}: note: {note}"), file=sys.stderr)

    if args.check:
        print("Valid theme")
    elif args.print:
        print(text, end="")
    else:
        output = theme_folder(path) / OUTPUT_NAME
        # Replace whatever is there. Writing through an existing link would
        # change the file it points at, which may be outside the theme folder.
        if output.is_symlink() or output.exists():
            output.unlink()
        output.write_text(text, encoding="utf-8")
        print(f"wrote {path.parent / OUTPUT_NAME}")
    return 0


def report(path, errors):
    """Prints errors as path:line:column error: message. Returns the exit code."""
    for error in errors:
        place = f"{path}:{error.line}:{error.column}" if error.line else str(path)  # line 0: the script as a whole
        print(printable(f"{place} error: {error.message}"), file=sys.stderr)
    return 1


def printable(message):
    """The message with control characters spelled out, so text from a script cannot dress up the terminal."""
    return "".join(c if c.isprintable() else repr(c)[1:-1] for c in message)
