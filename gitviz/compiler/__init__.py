"""The gitviz theme compiler: a theme script in, a theme.json out.

    parser    script text      -> nodes        (reads the script, never runs it)
    checker   nodes            -> mistakes     (each with its line)
    lowering  nodes + Pac-Man  -> manifest     (fills in what the script left out)
    checker   manifest         -> mistakes     (rules about the finished theme)
    emitter   manifest         -> theme.json

main.py runs the stages in order. Run it with the gitvizc script at the root of
the repository.
"""

import sys
from pathlib import Path

# The language itself lives beside this package, in gitviz-dsl/. A folder with a
# hyphen cannot be imported by name, so its location is added to the path here.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "gitviz-dsl"))
