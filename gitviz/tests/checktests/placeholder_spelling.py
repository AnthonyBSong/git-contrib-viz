theme = Theme(
    sprites=[
        # A {{name}} inside a comment is never drawn, so it needs nothing.
        Sprite("coin", svg='<!-- was fill="{{color}}" --><circle cx="7" cy="7" r="3" fill="gold"/>'),
        # The renderer reads a no-break space inside the braces as a space.
        Sprite("gem", svg='<circle cx="7" cy="7" r="3" fill="{{\u00a0tint\u00a0}}"/>'),
    ],
    pellet="coin",
    bonus=Bonus("gem"),
)
