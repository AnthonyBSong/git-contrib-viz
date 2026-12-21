theme = Theme(
    sprites=[Sprite("tile", file="sprites/tile.svg")],
    walls=None,
    floor=None,
    pellet="tile",
    bonus=None,
    leader=Figure("tile"),
    followers=[],
    formation="single",
    layout=Layout(cell_size=20),
)
