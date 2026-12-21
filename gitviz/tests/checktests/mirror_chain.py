theme = Theme(
    sprites=[
        Sprite("m0", svg='<rect width="14" height="14"/>'),
        Sprite("m1", mirror="m0"),
        Sprite("m2", mirror="m1"),
        Sprite("m3", mirror="m2"),
        Sprite("m4", mirror="m3"),
        Sprite("m5", mirror="m4"),
        Sprite("m6", mirror="m5"),
        Sprite("m7", mirror="m6"),
        Sprite("m8", mirror="m7"),
        Sprite("m9", mirror="m8"),
        Sprite("m10", mirror="m9"),
    ],
    walls=["m8", "m10"],
)
