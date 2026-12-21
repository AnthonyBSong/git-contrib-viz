theme = Theme(
    sprites=[
        Sprite("dog-right", file="sprites/tile.svg", scale=0.5),
        Sprite("dog-left", mirror="dog-right", scale=0.5),
    ],
    leader=Figure(right="dog-right", left="dog-left"),
)
