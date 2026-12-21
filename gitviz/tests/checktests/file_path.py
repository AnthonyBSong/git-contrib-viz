from gitviz_dsl import Figure, Sprite, Theme

# A path is looked at only when it is short enough to be one.
theme = Theme(
    name="Long way round",
    sprites=[
        Sprite("blob", file="art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/art/blob.svg"),
        Sprite("spot", file="/somewhere/else/spot.svg"),
        Sprite("note", file="notes.txt"),
    ],
    leader=Figure("blob"),
)
