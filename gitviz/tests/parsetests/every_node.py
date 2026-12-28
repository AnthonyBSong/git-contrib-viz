"""Uses every node class and every kind of value a script may hold."""

from gitviz_dsl import Background, Bonus, Effect, Environment, Figure, Layout, Light, Pick, Sprite, Theme

theme = Theme(
    name="Every Node",
    description="One of everything",
    author="someone",
    homepage="https://example.com",
    sprites=[
        Sprite("a", file="sprites/a.svg", scale=0.75),
        Sprite("b", svg="<rect width='14' height='14'/>"),
        Sprite("c", mirror="a"),
        Sprite("d", svg="<circle r='{{size}}'/>", series={"size": {"right": 1, "left": 2, "up": -3, "down": 4.5}}),
    ],
    walls=["a", Pick("b", weight=2), Pick("c", count=1)],
    floor=None,
    pellet="a",
    bonus=Bonus("b", rate=0.1, effect=Effect(steps=10, swap={"a": "b"})),
    leader=Figure("a", rotate=True, light=Light(reach=2.5, spread=90, color="#ffffff", flicker=0.25)),
    followers=[
        Figure(right="a", left="c", up="b", down="d", vars={"color": "#fff"}),
        Figure("b", rotate=False),
    ],
    follower_spacing=2,
    formation="single",
    background=Background(dark="#000000", light="#ffffff"),
    layout=Layout(cell_size=16, cell_gap=1, padding=10, step_duration=0.1),
    floor_under_items=True,
    environment=Environment(time="dusk", color="#101010", darkness=0.5),
)
