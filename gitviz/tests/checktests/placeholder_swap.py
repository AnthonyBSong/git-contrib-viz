# Pac-Man has no vars, so he cannot be swapped for the ghost.
theme = Theme(
    bonus=Bonus("cherry", effect=Effect(steps=10, swap={"pacman": "ghost"})),
)
