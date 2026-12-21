theme = Theme(
    sprites=[Sprite("tile", file="sprites/tile.svg")],
    walls=[Pick("tile", weight=2, count=1)],
    floor=[Pick("tile", count=3)],
    pellet=[],
    bonus=Bonus(["tile", Pick("tile", weight=0), Pick("tile", count=1.5), Pick("tile", count=-1), 5]),
)
