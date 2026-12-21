theme = Theme(
    name="Valid Files",
    sprites=[
        Sprite("tile", file="sprites/tile.svg", scale=0.8),
        Sprite("tile-left", mirror="tile"),
        Sprite("tile-left-again", mirror="tile-left"),
    ],
    walls=["tile", Pick("tile-left", weight=2), Pick("tile-left-again", count=1)],
    floor=None,
    pellet="tile",
    bonus=Bonus("tile", rate=0.5, effect=Effect(steps=3, swap={"tile": "tile-left", "ghost": "tile"})),
    leader=Figure(right="tile", left="tile-left"),
)
