"""Zombie Town: Pac-Man with new artwork in almost every slot.

The drawings in sprites/ are flat placeholder tiles. Replace each file with
your own drawing and keep its name, then build theme.json:

    ./gitvizc gitviz-dsl/examples/zombie-town/theme.py
"""

from gitviz_dsl import Bonus, Effect, Figure, Pick, Sprite, Theme

theme = Theme(
    name="Zombie Town",
    description="A survivor eats hotdogs through town with zombies close behind.",

    sprites=[
        Sprite("hotdog", file="sprites/hotdog.svg", scale=0.8),
        Sprite("medkit", file="sprites/medkit.svg"),

        Sprite("grass", file="sprites/grass.svg"),
        Sprite("bush", file="sprites/bush.svg"),
        Sprite("minivan", file="sprites/minivan.svg"),
        Sprite("wrecked-car", file="sprites/wrecked-car.svg"),

        # Each figure is drawn facing right; the left-facing one is its mirror.
        Sprite("survivor-right", file="sprites/survivor.svg"),
        Sprite("survivor-left", mirror="survivor-right"),
        Sprite("zombie-right", file="sprites/zombie.svg"),
        Sprite("zombie-left", mirror="zombie-right"),
        Sprite("zombie-scared-right", file="sprites/zombie-scared.svg"),
        Sprite("zombie-scared-left", mirror="zombie-scared-right"),
    ],

    # Mostly grass, some bushes, three minivans and exactly one wrecked car.
    walls=[
        Pick("grass", weight=7),
        Pick("bush", weight=3),
        Pick("minivan", count=3),
        Pick("wrecked-car", count=1),
    ],
    # floor is not set, so the corridors stay as Pac-Man draws them.

    pellet="hotdog",

    # For 25 steps (2 seconds) after a medkit is eaten, the zombies are scared.
    bonus=Bonus("medkit", rate=0.03, effect=Effect(
        steps=25,
        swap={
            "zombie-right": "zombie-scared-right",
            "zombie-left": "zombie-scared-left",
        },
    )),

    leader=Figure(right="survivor-right", left="survivor-left"),
    followers=[
        Figure(right="zombie-right", left="zombie-left"),
        Figure(right="zombie-right", left="zombie-left"),
        Figure(right="zombie-right", left="zombie-left"),
    ],
)
