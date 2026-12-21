theme = Theme(
    sprites=[Sprite("tile", file="sprites/tile.svg")],
    leader=Figure(),
    followers=[
        Figure(right="tile"),
        Figure("tile", rotate="yes"),
        Figure("tile", vars={"size": 3}),
        Figure("tile", up="nope"),
        "tile",
    ],
)
