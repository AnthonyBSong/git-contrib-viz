theme = Theme(
    sprites=[Sprite("tile", file="sprites/tile.svg")],
    floor="tile",
    floor_under_items=True,
    environment=Environment(time="night", color="#0a1a55", darkness=0.5),
    leader=Figure("tile", rotate=True, light=Light(reach=3.5, spread=50, color="#ffd966", flicker=0.3)),
    followers=[Figure("tile", light=Light()), Figure("tile")],
)
