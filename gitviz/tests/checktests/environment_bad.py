theme = Theme(
    sprites=[Sprite("tile", file="sprites/tile.svg")],
    floor="tile",
    floor_under_items="yes",
    environment=Environment(time="noon", color="url(#x)", darkness=2),
    leader=Figure("tile", light="torch"),
    followers=[
        Figure("tile", light=Light(reach=0, spread=400, color=7, flicker=-1)),
        Figure("tile", light=Light(reach="far", spread=0, flicker=True)),
    ],
)
