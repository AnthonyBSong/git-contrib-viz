"""Apocalypse: at night, a survivor with a torch gathers hot dogs along the road through a dead town, four zombies close behind.

The road is every day somebody walks: the survivor picks up a hot dog on
every day you contributed and, now and then, a lifepack, which is this theme's
cherry. Most days without a contribution that nobody walks over are houses, with
a yard of grass here and there; the renderer breaks a large block of them up
with a bit of road.

It is night, so the whole chart is dark, and the survivor's torch shows what is
ahead of them. The torch flickers a little.

The survivor and the zombie are drawn from above, facing right, so they turn to
face where they walk. Build theme.json after changing anything, then draw:

    ./gitvizc apocalypse-theme/theme.py
    git-viz --theme ./apocalypse-theme --user YOUR_NAME --token "$GH_TOKEN"

The folder is found by its path. To use the bare name, apocalypse-theme, copy
the folder into themes/ of the repository the Action runs in.
"""

from gitviz_dsl import Background, Bonus, Environment, Figure, Light, Pick, Sprite, Theme

theme = Theme(
    name="Apocalypse",
    description="At night, a survivor with a torch gathers hot dogs along the road through a dead town, four zombies close behind.",

    # The colour between the paving stones, in dark mode and in light: it shows in the gaps and round the chart.
    background=Background(dark="#605342", light="#605342"),
    # Night lays a deep blue darkness over everything. Try time="dusk", or darkness=0.8 for a blacker night.
    environment=Environment(time="night"),

    sprites=[
        # The road and the three houses are pixel art by drummyfish, given to the public domain (CC0):
        #     https://opengameart.org/content/top-down-rpg-mockup-scene
        Sprite("road", file="sprites/road.svg"),
        Sprite("house", file="sprites/house.svg", scale=1.1),
        Sprite("house2", file="sprites/house2.svg", scale=1.1),
        Sprite("house3", file="sprites/house3.svg", scale=1.1),

        # Yards. grass2 has flowers in it. (grass.svg and grass5.svg are in sprites/ too, and not used.)
        Sprite("grass2", file="sprites/grass2.svg"),
        Sprite("grass3", file="sprites/grass3.svg"),
        Sprite("grass4", file="sprites/grass4.svg"),

        # The hot dog is pixel art by thekingphoenix, given to the public domain (CC0), shrunk to a cell's 14 x 14:
        #     https://opengameart.org/content/icons-food
        Sprite("hotdog", file="sprites/hotdog.svg"),

        # The lifepack is pixel art by Kipperfalcon, given to the public domain (CC0):
        #     https://opengameart.org/content/medicine-pack-16x16
        # (food.svg in sprites/, a drumstick from their food pack, was this theme's food before, and is not used:
        #     https://opengameart.org/content/food-pack-16x16 )
        Sprite("lifepack", file="sprites/lifepack.svg", scale=1.1),

        # Each figure's file is a square around the middle of its body, which is
        # where it turns, so most of the square is empty and the scale is large.
        # The zombie's shoulders come out as wide as a cell, and the survivor's
        # a little wider; the arms reach past that.
        Sprite("survivor", file="sprites/survivor.svg", scale=2.5),
        Sprite("zombie", file="sprites/zombie.svg", scale=1.25),
    ],

    # Four houses in five, and a yard for the fifth.
    walls=[
        Pick("house", weight=4),
        Pick("house2", weight=4),
        Pick("house3", weight=4),
        Pick("grass3", weight=1),
        Pick("grass4", weight=1),
        Pick("grass2", weight=1),
    ],
    floor="road",
    floor_under_items=True,  # the road runs under the hot dogs and the lifepacks too

    pellet="hotdog",
    bonus=Bonus("lifepack", rate=0.025),

    # The torch: a narrow yellow beam three and a half cells long, dimming by up to 30% on a step now and then.
    # spread is how wide the beam is, in degrees.
    leader=Figure("survivor", rotate=True, light=Light(reach=3.5, spread=34, color="#ffd966", flicker=0.3)),
    followers=[
        Figure("zombie", rotate=True),
        Figure("zombie", rotate=True),
        Figure("zombie", rotate=True),
        Figure("zombie", rotate=True),
    ],
)
