theme = Theme(
    sprites=[
        Sprite("no-source"),
        Sprite("two-sources", file="sprites/tile.svg", svg="<rect/>"),
        Sprite("svg-not-text", svg=5),
        Sprite("bad-scale", file="sprites/tile.svg", scale=0),
        Sprite("bad-series", svg="<rect/>", series={"x": {"right": 1, "left": 2}}),
        Sprite(7, file="sprites/tile.svg"),
    ],
)
