theme = Theme(
    sprites=[
        Sprite("tree_", svg="<g/>"),
        Sprite("\u30be\u30f3\u30d3", svg="<g/>"),
        Sprite("small-dot", mirror="dot", scale=0.5),
    ],
    # Not reported a second time as sprites that do not exist.
    walls=["tree_", "small-dot"],
    pellet="\u30be\u30f3\u30d3",
)
