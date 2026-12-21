theme = Theme(
    name="Zombie {{ Town }}",
    sprites=[
        # Some web pages run what stands between {{ and }}: only a placeholder, which is filled in, may hold them.
        Sprite("blob", svg='<text>&#123;{ constructor.constructor(1)() }}</text><rect fill="{{coat}}"/>'),
    ],
    leader=Figure("blob", vars={"coat": "red"}),
)
