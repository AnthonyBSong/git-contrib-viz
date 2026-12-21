# Python 3.9 and 3.10 cannot split this script into tokens, because of the line holding only a "\\".
# The f-string is still found, and refused, before the slow parse.
theme = Theme(
    name="Zombie Town",
    \
    description=f"{a:{b=}}",
)
