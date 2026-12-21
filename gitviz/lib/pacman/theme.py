"""Pac-Man, written in the theme language.

This is the base every other theme starts from: whatever a theme script leaves
out is filled in from here. It has to draw exactly what the renderer's built-in
"pacman" theme draws (packages/theme/src/builtin/pacman.ts); scripts/test.js
checks that it does.

After changing this file, rebuild theme.json beside it:

    ./gitvizc gitviz/lib/pacman/theme.py
"""

from gitviz_dsl import Background, Bonus, Figure, Sprite, Theme

theme = Theme(
    name="Pac-Man",
    description="Pac-Man eats dots and cherries with four ghosts trailing behind.",
    background=Background(dark="#0d1117", light="#ffffff"),

    sprites=[
        # The blue-outlined maze wall.
        Sprite("wall", svg='''<rect x="1" y="1" width="12" height="12" rx="1.5"
    fill="#0f1b3d" stroke="#3b82f6" stroke-width="1.5"/>'''),

        Sprite("floor", svg='''<rect x="2" y="2" width="10" height="10" rx="2" fill="#161b22"/>'''),

        # {{children}} is where the renderer puts the animation that makes a
        # collectible vanish when it is eaten.
        Sprite("dot", svg='''<circle cx="7" cy="7" r="3.5" fill="#FFD700">{{children}}</circle>'''),

        Sprite("cherry", svg='''<g>
    {{children}}
    <rect x="6" y="0" width="2" height="1" fill="#3a7d44"/>
    <rect x="5" y="1" width="1" height="1" fill="#3a7d44"/><rect x="8" y="1" width="1" height="1" fill="#3a7d44"/>
    <rect x="4" y="2" width="1" height="1" fill="#3a7d44"/><rect x="9" y="2" width="1" height="1" fill="#3a7d44"/>
    <rect x="3" y="3" width="1" height="1" fill="#3a7d44"/><rect x="10" y="3" width="1" height="1" fill="#3a7d44"/>
    <rect x="2" y="4" width="3" height="1" fill="#cc1100"/><rect x="9" y="4" width="3" height="1" fill="#cc1100"/>
    <rect x="1" y="5" width="5" height="3" fill="#cc1100"/><rect x="8" y="5" width="5" height="3" fill="#cc1100"/>
    <rect x="2" y="8" width="3" height="1" fill="#cc1100"/><rect x="9" y="8" width="3" height="1" fill="#cc1100"/>
    <rect x="2" y="5" width="1" height="1" fill="#ff5555"/><rect x="9" y="5" width="1" height="1" fill="#ff5555"/>
  </g>'''),

        # Facing right; the mouth chomps on its own clock.
        Sprite("pacman", svg='''<path fill="#FFD700">
        <animate attributeName="d"
          values="M7,7 L13,4 A6,6 0,1,0 13,10 Z;M7,7 L13,6.8 A6,6 0,1,0 13,7.2 Z;M7,7 L13,4 A6,6 0,1,0 13,10 Z"
          dur="0.3s" repeatCount="indefinite"/>
      </path>'''),

        # One ghost for all four: {{color}} comes from each follower's vars, and
        # the pupils slide to look where the ghost is heading.
        Sprite("ghost",
            series={
                "pupilLeft": {"right": 4, "left": 2, "up": 4, "down": 2},
                "pupilRight": {"right": 10, "left": 8, "up": 10, "down": 8},
            },
            svg='''<!-- Top dome -->
    <rect x="4"  y="0" width="6"  height="1" fill="{{color}}"/>
    <rect x="3"  y="1" width="8"  height="1" fill="{{color}}"/>
    <rect x="2"  y="2" width="10" height="1" fill="{{color}}"/>
    <rect x="1"  y="3" width="12" height="1" fill="{{color}}"/>
    <!-- Eye-row body (left edge, centre, right edge) -->
    <rect x="1"  y="4" width="1"  height="4" fill="{{color}}"/>
    <rect x="5"  y="4" width="3"  height="4" fill="{{color}}"/>
    <rect x="11" y="4" width="2"  height="4" fill="{{color}}"/>
    <!-- Main body rows 8-10 -->
    <rect x="1"  y="8" width="12" height="3" fill="{{color}}"/>
    <!-- Skirt: 3 feet bases (row 11) -->
    <rect x="1"  y="11" width="3" height="1" fill="{{color}}"/>
    <rect x="5"  y="11" width="3" height="1" fill="{{color}}"/>
    <rect x="9"  y="11" width="3" height="1" fill="{{color}}"/>
    <!-- Skirt: 3 feet tips (row 12) -->
    <rect x="1"  y="12" width="2" height="1" fill="{{color}}"/>
    <rect x="5"  y="12" width="2" height="1" fill="{{color}}"/>
    <rect x="9"  y="12" width="2" height="1" fill="{{color}}"/>
    <!-- Left eye white -->
    <rect x="2" y="4" width="3" height="4" fill="white"/>
    <!-- Left pupil — 2 when facing left, 4 when facing right -->
    <rect y="6" width="1" height="2" fill="#1a1a1a">
      <animate attributeName="x" values="{{pupilLeft}}"
        keyTimes="{{keyTimes}}" dur="{{dur}}s" repeatCount="indefinite" calcMode="discrete"/>
    </rect>
    <!-- Right eye white -->
    <rect x="8" y="4" width="3" height="4" fill="white"/>
    <!-- Right pupil — 8 when facing left, 10 when facing right -->
    <rect y="6" width="1" height="2" fill="#1a1a1a">
      <animate attributeName="x" values="{{pupilRight}}"
        keyTimes="{{keyTimes}}" dur="{{dur}}s" repeatCount="indefinite" calcMode="discrete"/>
    </rect>'''),
    ],

    walls="wall",
    floor="floor",
    pellet="dot",
    bonus=Bonus("cherry", rate=0.025),

    # Pac-Man is round, so turning him to face where he is going looks right.
    leader=Figure("pacman", rotate=True),
    followers=[
        Figure("ghost", vars={"color": "#FF0000"}),  # blinky
        Figure("ghost", vars={"color": "#FFB8FF"}),  # pinky
        Figure("ghost", vars={"color": "#FFD700"}),  # clyde
        Figure("ghost", vars={"color": "#29ABE2"}),  # inky
    ],
    follower_spacing=4,
    formation="train",
)
