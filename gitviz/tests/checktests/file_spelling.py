from gitviz_dsl import Figure, Sprite, Theme

# A Mac or Windows disk finds a file whatever its capitals, and whichever way an accent is typed. Linux, where
# GitHub runs the Action, does not, so a name has to be written as it is on disk. "cafe\u0301" is the é of the
# file on disk, typed as an e and an accent.
theme = Theme(
    name="Spelling",
    sprites=[
        Sprite("folder", file="Sprites/tile.svg"),
        Sprite("file", file="sprites/Tile.SVG"),
        Sprite("accent", file="sprites/cafe\u0301.svg"),
        Sprite("backslash", file="sprites\\tile.svg"),
        Sprite("right", file="sprites/caf\u00e9.svg"),
    ],
    leader=Figure("right"),
)
