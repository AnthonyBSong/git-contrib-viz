"""Dogs: four dogs share out a grassy yard, each collecting the bones on its own patch.

The dogs collect a bone on every day you contributed. For now the rare bonus,
Pac-Man's cherry, is a bone too, drawn a little bigger. The bones are white
and the walls green grass on dark ground, in light mode too, so the bones and
the brown dogs stand out. The dogs are drawn a little bigger than a cell, so
they are easy to follow.

Each dog is dropped somewhere on the yard and eats only the bones nearest to
it, so the dogs never meet. Pass --formation train to have them follow the
shiba instead.

The drawings in sprites/ face right; each dog's left-facing pose is its mirror
image. Build theme.json after changing anything:

    ./gitvizc gitviz-dsl/examples/dogs/theme.py
"""

from gitviz_dsl import Background, Bonus, Current, Figure, Sprite, Theme

theme = Theme(
    name="Dogs",
    description="Four dogs share out a grassy yard, each collecting the bones on its own patch.",
    # Dark in both colour schemes: on a white page the white bones would vanish.
    background=Background(dark="#0d1117", light="#0d1117"),

    sprites=[
        # The same box as Pac-Man's wall, in grass green with a darker green edge.
        Sprite("grass", svg='''<rect x="1" y="1" width="12" height="12" rx="1.5"
    fill="#3f8f3a" stroke="#24572a" stroke-width="1.5"/>'''),

        Sprite("yard", svg='''<rect x="2" y="2" width="10" height="10" rx="2" fill="#161b22"/>'''),

        # A white bone for the dots, small so that neighbouring bones do not touch,
        # and the same bone a little bigger for the bonus.
        Sprite("bone", file="sprites/bone.svg", scale=0.6),
        Sprite("big-bone", file="sprites/bone.svg", scale=0.85),

        # The dogs, half again as big as a cell. A mirror is drawn at the size
        # of the sprite it mirrors.
        Sprite("shiba", file="sprites/shiba.svg", scale=1.5),
        Sprite("shiba-left", mirror="shiba"),
        Sprite("corgi", file="sprites/corgi.svg", scale=1.5),
        Sprite("corgi-left", mirror="corgi"),
        Sprite("dachshund", file="sprites/dachshund.svg", scale=1.5),
        Sprite("dachshund-left", mirror="dachshund"),
        Sprite("german", file="sprites/german.svg", scale=1.5),
        Sprite("german-left", mirror="german"),
    ],

    walls="grass",
    floor="yard",
    pellet="bone",
    bonus=Bonus("big-bone", rate=0.025),

    # Dogs have a clear top, so they do not turn. Going up or down, a dog keeps
    # facing the way it already faces.
    leader=Figure(right="shiba", left="shiba-left", up=Current, down=Current),
    followers=[
        Figure(right="corgi", left="corgi-left", up=Current, down=Current),
        Figure(right="dachshund", left="dachshund-left", up=Current, down=Current),
        Figure(right="german", left="german-left", up=Current, down=Current),
    ],
    follower_spacing=4,  # used with --formation train
    formation="split",
)
