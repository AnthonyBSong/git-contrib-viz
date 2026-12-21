# Every direction is given, so front is never drawn and the swap would do nothing.
theme = Theme(
    sprites=[
        Sprite("front", file="sprites/tile.svg"),
        Sprite("side-right", file="sprites/tile.svg"),
        Sprite("side-left", mirror="side-right"),
        Sprite("dizzy", file="sprites/tile.svg"),
    ],
    bonus=Bonus("cherry", effect=Effect(steps=5, swap={"front": "dizzy"})),
    leader=Figure("front", right="side-right", left="side-left", up="side-right", down="side-left"),
)
