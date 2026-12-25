from gitviz_dsl import Current, Figure, Sprite, Theme

# Going up or down, a figure can keep the drawing it already shows. Right and
# left need drawings: a left profile can be a file of its own.
theme = Theme(
    name="Current",
    sprites=[
        Sprite("walker-right", file="sprites/tile.svg"),
        Sprite("walker-left", file="sprites/tile.svg"),
        Sprite("walker-up", file="sprites/tile.svg"),
    ],
    leader=Figure(right="walker-right", left="walker-left", up="walker-up", down=Current),
    followers=[
        Figure("walker-right", up=Current, down=Current, rotate=True),
        Figure(right=Current, left="walker-left"),
        Figure(sprite=Current),
        Figure(right="walker-right", left="walker-left", up="Current"),
    ],
)
