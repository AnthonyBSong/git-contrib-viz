#!/usr/bin/env python3
"""Runs the compiler's tests: python3 gitviz/tests/run_tests.py

Each test is a theme script with the output it should produce saved beside it:

    parsetests/x.py         ->  parsetests/x.parsedsol          what --parse prints
    checktests/x.py         ->  checktests/x.checkedsol         what --check prints
    checktests/x/theme.py   ->  checktests/x/theme.checkedsol   the same, when the folder's name matters
    .../theme.py            ->  .../theme.json                  the compiled theme

The compiled themes checked are the ones that ship: Pac-Man, the themes in
themes/, and the examples in gitviz-dsl/examples/.

After a deliberate change, rewrite the saved outputs and read the diff:

    python3 gitviz/tests/run_tests.py --update
"""

import difflib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from gitviz.compiler.errors import CompilerError
from gitviz.compiler.main import compile_script, read_script
from gitviz.compiler.parser import dump


def parsed(script):
    """What reading the script gives: the tree, or the error."""
    try:
        return dump(read_script(script)) + "\n"
    except CompilerError as error:
        return listing([error])


def checked(script):
    """What checking the script gives: Valid theme and any notes, or the errors."""
    text, errors, notes = compile_script(script)
    if errors:
        return listing(errors)
    return "Valid theme\n" + "".join(f"note: {note}\n" for note in notes)


def compiled(script):
    """The theme.json the script compiles to, or the errors."""
    text, errors, notes = compile_script(script)
    return listing(errors) if errors else text


def listing(errors):
    return "".join(f"{e.line}:{e.column} error: {e.message}\n" for e in errors)


def tests():
    """Every test, as (script, file holding the expected output, stage function)."""
    found = []
    for script in sorted((TESTS / "parsetests").glob("*.py")):
        found.append((script, script.with_suffix(".parsedsol"), parsed))
    for script in sorted((TESTS / "checktests").glob("*.py")):
        found.append((script, script.with_suffix(".checkedsol"), checked))
    for script in sorted((TESTS / "checktests").glob("*/theme.py")):
        found.append((script, script.with_suffix(".checkedsol"), checked))
    shipped = [ROOT / "gitviz" / "lib" / "pacman" / "theme.py"]
    shipped += sorted((ROOT / "themes").glob("*/theme.py"))
    shipped += sorted((ROOT / "gitviz-dsl" / "examples").glob("*/theme.py"))
    for script in shipped:
        found.append((script, script.with_name("theme.json"), compiled))
    return found


def main(argv):
    update = "--update" in argv
    failed = 0
    all_tests = tests()
    for script, expected_file, stage in all_tests:
        name = script.relative_to(ROOT)
        actual = stage(script)
        if update:
            expected_file.write_text(actual, encoding="utf-8")
        expected = expected_file.read_text(encoding="utf-8") if expected_file.is_file() else ""
        if actual == expected:
            print(f"  ✓ {name}")
            continue
        failed += 1
        print(f"  ✗ {name}")
        diff = difflib.unified_diff(expected.splitlines(), actual.splitlines(),
                                    f"expected ({expected_file.name})", "actual", lineterm="")
        for line in diff:
            print(f"      {line}")
    print(f"\n{len(all_tests) - failed}/{len(all_tests)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
