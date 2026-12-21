"""Blue Dots: Pac-Man with one thing changed.

Everything this script does not mention stays as Pac-Man has it.

    ./gitvizc gitviz-dsl/examples/blue-dots/theme.py
"""

from gitviz_dsl import Sprite, Theme

theme = Theme(
    name="Blue Dots",
    sprites=[
        Sprite("blue-dot", svg='<circle cx="7" cy="7" r="3.5" fill="#3b82f6"/>'),
    ],
    pellet="blue-dot",
)
