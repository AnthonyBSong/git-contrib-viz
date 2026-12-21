theme = Theme(
    sprites=[
        Sprite("missing", file="sprites/missing.svg"),
        Sprite("outside", file="../parsetests/a.svg"),
        Sprite("absolute", file="/etc/tile.svg"),
        Sprite("not-svg", file="sprites/notes.txt"),
        Sprite("not-text", file=3),
    ],
)
