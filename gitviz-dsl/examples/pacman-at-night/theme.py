"""Pac-Man at Night: Pac-Man with the lights out.

Three settings and nothing else: the maze floor runs under the dots, it is
night, and Pac-Man carries a torch that flickers. Everything this script does
not mention stays as Pac-Man has it.

    ./gitvizc gitviz-dsl/examples/pacman-at-night/theme.py
"""

from gitviz_dsl import Environment, Figure, Light, Theme

theme = Theme(
    name="Pac-Man at Night",
    floor_under_items=True,
    environment=Environment(time="night"),
    leader=Figure("pacman", rotate=True, light=Light(reach=4, flicker=0.3)),
)
