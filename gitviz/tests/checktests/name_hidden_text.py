from gitviz_dsl import Figure, Sprite, Theme

# The name, description, author and homepage are printed in logs and lists of themes, where a character that does
# not show could turn the text round or hide words in it. Scotland's flag, an emoji's joiner, a Persian one (after a
# letter, or a shadda on one), Bengali's before a virama and a Mongolian vowel separator are fine: each stands where
# its alphabet or emoji uses it, and a description may run over lines. A run of selectors is not, nor a character that
# is not given out yet but is drawn as nothing.
theme = Theme(
    name="Zombie \u202edetroppus ton\u202c",
    description="Fine: \U0001F3F4\U000E0067\U000E0062\U000E0073\U000E0063\U000E0074\U000E007F, \U0001F469\u200d\U0001F4BB, \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645, \u0628\u0646\u0651\u200c\u0647\u0627,\n\u09b0\u200d\u09cd\u09af\u09be\u09b2\u09bf and \u182c\u1820\u1837\u180e\u1820",
    author="Not fine\u2065",
    homepage="https://example.com/\u732b\U000e0100\U000e0101",
    sprites=[Sprite("right", svg='<rect width="14" height="14"/>')],
    leader=Figure("right"),
)
