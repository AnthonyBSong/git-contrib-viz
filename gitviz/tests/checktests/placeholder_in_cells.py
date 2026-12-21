theme = Theme(
    sprites=[
        Sprite("tinted", svg='<rect width="14" height="14" fill="{{tint}}"/>'),
        Sprite("tinted-left", mirror="tinted"),
        Sprite("plain", svg='<circle cx="7" cy="7" r="3">{{children}}</circle>'),
    ],
    walls="ghost",
    floor=["plain", "tinted-left"],
    pellet="plain",
    bonus=Bonus("tinted"),
)
