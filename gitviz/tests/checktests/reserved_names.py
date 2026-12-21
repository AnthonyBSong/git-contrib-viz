from gitviz_dsl import Figure, Sprite, Theme

# The renderer fills in {{children}}, {{keyTimes}} and {{dur}} itself.
theme = Theme(
    name="Taken",
    sprites=[
        Sprite("walker", svg='<rect width="14" height="14"><animate attributeName="x" values="{{step}}" keyTimes="{{keyTimes}}" dur="{{dur}}s"/></rect>',
               series={"step": {"right": 1, "left": 2, "up": 3, "down": 4},
                       "dur": {"right": 1, "left": 2, "up": 3, "down": 4}}),
    ],
    leader=Figure("walker", vars={"keyTimes": "0;1", "children": "x"}),
)
