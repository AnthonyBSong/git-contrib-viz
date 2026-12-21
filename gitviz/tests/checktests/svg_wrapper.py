theme = Theme(
    sprites=[
        Sprite("blob", svg='<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="{{color}}"/></svg>'),
        Sprite("plain", svg='<circle cx="7" cy="7" r="5" fill="{{color}}"/>'),
    ],
    followers=[Figure("blob", vars={"color": "#ff0000"}), Figure("plain", vars={"color": "#00ff00"})],
)
