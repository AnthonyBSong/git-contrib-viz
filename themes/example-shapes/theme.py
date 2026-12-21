"""Example Shapes: a theme that replaces every part of Pac-Man.

Copy this folder to start your own. Every drawing here is typed in place with
svg=; a theme with hand-drawn artwork points at its files instead:

    Sprite("hotdog", file="sprites/hotdog.svg")

Build theme.json from this script with:

    ./gitvizc themes/example-shapes/theme.py
"""

from gitviz_dsl import Background, Bonus, Effect, Figure, Pick, Sprite, Theme

theme = Theme(
    name="Example Shapes",
    description="A reference theme built from typed-in shapes only. Copy this to start your own.",
    author="git-contrib-viz",
    background=Background(dark="#0d1117", light="#ffffff"),

    sprites=[
        # Walls
        Sprite("block", svg='<rect x="1" y="1" width="12" height="12" rx="2" fill="#241a3d" stroke="#8b5cf6" stroke-width="1.5"/>'),
        Sprite("block-solid", svg='<rect x="1" y="1" width="12" height="12" rx="2" fill="#4c1d95" stroke="#8b5cf6" stroke-width="1.5"/>'),
        Sprite("beacon", svg='<polygon points="7,1 13,7 7,13 1,7" fill="#f472b6" stroke="#fbcfe8" stroke-width="1"/>'),

        # Floor
        Sprite("path", svg='<rect x="2" y="2" width="10" height="10" rx="2" fill="#161b22"/>'),

        # Things to eat
        Sprite("pip", svg='<rect x="5" y="5" width="4" height="4" rx="1" fill="#a78bfa">{{children}}</rect>'),
        Sprite("pip-round", svg='<circle cx="7" cy="7" r="2.5" fill="#c4b5fd">{{children}}</circle>'),
        Sprite("star", svg='<polygon points="7,0 8.8,4.8 14,5.2 10,8.6 11.2,14 7,11 2.8,14 4,8.6 0,5.2 5.2,4.8" fill="#fbbf24">{{children}}</polygon>'),

        # The leader, and how it looks after eating a star
        Sprite("arrow", svg='<polygon points="1,1 13,7 1,13 4,7" fill="#22d3ee"/>'),
        Sprite("arrow-charged", svg='<polygon points="1,1 13,7 1,13 4,7" fill="#fbbf24"/>'),

        # The followers, likewise. {{tint}} comes from each follower's vars.
        Sprite("follower", svg='<circle cx="7" cy="7" r="5" fill="{{tint}}" opacity="0.9"><animate attributeName="r" values="5;4;5" dur="0.6s" repeatCount="indefinite"/></circle>'),
        Sprite("follower-hollow", svg='<circle cx="7" cy="7" r="4" fill="none" stroke="{{tint}}" stroke-width="2"/>'),
    ],

    # Mostly blocks, some solid ones, and exactly two beacons.
    walls=[
        Pick("block", weight=6),
        Pick("block-solid", weight=2),
        Pick("beacon", count=2),
    ],
    floor="path",

    # An even mix of the two pips.
    pellet=["pip", "pip-round"],

    # For 20 steps after a star is eaten, the arrow turns gold and the
    # followers go hollow.
    bonus=Bonus("star", rate=0.02, effect=Effect(
        steps=20,
        swap={"arrow": "arrow-charged", "follower": "follower-hollow"},
    )),

    leader=Figure("arrow", rotate=True),
    followers=[
        Figure("follower", vars={"tint": "#22d3ee"}),
        Figure("follower", vars={"tint": "#0ea5e9"}),
        Figure("follower", vars={"tint": "#6366f1"}),
    ],
    follower_spacing=3,
    formation="train",
)
