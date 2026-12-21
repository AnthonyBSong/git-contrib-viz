theme = Theme(
    sprites=[
        Sprite("blob", svg='<circle cx="7" cy="7" r="6" fill="{{color}}"/>'),
        Sprite("eyes", svg='<rect x="{{look}}" width="2" height="2" fill="{{color}}"/>',
               series={"look": {"right": 8, "left": 2, "up": 8, "down": 2}}),
        Sprite("eyes-left", mirror="eyes"),
    ],
    leader=Figure("blob"),
    followers=[
        Figure("blob", vars={"color": "#ff0000"}),
        Figure(right="eyes", left="eyes-left"),
        Figure(right="eyes", left="eyes-left", vars={"color": "#0000ff"}),
    ],
)
