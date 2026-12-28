"""Stage 2: check a parsed theme.

check() looks at the script's nodes and reports every mistake it finds
together: names that do not exist, files that are missing, values of the wrong
kind. Each is reported at the place its setting was written.

check_manifest() runs after lowering, on the finished theme. It holds the few
rules that depend on what ends up drawn once Pac-Man's parts are filled in.

The renderer checks theme.json again when it loads it.
"""

import difflib
import html
import json
import math
import os
import re
import shlex
import string
import unicodedata
from pathlib import Path

from gitviz_dsl.nodes import PACMAN, Background, Bonus, Current, Effect, Environment, Figure, Layout, Light, Pick, Sprite

from .errors import CompilerError
from .lowering import figure_names, mix_names

DIRECTIONS = ("right", "left", "up", "down")
TIMES = ("day", "dusk", "night")  # of day, for Environment; the renderer knows the same three

# A theme's id is its folder's name. The renderer accepts the same shape.
ID_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")

# Sprite names become ids inside the SVG, so they are kept to plain characters.
NAME_PATTERN = re.compile(r"[A-Za-z0-9]([A-Za-z0-9_-]*[A-Za-z0-9])?")
LONGEST_NAME = 64
MOST_SPRITES = 500
# The renderer's limits. A theme.json that breaks one is refused when it is drawn.
MOST_FOLLOWERS = 100
LARGEST_NUMBER = 10000  # for a size, gap, spacing or weight
LARGEST_SCALE = 100
MOST_MARKUP = 64 * 1024  # characters of svg= markup, which is written into every cell that shows it

# A script from a stranger can be built to earn an error on every line. This
# many are reported, and this many get a "did you mean", which is slow to work out.
MOST_ERRORS = 100
MOST_HINTS = 10

# {{name}} in a sprite's markup, close to how the renderer reads it. JavaScript
# counts \ufeff as a space, and Python does not. The renderer has the last word.
PLACEHOLDER = re.compile(r"\{\{[\s\ufeff]*([a-zA-Z_][a-zA-Z0-9_]*)[\s\ufeff]*\}\}")
# The renderer fills these in for every figure.
FILLED_FOR_FIGURES = {"children", "keyTimes", "dur"}

# What the renderer lets a value filled into a {{name}} hold: enough for colours,
# numbers, lists of numbers and words, and nothing that could turn into markup there.
PLAIN_MARKS = " #.,;%+_-"
LONGEST_VALUE = 200
PLAIN_VALUE_HELP = f"may only hold letters, digits, spaces and # . , ; % + - _, {LONGEST_VALUE} characters at most"
MOST_MIRRORS = 8  # in a row; the renderer writes one transform for each
LONGEST_PATH = 1024

# The renderer's limits on the theme's name and on a colour word.
LONGEST_TITLE = 200
LONGEST_COLOUR_WORD = 30
MOST_PLACEHOLDERS = 200  # in one sprite's svg= markup, {{children}} included

# Pac-Man's own sprites are drawn for a cell this many units wide.
PACMAN_CELL_SIZE = 14


def error_at(node, setting, message):
    """A CompilerError at the place one setting of a node was written."""
    line, column = node.places.get(setting, (node.line, node.column))
    return CompilerError(line, column, message)


def by_place(errors):
    return sorted(errors, key=lambda error: (error.line, error.column))


def listed(names, most=10):
    """Names for a message: the first few, and a count of the rest."""
    names = list(names)
    return ", ".join(names[:most]) + (f", and {len(names) - most} more" if len(names) > most else "")


# ============================================================================
# The script
# ============================================================================

def check(theme, theme_dir, base):
    """Returns every CompilerError in a theme's nodes; an empty list means none.

    theme_dir is the folder the script is in, where its sprite files live.
    base is the Pac-Man manifest the theme starts from, or None when checking
    the Pac-Man script itself.
    """
    checker = Checker(theme, theme_dir, base)
    checker.check_theme()
    return by_place(checker.errors)


class Checker:
    def __init__(self, theme, theme_dir, base):
        self.theme = theme
        self.folder_name = Path(theme_dir).name
        self.listings = {}  # each folder a sprite's file is in: the names os.listdir found, and each one folded
        self.theme_dir = Path(theme_dir).resolve()
        self.base = base
        self.base_sprites = list(base["sprites"]) if base else []
        self.own_sprites = {}  # name -> Sprite, for the sprites this script declares
        self.names_known = True  # False once the sprite list has a mistake that hides some of its names
        self.errors = []
        self.hints = {}  # unknown sprite name -> the "did you mean" for it

    def error(self, node, setting, message):
        if len(self.errors) < MOST_ERRORS:
            self.errors.append(error_at(node, setting, message))
        elif len(self.errors) == MOST_ERRORS:
            self.errors.append(error_at(node, setting, "there are more errors; these are the first of them"))

    # ------------------------------------------------------------------------
    # Theme
    # ------------------------------------------------------------------------

    def check_theme(self):
        theme = self.theme

        if not ID_PATTERN.fullmatch(self.folder_name) or len(self.folder_name) > LONGEST_NAME:
            self.error(theme, None, f"the theme folder is called {show(self.folder_name)}, and its name is the theme's id; rename it to a short name like \"zombie-town\" (the letters a to z, digits, dots, dashes and _, at most {LONGEST_NAME} characters)")
        for setting in ("name", "description", "author", "homepage"):
            value = getattr(theme, setting)
            if value is not None and not (is_text(value) and value.strip().strip("\ufeff").strip()):
                self.error(theme, setting, f"{setting} must be text (got {show(value)})")
            # Printed in logs and lists of themes: no character that shows nothing there, but where an alphabet or an
            # emoji needs one. (A file's name may hold none.) A description may run over lines.
            index = hidden_at(value.replace("\n", " ").replace("\t", " ") if setting == "description" else value) if is_text(value) else None
            hidden = None if index is None else value[index]
            if setting == "name" and hidden and unicodedata.category(hidden) in ("Cc", "Cs"):
                hidden = None  # said below: a name is one line of plain text
            if hidden in UNSEEN:
                self.error(theme, setting, f"{setting} holds {called(hidden)} where no letter or emoji needs one, so it could hide text")
            elif hidden:
                self.error(theme, setting, f"{setting} holds {called(hidden)}, which does not show, or changes how a terminal shows the text around it")
        # The name is printed in logs and written into the SVG's title, where some web pages run what stands between {{ and }}.
        if is_text(theme.name) and "{{" in theme.name:
            self.error(theme, "name", 'name may not hold "{{": some web pages run what stands between {{ and }}')
        if is_text(theme.name) and (any(unicodedata.category(c) in ("Cc", "Cs") or c in "\ufffe\uffff" for c in theme.name)
                                    or js_length(theme.name) > LONGEST_TITLE):
            self.error(theme, "name", f"name must be one line of plain text, at most {LONGEST_TITLE} characters (got {show(theme.name)})")

        self.check_sprites()

        self.check_cells("walls", may_be_none=True)
        self.check_cells("floor", may_be_none=True)
        if theme.floor_under_items is not PACMAN and not isinstance(theme.floor_under_items, bool):
            self.error(theme, "floor_under_items", f"floor_under_items must be True or False (got {show(theme.floor_under_items)})")
        self.check_cells("pellet", may_be_none=False)
        self.check_bonus(theme.bonus)

        if theme.leader is PACMAN:
            if self.base is None:
                self.error(theme, "leader", "the Pac-Man script has to set leader")
        else:
            self.check_figure(theme, "leader", "leader", theme.leader)
        if theme.followers is not PACMAN:
            if not isinstance(theme.followers, list):
                self.error(theme, "followers", "followers must be a list of Figure(...); use [] for none")
            elif len(theme.followers) > MOST_FOLLOWERS:
                self.error(theme, "followers", f"a theme can have at most {MOST_FOLLOWERS} followers (this one has {len(theme.followers)})")
            else:
                for i, follower in enumerate(theme.followers):
                    self.check_figure(theme, "followers", f"followers[{i}]", follower)
        spacing = theme.follower_spacing
        if spacing is not PACMAN and not (is_whole(spacing) and 1 <= spacing <= LARGEST_NUMBER):
            self.error(theme, "follower_spacing", f"follower_spacing must be a whole number from 1 to {LARGEST_NUMBER} (got {show(spacing)})")
        if theme.formation is not PACMAN and theme.formation not in ("single", "train", "split"):
            self.error(theme, "formation", f'formation must be "single", "train" or "split" (got {show(theme.formation)})')

        self.check_page()

    # ------------------------------------------------------------------------
    # Sprites
    # ------------------------------------------------------------------------

    def check_sprites(self):
        theme = self.theme
        if not isinstance(theme.sprites, (list, tuple)):
            self.error(theme, "sprites", "sprites must be a list of Sprite(...)")
            self.names_known = False
            return
        if len(theme.sprites) > MOST_SPRITES:
            self.error(theme, "sprites", f"a theme can have at most {MOST_SPRITES} sprites (this one has {len(theme.sprites)})")
            self.names_known = False
            return

        for sprite in theme.sprites:
            if not isinstance(sprite, Sprite):
                self.error(theme, "sprites", f"sprites must be a list of Sprite(...) (found {show(sprite)})")
                self.names_known = False
            elif not (is_text(sprite.name) and NAME_PATTERN.fullmatch(sprite.name) and len(sprite.name) <= LONGEST_NAME):
                self.error(sprite, "name",
                    f'a sprite\'s name must be a short name like "zombie-left": the letters a to z, digits, - and _, '
                    f"starting and ending with a letter or digit, at most {LONGEST_NAME} characters (got {show(sprite.name)})")
                self.names_known = False
            elif sprite.name in self.own_sprites:
                self.error(sprite, "name", f'there are two sprites called "{sprite.name}"')
            elif sprite.name in self.base_sprites:
                self.error(sprite, "name", f'"{sprite.name}" is one of Pac-Man\'s own sprites ({", ".join(self.base_sprites)}); give yours another name')
            else:
                self.own_sprites[sprite.name] = sprite

        # Second pass, now that every name is known.
        for sprite in self.own_sprites.values():
            self.check_sprite(sprite)

    def check_sprite(self, sprite):
        where = f'sprite "{sprite.name}"'
        sources = [s for s in (sprite.file, sprite.svg, sprite.mirror) if s is not None]
        if len(sources) != 1:
            self.error(sprite, "name", f"{where} needs exactly one of file=, svg= or mirror=")
        elif sprite.file is not None:
            self.check_file(sprite)
        elif sprite.svg is not None:
            if not is_text(sprite.svg):
                self.error(sprite, "svg", f"{where}: svg must be SVG markup in quotes")
            elif re.search(r"<svg\b", sprite.svg, re.IGNORECASE | re.ASCII):
                # The renderer draws a wrapped drawing as a shared symbol, where {{names}} are never filled in.
                self.error(sprite, "svg", f"{where}: svg takes the drawing without its <svg> wrapper; put a whole SVG document in a file and use file=")
            elif len(sprite.svg) > MOST_MARKUP:
                self.error(sprite, "svg", f"{where}: svg markup is written into every cell that shows it, so the most is {MOST_MARKUP // 1024} KB; put a bigger drawing in a file and use file=")
            elif len(PLACEHOLDER.findall(readable(sprite.svg))) > MOST_PLACEHOLDERS:
                self.error(sprite, "svg", f"{where}: svg markup may hold at most {MOST_PLACEHOLDERS} {{{{placeholders}}}}")
            elif "{{" in PLACEHOLDER.sub("", readable(sprite.svg)):
                # Some web pages run what stands between {{ and }}, and a chart may be pasted into one.
                self.error(sprite, "svg", f'{where}: svg markup holds a "{{{{" that is not a {{{{placeholder}}}}, and some web pages run what stands between {{{{ and }}}}')
        else:
            self.check_mirror(sprite)

        if sprite.scale is not None:
            if sprite.mirror is not None:
                mine = is_text(sprite.mirror) and sprite.mirror in self.own_sprites
                advice = f'put scale on "{sprite.mirror}" instead' if mine else "scale cannot be set here"
                self.error(sprite, "scale", f"{where}: a mirror is drawn at the size of the sprite it mirrors, so {advice}")
            elif not (is_number(sprite.scale) and 0 < sprite.scale <= LARGEST_SCALE):
                self.error(sprite, "scale", f"{where}: scale must be a number above 0, at most {LARGEST_SCALE} (got {show(sprite.scale)})")
        if sprite.series is not None:
            self.check_series(sprite)

    def check_file(self, sprite):
        where = f'sprite "{sprite.name}"'
        if not (is_text(sprite.file) and sprite.file.strip()):
            self.error(sprite, "file", f"{where}: file must be a path in quotes")
            return
        if len(sprite.file) > LONGEST_PATH:  # before the path is looked at: following a long one takes long
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} is a path of more than {LONGEST_PATH} characters")
            return
        if Path(sprite.file).is_absolute():
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} must be a path inside the theme folder, not an absolute one")
            return
        if Path(sprite.file).suffix.lower() != ".svg":
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} must be an .svg file")
            return
        if "\\" in sprite.file:
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} has a \\ in it; put / between folders: on Linux, where GitHub runs the Action, \\ is part of a file name")
            return
        if ".." in sprite.file.split("/"):
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} has .. in it: name it from the theme folder down, like sprites/hotdog.svg, since the folder can have any name once it is downloaded")
            return
        try:
            path = (self.theme_dir / sprite.file).resolve()
            found = path.is_file()
        except (OSError, ValueError, RuntimeError):
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} is not a usable path")
            return
        if self.theme_dir not in path.parents:
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} is outside the theme folder")
            return
        spelled = self.spelled_on_disk(sprite.file)
        # A file's name, and a folder's, may hold only what shows: the name on disk where it is written another way, or
        # else as written.
        for part in (spelled or sprite.file).split("/"):
            unseen = next((character for character in part if shows_nothing(character)), None)
            if unseen:
                self.error(sprite, "file", f"{where}: file {show(sprite.file)} has {called(unseen)} in the name {show(part)}{' on disk' if spelled else ''}, which does not show, and a name may hold only characters that show: rename it, and write its new name here")
                return
        written = "/".join(Path(os.path.normpath(sprite.file)).parts)
        if spelled and unicodedata.normalize("NFC", spelled) == unicodedata.normalize("NFC", written):
            # A folder's name can be typed another way too: each part that is, by its path from the theme folder, as
            # it is on disk and as it is written. Renamed from the top down, so the folders above are written ones.
            parts, on_disk = written.split("/"), spelled.split("/")
            typed = [("/".join(parts[:i] + [on_disk[i]]), "/".join(parts[:i + 1])) for i in range(len(parts)) if parts[i] != on_disk[i]]
            each = "each" if len(typed) > 1 else "it"
            if all(c.isprintable() for c in written + spelled):  # printed as they are
                # A name nothing in the folder has, as a Mac compares names: mv would move the drawing into such a folder.
                taken = set(self.listings[self.theme_dir].values())
                aside = "_renaming"
                while folded(aside) in taken:
                    aside += "_"
                # From the theme folder with ./ in front, so that mv does not read a name that starts with - as an option.
                moves = "; ".join(f"mv {shlex.quote('./' + old)} {aside}; mv {aside} {shlex.quote('./' + new)}" for old, new in typed)
                how = f"rename {each} to another name and back in Terminal, in the theme folder: {moves}"
            else:
                how = f"rename {each} to another name and back, typing the name, then type its file= again"
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} is typed another way than the name on disk, in {', '.join(show(new) for _, new in typed)}. They look the same, but a Mac saves a letter with a mark (é, ド, 한) as more than one character, where an editor types one, and on Linux, where GitHub runs the Action, they are different names. Use plain letters, or {how}")
        elif spelled:
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} is spelled {show(spelled)} on disk; write it the same way: on Linux, where GitHub runs the Action, no other spelling is found")
        elif not found:
            self.error(sprite, "file", f"{where}: file {show(sprite.file)} was not found; paths start at the folder the script is in")

    def spelled_on_disk(self, relative):
        """How a path in the theme folder is spelled on disk, when that is not how it is written; otherwise None.

        A Mac or Windows disk finds "Sprites/Hotdog.svg" when asked for "sprites/hotdog.svg", and finds "café.svg" whichever
        way its accent is typed. The disk GitHub runs the Action on finds neither, so the name must match the one listed.
        """
        current, spelled, differs = self.theme_dir, [], False
        for part in Path(os.path.normpath(relative)).parts:
            if part != "..":
                if current not in self.listings:
                    try:
                        self.listings[current] = {name: folded(name) for name in os.listdir(current)}
                    except OSError:
                        self.listings[current] = {}
                names = self.listings[current]
                if part not in names:
                    wanted = folded(part)
                    alike = [name for name in names if names[name] == wanted]
                    if len(alike) > 1:  # names that look alike: the one a Mac or Windows disk takes for the written name
                        same = unicodedata.normalize("NFC", part).casefold()
                        alike = [name for name in alike if unicodedata.normalize("NFC", name).casefold() == same]
                    if len(alike) != 1:
                        return None
                    part, differs = alike[0], True
            spelled.append(part)
            current = current / part
        return "/".join(spelled) if differs else None

    def check_mirror(self, sprite):
        if not self.check_name(sprite, "mirror", f'sprite "{sprite.name}": mirror', sprite.mirror):
            return
        # Follow the chain of mirrors; it has to end at a real drawing.
        seen = [sprite.name]
        current = sprite
        while current is not None and is_text(current.mirror):
            if current.mirror in seen:
                chain = seen + [current.mirror]
                self.error(sprite, "mirror", f'sprite "{sprite.name}" mirrors itself ({" -> ".join(chain[:6])}{" -> ..." if len(chain) > 6 else ""})')
                return
            seen.append(current.mirror)
            current = self.own_sprites.get(current.mirror)
        if len(seen) - 1 > MOST_MIRRORS:
            self.error(sprite, "mirror", f'sprite "{sprite.name}" is a mirror of a mirror {len(seen) - 1} times over; the most is {MOST_MIRRORS}. Mirror the first drawing instead')

    def check_series(self, sprite):
        where = f'sprite "{sprite.name}": series'
        if not isinstance(sprite.series, dict):
            self.error(sprite, "series", f"{where} must be a table")
            return
        for name, table in sprite.series.items():
            if name in FILLED_FOR_FIGURES:
                self.error(sprite, "series", f"{where} {show(name)}: the renderer fills in {{{{{name}}}}} itself, so a series cannot be called that")
            elif not (isinstance(table, dict) and sorted(table) == sorted(DIRECTIONS)):
                self.error(sprite, "series", f"{where} {show(name)} needs a value for each of right, left, up and down")
            elif not all(is_number(v) or is_text(v) for v in table.values()):
                self.error(sprite, "series", f"{where} {show(name)} values must be numbers or text")
            else:
                for value in table.values():
                    if is_text(value) and not is_plain(value):
                        self.error(sprite, "series", f"{where} {show(name)}: a value {PLAIN_VALUE_HELP} (got {show(value)})")

    def check_name(self, node, setting, what, name):
        """Reports a sprite name that does not exist. Returns True when it does."""
        if not is_text(name):
            self.error(node, setting, f"{what} must be a sprite name in quotes (got {show(name)})")
            return False
        names = list(self.own_sprites) + self.base_sprites
        if name in names:
            return True
        if name == "Current":
            self.error(node, setting, f'{what}: there is no sprite called "Current". To keep the drawing the figure already shows, write Current without quotes, in up= or down=')
            return False
        if not self.names_known:
            return False  # not reported: it may be one of the names the sprite list's own mistake hides
        if name not in self.hints:
            wanted = len(name) <= LONGEST_NAME and len(self.hints) < MOST_HINTS
            close = difflib.get_close_matches(name, names, n=1) if wanted else []
            self.hints[name] = f' Did you mean "{close[0]}"?' if close else ""
        self.error(node, setting, f'{what}: there is no sprite called {show(name[:LONGEST_NAME])}.{self.hints[name]} Sprites you can use: {listed(names, 20)}')
        return False

    # ------------------------------------------------------------------------
    # Cells: walls, floor, pellet, bonus
    # ------------------------------------------------------------------------

    def check_cells(self, setting, may_be_none):
        """Checks one of the theme's walls, floor or pellet settings."""
        value = getattr(self.theme, setting)
        if value is PACMAN:
            if self.base is None and not may_be_none:
                self.error(self.theme, setting, f"the Pac-Man script has to set {setting}")
        elif value is None:
            if not may_be_none:
                self.error(self.theme, setting, f"{setting} cannot be None: the leader has to eat something")
        else:
            self.check_mix(self.theme, setting, setting, value)

    def check_mix(self, node, setting, what, mix):
        """A mix is one sprite name, or a list of names and Pick(...)s."""
        if is_text(mix):
            self.check_name(node, setting, what, mix)
            return
        if not isinstance(mix, list) or not mix:
            self.error(node, setting, f"{what} must be a sprite name, or a list of sprite names and Pick(...)")
            return

        fills_the_rest = False
        for entry in mix:
            if is_text(entry):
                self.check_name(node, setting, what, entry)
                fills_the_rest = True
            elif isinstance(entry, Pick):
                self.check_pick(what, entry)
                fills_the_rest = fills_the_rest or entry.count is None
            else:
                self.error(node, setting, f"{what} must list sprite names and Pick(...) (found {show(entry)})")
                fills_the_rest = True  # one message for this entry is enough
        if not fills_the_rest:
            self.error(node, setting, f"{what} needs at least one sprite without a count, to fill the remaining cells")

    def check_pick(self, what, pick):
        self.check_name(pick, "sprite", what, pick.sprite)
        if pick.weight is not None and pick.count is not None:
            self.error(pick, "count", f"{what}: Pick({show(pick.sprite)}) has both weight and count; weight is a share of the cells, count is an exact number, so keep one")
        elif pick.weight is not None and not (is_number(pick.weight) and 0 < pick.weight <= LARGEST_NUMBER):
            self.error(pick, "weight", f"{what}: Pick({show(pick.sprite)}) weight must be a number above 0, at most {LARGEST_NUMBER} (got {show(pick.weight)})")
        elif pick.count is not None and not (is_whole(pick.count) and pick.count >= 0):
            self.error(pick, "count", f"{what}: Pick({show(pick.sprite)}) count must be a whole number, 0 or more (got {show(pick.count)})")

    def check_bonus(self, bonus):
        if bonus is PACMAN or bonus is None:
            return
        if not isinstance(bonus, Bonus):
            self.error(self.theme, "bonus", "bonus must be Bonus(...), or None for no bonus item")
            return
        self.check_mix(bonus, "sprite", "bonus", bonus.sprite)
        if not (is_number(bonus.rate) and 0 <= bonus.rate <= 1):
            self.error(bonus, "rate", f"bonus rate must be a fraction between 0 and 1 (got {show(bonus.rate)})")

        effect = bonus.effect
        if effect is None:
            return
        if not isinstance(effect, Effect):
            self.error(bonus, "effect", "bonus effect must be Effect(steps=..., swap={...})")
            return
        if not (is_whole(effect.steps) and effect.steps >= 1):
            self.error(effect, "steps", f"effect steps must be a whole number, 1 or more (got {show(effect.steps)})")
        if not isinstance(effect.swap, dict) or not effect.swap:
            self.error(effect, "swap", 'effect swap must be a table like {"ghost": "ghost-scared"}')
            return
        for before, after in effect.swap.items():
            self.check_name(effect, "swap", "effect swap", before)
            self.check_name(effect, "swap", f"effect swap {show(before)}", after)

    # ------------------------------------------------------------------------
    # Figures
    # ------------------------------------------------------------------------

    def check_figure(self, owner, setting, what, figure):
        if not isinstance(figure, Figure):
            self.error(owner, setting, f"{what} must be Figure(...)")
            return
        if figure.sprite is None and (figure.right is None or figure.left is None):
            self.error(figure, "sprite", f"{what} needs a sprite, or both right= and left=")
        for pose in ("sprite",) + DIRECTIONS:
            name = getattr(figure, pose)
            if name is Current and pose not in ("up", "down"):
                self.error(figure, pose, f"{what} {pose}=Current: only up= and down= can keep the drawing the figure already shows")
            elif name is not None and name is not Current:
                self.check_name(figure, pose, f"{what} {pose}", name)
        if not isinstance(figure.rotate, bool):
            self.error(figure, "rotate", f"{what} rotate must be True or False")
        if figure.vars is not None and not (
                isinstance(figure.vars, dict) and all(is_text(v) for v in figure.vars.values())):
            self.error(figure, "vars", f'{what} vars must be a table of text, like {{"color": "#FF0000"}}')
        elif figure.vars is not None:
            for name, value in figure.vars.items():
                if name in FILLED_FOR_FIGURES:
                    self.error(figure, "vars", f"{what} vars {show(name)}: the renderer fills in {{{{{name}}}}} itself, so a var cannot be called that")
                elif not is_plain(value):
                    self.error(figure, "vars", f"{what} vars {show(name)}: a value {PLAIN_VALUE_HELP} (got {show(value)})")
        if figure.light is not None:
            self.check_light(figure, what, figure.light)

    def check_light(self, figure, what, light):
        if not isinstance(light, Light):
            self.error(figure, "light", f"{what} light must be Light(...)")
            return
        if not (is_number(light.reach) and 0 < light.reach <= LARGEST_NUMBER):
            self.error(light, "reach", f"{what} light reach is in cells: a number above 0, at most {LARGEST_NUMBER} (got {show(light.reach)})")
        if not (is_number(light.spread) and 0 < light.spread <= 360):
            self.error(light, "spread", f"{what} light spread is in degrees: a number above 0, at most 360 (got {show(light.spread)})")
        if not is_colour(light.color):
            self.error(light, "color", f'{what} light color must be a colour like "#ffe9a8" or "yellow" (got {show(light.color)})')
        if not is_share(light.flicker):
            self.error(light, "flicker", f"{what} light flicker must be a number from 0 to 1 (got {show(light.flicker)})")

    # ------------------------------------------------------------------------
    # Page
    # ------------------------------------------------------------------------

    def check_page(self):
        background = self.theme.background
        if background is not PACMAN:
            if not isinstance(background, Background):
                self.error(self.theme, "background", "background must be Background(dark=..., light=...)")
            else:
                for setting in ("dark", "light"):
                    value = getattr(background, setting)
                    if not is_colour(value):
                        self.error(background, setting, f'background {setting} must be a colour like "#0d1117" or "black" (got {show(value)})')

        environment = self.theme.environment
        if environment is not PACMAN:
            if not isinstance(environment, Environment):
                self.error(self.theme, "environment", 'environment must be Environment(...), like Environment(time="night")')
            else:
                if environment.time not in TIMES:
                    self.error(environment, "time", f'environment time must be "day", "dusk" or "night" (got {show(environment.time)})')
                if environment.color is not None and not is_colour(environment.color):
                    self.error(environment, "color", f'environment color must be a colour like "#0a1a55" or "navy" (got {show(environment.color)})')
                if environment.darkness is not None and not is_share(environment.darkness):
                    self.error(environment, "darkness", f"environment darkness must be a number from 0 to 1 (got {show(environment.darkness)})")

        layout = self.theme.layout
        if layout is not PACMAN:
            if not isinstance(layout, Layout):
                self.error(self.theme, "layout", "layout must be Layout(...)")
                return
            for setting, lowest in (("cell_gap", 0), ("padding", 0)):
                value = getattr(layout, setting)
                if not (is_number(value) and lowest <= value <= LARGEST_NUMBER):
                    self.error(layout, setting, f"layout {setting} must be a number from {lowest} to {LARGEST_NUMBER} (got {show(value)})")
            for setting in ("cell_size", "step_duration"):
                value = getattr(layout, setting)
                if not (is_number(value) and 0 < value <= LARGEST_NUMBER):
                    self.error(layout, setting, f"layout {setting} must be a number above 0, at most {LARGEST_NUMBER} (got {show(value)})")


# England's, Scotland's and Wales's flags are each a black flag followed by tag letters, which show nothing on their
# own: whole, they show.
FLAGS = ["\U0001F3F4" + "".join(chr(0xE0000 + ord(letter)) for letter in code) + "\U000E007F" for code in ("gbeng", "gbsct", "gbwls")]
# Characters that show nothing but that text needs: the joiners of Persian, of Indic letters and of emoji, the
# selectors that pick how the character before them is drawn (an emoji, a form of a kanji, a Mongolian letter), the
# Mongolian vowel separator, and the zero-width space that Thai, Lao, Khmer and Burmese keyboards type between words.
# A theme's text and its script may hold one where it is needed. A file's name may hold none.
UNSEEN = {"\u200b", "\u200c", "\u200d", "\u180b", "\u180c", "\u180d", "\u180e", "\u180f", *map(chr, range(0xFE00, 0xFE10)),
          *map(chr, range(0xE0100, 0xE01F0))}
# Characters that show nothing, beyond the kinds that never print, and that nothing needs: a grapheme joiner, two Khmer
# vowels, the Hangul fillers, the blank Braille cell, the hair space and the object replacement character.
INVISIBLE = {"\u034f", "\u17b4", "\u17b5", "\u115f", "\u1160", "\u3164", "\uffa0", "\u2800", "\u200a", "\ufffc"}
# Alphabets whose letters join, where a joiner keeps two letters apart (as in Persian) or together.
JOINING = ("ARABIC", "SYRIAC", "NKO", "MONGOLIAN", "SINHALA", "ADLAM", "HANIFI", "MANDAIC", "MANICHAEAN", "PSALTER", "SOGDIAN", "CHORASMIAN")
# Alphabets written without spaces between words, where a zero-width space marks where one word ends.
UNSPACED = ("THAI", "LAO", "KHMER", "MYANMAR")


def shows_nothing(character):
    """True for a character that shows nothing, or that turns or moves the text around it (a control character, a
    direction override)."""
    kind = unicodedata.category(character)
    # Not given out yet, and drawn as nothing whatever they come to be.
    ignorable = kind == "Cn" and (character == "\u2065" or "\ufff0" <= character <= "\ufff8" or "\U000e0000" <= character <= "\U000e0fff")
    return kind in ("Cc", "Cf", "Co", "Cs", "Zl", "Zp") or character in UNSEEN or character in INVISIBLE or ignorable


def hidden_at(text):
    """Where a theme's text or its script first holds a character that shows nothing where nothing needs it, or that
    turns or moves the text around it, or None.

    A joiner or selector is kept only right where a character uses one, so a run of them, or one after a plain
    letter, cannot carry hidden text. Each kanji or emoji can still carry one selector.
    """
    for flag in FLAGS:
        text = text.replace(flag, "#" * (len(flag) - 1) + "\U0001F3F4")  # whole, it shows: as the black flag, at its length
    before = base = ""  # the character before, and the last one before that is not a mark on it
    for index, character in enumerate(text):
        if character in UNSEEN:
            if not needed_after(before, character, base, text[index + 1:index + 2]):
                return index
        elif shows_nothing(character):
            return index
        before = character
        if not unicodedata.category(character).startswith("M"):
            base = character
    return None


def needed_after(before, character, base, after):
    """True when an alphabet or an emoji uses the joiner or selector `character` right after `before`: `base` is the
    last character before it that is not a mark, and `after` the one after it, or ""."""
    if character == "\u200b":
        # Between two characters that show, one of them Thai, Lao, Khmer or Burmese, whose keyboards type it between
        # words: a letter, a digit, a punctuation mark or a symbol on each side. So never at an end of the text, next
        # to a space, or in a run.
        ends, starts = base or " ", after or " "
        alphabets = {unicodedata.name(ends, "").split(" ")[0], unicodedata.name(starts, "").split(" ")[0]}
        shows = unicodedata.category(ends)[0] in "LNPS" and unicodedata.category(starts)[0] in "LNPS"
        return shows and not alphabets.isdisjoint(UNSPACED)
    if before == "" or (before.isascii() and before not in "0123456789#*"):
        return False
    name = unicodedata.name(before, "")
    ideograph = name.startswith(("CJK UNIFIED IDEOGRAPH", "CJK COMPATIBILITY IDEOGRAPH"))
    # A character this Python does not know yet is most likely a new emoji: it shows, as itself or as a box.
    emoji = before not in UNSEEN and (unicodedata.category(before) in ("So", "Sm", "Sk", "Cn") or before in "\u203c\u2049\u2139\u3030\u303d")  # and ‼ ⁉ ℹ 〰 〽
    # The last character that is not a mark is a letter, and of which alphabet. After a joiner, it is that joiner,
    # so joiners cannot take turns with marks to make a run.
    letter = base != "" and unicodedata.category(base).startswith("L")
    alphabet = unicodedata.name(base, "").split(" ")[0] if letter else ""
    if character in "\ufe0e\ufe0f":
        return emoji or before in "0123456789#*"  # a keycap, 1️⃣, starts with a digit, # or *
    if "\ufe00" <= character <= "\ufe0d":
        return ideograph or emoji
    if character >= "\U000e0100":
        return ideograph
    if "\u180b" <= character <= "\u180f":
        return name.partition(" LETTER ")[0] == "MONGOLIAN"
    # On a letter: after its virama, or right before one (Bengali র‍্য is RA, ZWJ, virama, YA), or after a letter that
    # joins, with any marks on it (a Persian ZWNJ can follow a shadda).
    virama = letter and (unicodedata.combining(before) == 9 or (before == base and unicodedata.combining(after or " ") == 9))
    return virama or alphabet in JOINING or (character == "\u200d" and (emoji or before == "\ufe0f"))


def called(character):
    """A character by its Unicode name, or by its number when it has none."""
    kind = "a control character, " if unicodedata.category(character) == "Cc" else ""
    return unicodedata.name(character, f"{kind}U+{ord(character):04X}")


def folded(name):
    """A file name as it looks, and as a Mac or Windows disk compares it: capitals, the two ways of typing an accent,
    kinds of space and letters drawn as others (a full-width ｂ, the Roman numeral ⅿ, the digraph ǉ) alike, and nothing
    that does not show. Two names that come to the same are taken for one."""
    looks = "".join(" " if character.isspace() else character for character in name if not shows_nothing(character))
    return unicodedata.normalize("NFKC", unicodedata.normalize("NFKC", looks).casefold())


def show(value):
    """A value from the script as a message shows it: text in double quotes, and long text cut short."""
    if is_text(value) and len(value) > 80:
        value = value[:79] + "…"
    return json.dumps(value, ensure_ascii=False) if is_text(value) else repr(value)[:80]


def is_text(value):
    return isinstance(value, str)


def is_plain(value):
    """True for text a {{name}} may be filled with: letters, marks and digits of any alphabet, and a few signs."""
    return js_length(value) <= LONGEST_VALUE and all(c in PLAIN_MARKS or unicodedata.category(c)[0] in "LMN" for c in value)


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def is_share(value):
    return is_number(value) and 0 <= value <= 1


def is_whole(value):
    return isinstance(value, int) and not isinstance(value, bool)


def js_length(text):
    """The length of text as the renderer counts it: JavaScript counts a character outside the first 65536 as two."""
    return sum(2 if ord(c) > 0xFFFF else 1 for c in text)


def is_colour(value):
    """True for "#rgb" and "#rrggbb" (with or without alpha), and for a colour word."""
    if not is_text(value):
        return False
    if value.startswith("#"):
        return len(value) - 1 in (3, 4, 6, 8) and all(c in string.hexdigits for c in value[1:])
    return value.isascii() and value.isalpha() and len(value) <= LONGEST_COLOUR_WORD


# ============================================================================
# The finished theme
# ============================================================================

def check_manifest(theme, manifest, base):
    """Returns the CompilerErrors in a lowered theme; an empty list means none.

    These rules are about what ends up drawn, so they need Pac-Man's parts
    filled in: a figure that keeps Pac-Man's ghost still has to give it a
    colour, and a swap only does something if a figure is drawn with its
    left-hand sprite.
    """
    errors = []
    scanned = {}  # sprite name -> the {{names}} in its markup, read once
    sprites = manifest["sprites"]
    terrain = manifest.get("terrain", {})
    collectibles = manifest["collectibles"]
    bonus = collectibles.get("bonus")
    swap = bonus.get("effect", {}).get("swap", {}) if bonus else {}

    # Where to report each part: the node the script wrote it with, or the
    # theme itself when the part is Pac-Man's.
    bonus_node = theme.bonus if isinstance(theme.bonus, Bonus) else theme
    effect_node = bonus_node.effect if isinstance(bonus_node, Bonus) and bonus_node.effect else theme
    layout_node = theme.layout if isinstance(theme.layout, Layout) else theme

    # The renderer counts Pac-Man's sprites that the theme still uses along with the theme's own.
    if len(sprites) > MOST_SPRITES:
        errors.append(error_at(theme, "sprites",
            f"with the Pac-Man sprites it still uses, the theme has {len(sprites)} sprites; the most is {MOST_SPRITES}"))

    # Pac-Man's sprites only fit Pac-Man's cell size.
    kept = [name for name in (base or {}).get("sprites", {}) if name in sprites]
    cell_size = manifest.get("layout", {}).get("cellSize", PACMAN_CELL_SIZE)
    if kept and cell_size != PACMAN_CELL_SIZE:
        errors.append(error_at(layout_node, "cell_size",
            f"cell_size is {cell_size}, but the theme still uses Pac-Man's own sprites "
            f"({', '.join(kept)}), which are drawn for a {PACMAN_CELL_SIZE}-unit cell. "
            f"Keep cell_size={PACMAN_CELL_SIZE}, or replace those sprites"))

    # A sprite drawn in a cell gets nothing filled in but {{children}}.
    cells = [
        ("walls", theme, "walls", terrain.get("wall")),
        ("floor", theme, "floor", terrain.get("floor")),
        ("pellet", theme, "pellet", collectibles["pellet"]),
        ("bonus", bonus_node, "sprite", bonus["sprite"] if bonus else None),
    ]
    for what, node, setting, mix in cells:
        for name in sorted(set(mix_names(mix))):
            missing = unfilled(sprites, name, {"children"}, False, scanned)
            if missing:
                errors.append(error_at(node, setting,
                    f'{what}: sprite "{name}" has {braces(missing)} in its markup, which only a Figure '
                    f"can fill in, so it cannot be used for {what}"))

    # A sprite drawn as a figure gets the figure's vars and its own series.
    figures = [("leader", theme.leader if isinstance(theme.leader, Figure) else theme, manifest["figures"]["leader"])]
    for i, figure in enumerate(manifest["figures"].get("followers", [])):
        node = theme.followers[i] if isinstance(theme.followers, list) else theme
        figures.append((f"followers[{i}]", node, figure))

    for what, node, figure in figures:
        filled = FILLED_FOR_FIGURES | set(figure.get("vars", {}))
        for name in sorted(set(figure_names(figure))):
            missing = unfilled(sprites, name, filled, True, scanned)
            if missing:
                errors.append(error_at(node, "vars",
                    f'{what}: sprite "{name}" has {braces(missing)} in its markup; '
                    f'give the figure vars for it, like vars={{"{cut(missing[0])}": "..."}}'))
            if name in swap:
                missing = unfilled(sprites, swap[name], filled, True, scanned)
                if missing:
                    errors.append(error_at(effect_node, "swap",
                        f'effect swap "{name}": sprite "{swap[name]}" has {braces(missing)} in its markup, '
                        f"and {what} has no vars for it"))

    # Swapping a sprite that no figure is drawn with would silently do nothing.
    drawn = sorted({name for what, node, figure in figures for name in figure_names(figure)})
    for before in swap:
        if before not in drawn:
            errors.append(error_at(effect_node, "swap",
                f'effect swap: no figure is drawn as "{before}", so swapping it would change nothing. '
                f'The figures are drawn as: {listed(drawn)}'))

    errors = by_place(errors)
    if len(errors) > MOST_ERRORS:
        errors = errors[:MOST_ERRORS] + [error_at(theme, None, "there are more errors; these are the first of them")]
    return errors


def unfilled(sprites, name, filled, use_series, scanned):
    """The {{names}} in a sprite's markup that nothing would fill in, sorted.

    scanned keeps what each sprite's markup holds, so that a sprite drawn in
    many places is read once.
    """
    spec = sprites[name]
    series = spec.get("series")
    while "from" in spec:  # a mirror is drawn with the markup of the sprite it mirrors
        name = spec["from"]
        spec = sprites[name]
        if series is None:  # and with its series, unless the mirror has its own (even an empty one)
            series = spec.get("series")
    if name not in scanned:
        # Close to how the renderer reads them, not the same: it has the last word.
        scanned[name] = set(PLACEHOLDER.findall(readable(spec.get("inline", ""))))
    needed = scanned[name] - filled
    if use_series:
        needed -= set(series or {})
    return sorted(needed)


def readable(markup):
    """Markup as the renderer reads it for placeholders: comments cut out, and &#123; read as the brace it stands for."""
    markup = without_comments(markup)
    try:
        return html.unescape(markup)
    except ValueError:  # "&#" and thousands of digits: no character, and more than Python will read as a number
        return markup


def without_comments(markup):
    """Markup with every <!-- comment --> cut out. One that is never closed takes the rest with it."""
    kept = []
    for piece in markup.split("<!--"):
        if not kept:
            kept.append(piece)
        elif "-->" in piece:
            kept.append(piece.split("-->", 1)[1])
        else:
            break
    return "".join(kept)


def braces(names):
    return listed("{{" + cut(name) + "}}" for name in names)


def cut(name):
    """A name from a drawing, short enough to quote."""
    return name if len(name) <= LONGEST_NAME else name[:LONGEST_NAME] + "…"
