# front is drawn going up and down, so swapping it does something.
theme = Theme(
    sprites=[
        Sprite("front", file="sprites/tile.svg"),
        Sprite("side-right", file="sprites/tile.svg"),
        Sprite("side-left", mirror="side-right"),
        Sprite("dizzy", file="sprites/tile.svg"),
    ],
    bonus=Bonus("cherry", effect=Effect(steps=5, swap={"front": "dizzy"})),
    leader=Figure("front", right="side-right", left="side-left"),
)
