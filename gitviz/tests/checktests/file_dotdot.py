from gitviz_dsl import Figure, Sprite, Theme

# Once downloaded, the theme folder can have any name, so a path that goes up out of it and comes back in through
# its name works only for whoever keeps the name. A path that goes up and down inside it is refused just the same.
theme = Theme(
    name="Dots",
    sprites=[
        Sprite("back-in", file="../checktests/sprites/tile.svg"),
        Sprite("up-and-down", file="sprites/../sprites/tile.svg"),
        Sprite("right", file="sprites/tile.svg"),
    ],
    leader=Figure("right"),
)
