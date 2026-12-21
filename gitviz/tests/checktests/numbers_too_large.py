theme = Theme(
    layout=Layout(cell_size=10000.5, cell_gap=20000, padding=4, step_duration=10001),
    sprites=[
        Sprite("blob", svg='<rect width="14" height="14"/>', scale=101),
    ],
    walls=[Pick("blob", weight=20000)],
    follower_spacing=10001,
)
