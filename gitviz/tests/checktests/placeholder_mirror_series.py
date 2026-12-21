theme = Theme(
    sprites=[
        Sprite("eye", svg='<rect y="6" width="2" height="2" x="{{pupil}}"/>',
               series={"pupil": {"right": 4, "left": 2, "up": 4, "down": 2}}),
        # A mirror uses the series of the sprite it mirrors...
        Sprite("eye-left", mirror="eye"),
        # ...unless it has one of its own, even an empty one.
        Sprite("eye-blank", mirror="eye", series={}),
    ],
    leader=Figure(right="eye", left="eye-left", up="eye-blank"),
)
