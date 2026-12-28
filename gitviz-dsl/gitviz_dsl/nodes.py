"""Node classes for the gitviz theme language.

A theme script is one expression built from these classes:

    theme = Theme(
        name="Zombie Town",
        sprites=[Sprite("hotdog", file="sprites/hotdog.svg")],
        pellet="hotdog",
    )

Every class here only stores what it was given. The compiler (gitviz/compiler)
reads a script into these nodes, checks them, and writes theme.json. The
arguments each class takes are the whole language: to add a setting, add an
argument here and teach the checker and the lowering about it.
"""


# ============================================================================
# Base
# ============================================================================

class Node:
    """Base class for every node."""

    line = 0  # 1-based line of the script the node was written on; 0 when unknown
    column = 0  # 1-based column, likewise
    places = {}  # where each setting was written: {"walls": (line, column)}

    def __repr__(self):
        return type(self).__name__ + "(...)"


class _KeepPacman:
    """The value of a Theme setting the script did not mention."""

    def __repr__(self):
        return "PACMAN"


PACMAN = _KeepPacman()
"""Keep what Pac-Man has. The default for most Theme settings."""


class _Current:
    """What a Figure's up= or down= is set to, to keep the drawing the figure already shows."""

    def __repr__(self):
        return "Current"


Current = _Current()
"""Going this way, keep the drawing the figure already shows: Figure(..., up=Current)."""


# ============================================================================
# Artwork
# ============================================================================

class Sprite(Node):
    """One drawing, and the name the rest of the theme calls it by.

    Give exactly one of:
      file    an SVG file, as a path relative to the theme folder
      svg     SVG markup typed in place, drawn in the cell's own box
              (14 x 14 unless Layout changes cell_size)
      mirror  the name of another sprite, to draw flipped left-to-right,
              at the same size
    """

    def __init__(self, name, file=None, svg=None, mirror=None, scale=None, series=None):
        self.name = name
        self.file = file
        self.svg = svg
        self.mirror = mirror
        self.scale = scale  # size inside the cell: 1 (the default) fills it, 0.75 leaves a margin
        self.series = series  # advanced: {{placeholder}} values per direction


class Pick(Node):
    """One sprite in a mix. Give weight or count, not both.

      weight  this sprite's share of the cells (default 1)
      count   exactly this many cells, scattered at random
    """

    def __init__(self, sprite, weight=None, count=None):
        self.sprite = sprite
        self.weight = weight
        self.count = count


# ============================================================================
# Collectibles
# ============================================================================

class Bonus(Node):
    """The rare collectible. Pac-Man's is the cherry."""

    def __init__(self, sprite, rate=0.025, effect=None):
        self.sprite = sprite  # a sprite name, or a list to mix
        self.rate = rate  # fraction of active days that hold a bonus, 0 to 1
        self.effect = effect  # an Effect, or None


class Effect(Node):
    """What changes for a while after a bonus is eaten: by the leader, or in split by any figure."""

    def __init__(self, steps, swap):
        self.steps = steps  # how many steps it lasts; a step is Layout's step_duration
        self.swap = swap  # {"drawn as": "drawn as instead"}, by sprite name


# ============================================================================
# Figures
# ============================================================================

class Figure(Node):
    """Something that walks the path: the leader, or a follower.

    Give one sprite for every direction, or a sprite per direction. A direction
    that is not given is drawn with sprite. With no sprite, up is drawn as right
    and down as left.

    up=Current or down=Current keeps whatever drawing the figure shows when it
    turns that way: a zombie walking left that turns up stays facing left. When the
    animation starts, a figure faces the way it faced at the end.
    """

    def __init__(self, sprite=None, right=None, left=None, up=None, down=None,
                 rotate=False, vars=None, light=None):
        self.sprite = sprite
        self.right = right
        self.left = left
        self.up = up
        self.down = down
        self.rotate = rotate  # True spins the drawing to face where it is going
        self.vars = vars  # advanced: {"placeholder": "value"} for its sprites
        self.light = light  # a Light the figure carries, or None


class Light(Node):
    """A light a figure carries: a beam toward where it is going on each step, and a little glow round the figure.

    It shows what it falls on through the dark of Environment(time="night"), and
    tints it. Light() is a torch: a narrow, steady, warm beam.
    """

    def __init__(self, reach=3, spread=45, color="#ffe9a8", flicker=0):
        self.reach = reach  # how far the beam shines, in cells
        self.spread = spread  # how wide the beam is, in degrees; 360 is a glow all round
        self.color = color
        self.flicker = flicker  # 0 is steady; 0.3 dims it by up to 30% on steps picked at random


# ============================================================================
# Page
# ============================================================================

class Background(Node):
    """Page colour for GitHub's dark and light modes."""

    def __init__(self, dark="#0d1117", light="#ffffff"):
        self.dark = dark
        self.light = light


class Environment(Node):
    """When the chart is seen: by day, at dusk or at night.

    Dusk and night lay darkness over the whole chart, figures and all, and the
    lights that figures carry shine through it. Each time has its own colour and
    darkness; give color or darkness to change one.
    """

    def __init__(self, time="day", color=None, darkness=None):
        self.time = time  # "day", "dusk" or "night"
        self.color = color  # the colour of the dark; None keeps the time's own
        self.darkness = darkness  # 0 changes nothing, 1 hides all that no light falls on; None keeps the time's own


class Layout(Node):
    """Grid sizes, in SVG units, and animation speed."""

    def __init__(self, cell_size=14, cell_gap=2, padding=20, step_duration=0.08):
        self.cell_size = cell_size
        self.cell_gap = cell_gap
        self.padding = padding  # border around the grid
        self.step_duration = step_duration  # seconds per step


# ============================================================================
# Theme
# ============================================================================

class Theme(Node):
    """A whole theme. Anything left out stays as Pac-Man has it."""

    def __init__(self, name=None, description=None, author=None, homepage=None,
                 sprites=(), walls=PACMAN, floor=PACMAN, pellet=PACMAN, bonus=PACMAN,
                 leader=PACMAN, followers=PACMAN, follower_spacing=PACMAN,
                 formation=PACMAN, background=PACMAN, layout=PACMAN,
                 floor_under_items=PACMAN, environment=PACMAN):
        self.name = name  # the title; defaults to the theme folder's name
        self.description = description
        self.author = author
        self.homepage = homepage
        self.sprites = sprites  # list of Sprite
        self.walls = walls  # sprite name, list to mix, or None to draw nothing
        self.floor = floor  # likewise
        self.pellet = pellet  # sprite name, or list to mix
        self.bonus = bonus  # a Bonus, or None for no bonus item
        self.leader = leader  # a Figure
        self.followers = followers  # list of Figure
        self.follower_spacing = follower_spacing  # steps between figures in a train
        self.formation = formation  # "single", "train" or "split"
        self.background = background  # a Background
        self.layout = layout  # a Layout
        self.floor_under_items = floor_under_items  # True draws the floor under the pellets and the bonus too: a road
        self.environment = environment  # an Environment: the time of day
