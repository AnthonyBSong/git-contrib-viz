# Pac-Man's ghost takes its colour from the figure's vars.
theme = Theme(
    followers=[
        Figure("ghost"),
        Figure("ghost", vars={"color": "#00ff00"}),
    ],
)
