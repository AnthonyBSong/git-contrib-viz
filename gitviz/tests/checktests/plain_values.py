theme = Theme(
    sprites=[
        Sprite("blob", svg='<rect width="14" height="14" fill="{{tint}}" x="{{shift}}"/>',
               series={"shift": {"right": 1, "left": "-1", "up": "0;1", "down": "url(https://example.com/a)"}}),
    ],
    leader=Figure("blob", vars={"tint": "#ff0000"}),
    followers=[
        Figure("blob", vars={"tint": "dark red"}),
        Figure("blob", vars={"tint": 'red"/><script>alert(1)</script>'}),
        Figure("blob", vars={"tint": "rgb(255, 0, 0)"}),
        Figure("blob", vars={"tint": "赤 rouge été"}),
    ],
)
