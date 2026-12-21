theme = Theme(
    sprites=[
        Sprite("zombie-right", file="sprites/tile.svg"),
        Sprite("zombie-left", mirror="zombie-right"),
        Sprite("scared", file="sprites/tile.svg"),
    ],
    bonus=Bonus("cherry", effect=Effect(steps=10, swap={
        "zombie-right": "scared",
        "ghost": "scared",
        "zombi-left": "scared",
        "zombie-left": "scarred",
    })),
    followers=[Figure(right="zombie-right", left="zombie-left")],
)
