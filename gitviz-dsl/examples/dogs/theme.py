"""Dogs: a shiba leads the pack through a yard of bones.

The dogs collect a bone on every day you contributed. For now the rare bonus,
Pac-Man's cherry, is a bone too, drawn a little bigger. The boxes are light
brown: the average colour of the four dogs (#844d36), lightened.

The drawings in sprites/ face right; each dog's left-facing pose is its mirror
image. Build theme.json after changing anything:

    ./gitvizc gitviz-dsl/examples/dogs/theme.py
"""

from gitviz_dsl import Background, Bonus, Figure, Sprite, Theme

theme = Theme(
    name="Dogs",
    description="A shiba leads the pack through the yard, collecting bones.",
    background=Background(dark="#0d1117", light="#ffffff"),

    sprites=[
        # The same box as Pac-Man's wall, in light brown with a dark brown edge.
        Sprite("box", svg='''<rect x="1" y="1" width="12" height="12" rx="1.5"
    fill="#c08a5e" stroke="#5a3424" stroke-width="1.5"/>'''),

        Sprite("yard", svg='''<rect x="2" y="2" width="10" height="10" rx="2" fill="#161b22"/>'''),

        # A bone for the dots, a little small so neighbouring bones do not touch,
        # and the same bone at full size for the bonus.
        Sprite("bone", file="sprites/bone.svg", scale=0.75),
        Sprite("big-bone", file="sprites/bone.svg"),

        Sprite("shiba", file="sprites/shiba.svg"),
        Sprite("shiba-left", mirror="shiba"),
        Sprite("corgi", file="sprites/corgi.svg"),
        Sprite("corgi-left", mirror="corgi"),
        Sprite("dachshund", file="sprites/dachshund.svg"),
        Sprite("dachshund-left", mirror="dachshund"),
        Sprite("german", file="sprites/german.svg"),
        Sprite("german-left", mirror="german"),
    ],

    walls="box",
    floor="yard",
    pellet="bone",
    bonus=Bonus("big-bone", rate=0.025),

    # Dogs have a clear top, so they do not turn: going up they face right, and
    # going down they face left.
    leader=Figure(right="shiba", left="shiba-left"),
    followers=[
        Figure(right="corgi", left="corgi-left"),
        Figure(right="dachshund", left="dachshund-left"),
        Figure(right="german", left="german-left"),
    ],
    follower_spacing=4,
    formation="train",
)
