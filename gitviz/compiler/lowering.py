"""Stage 3: turn a checked theme into the manifest that becomes theme.json.

This is where "start from Pac-Man" happens. Every setting the script left out
is taken from the base manifest, and then only the sprites the finished theme
actually draws are kept, so nothing of Pac-Man is left behind that the theme
does not use.

The manifest format is documented in docs/themes.md.
"""

from gitviz_dsl.nodes import PACMAN, Current


def lower(theme, base, folder_name):
    """Returns the manifest for a checked theme, as plain dicts and lists.

    base is the Pac-Man manifest to start from, or None for Pac-Man itself.
    folder_name is the theme's id: the renderer finds a theme by its folder.
    """
    base = base or {}
    base_terrain = base.get("terrain", {})
    base_collectibles = base.get("collectibles", {})
    base_figures = base.get("figures", {})

    terrain = without_none({
        "wall": keep_or(theme.walls, base_terrain.get("wall"), lower_mix),
        "floor": keep_or(theme.floor, base_terrain.get("floor"), lower_mix),
        "floorUnderItems": keep_or(theme.floor_under_items, base_terrain.get("floorUnderItems"), as_is) or None,
    })
    collectibles = without_none({
        "pellet": keep_or(theme.pellet, base_collectibles.get("pellet"), lower_mix),
        "bonus": keep_or(theme.bonus, base_collectibles.get("bonus"), lower_bonus),
    })
    figures = without_none({
        "leader": keep_or(theme.leader, base_figures.get("leader"), lower_figure),
        "followers": keep_or(theme.followers, base_figures.get("followers"), lower_figures),
        "followerSpacing": keep_or(theme.follower_spacing, base_figures.get("followerSpacing"), as_is),
    })

    # The sprites this theme can draw with: Pac-Man's, then its own.
    sprites = dict(base.get("sprites", {}))
    for sprite in theme.sprites:
        sprites[sprite.name] = lower_sprite(sprite)
    used = used_sprites(terrain, collectibles, figures, sprites)

    return without_none({
        "schemaVersion": 1,
        "id": folder_name,
        "name": theme.name or folder_name,
        "description": theme.description,
        "author": theme.author,
        "homepage": theme.homepage,
        "layout": keep_or(theme.layout, base.get("layout"), lower_layout),
        "background": keep_or(theme.background, base.get("background"), lower_background),
        "sprites": {name: spec for name, spec in sprites.items() if name in used},
        "terrain": terrain or None,
        "collectibles": collectibles,
        "figures": figures,
        "defaultFormation": keep_or(theme.formation, base.get("defaultFormation"), as_is),
        "environment": keep_or(theme.environment, base.get("environment"), lower_environment),
    })


def keep_or(value, pacman_value, lower_value):
    """Pac-Man's setting when the script kept it, else the script's, lowered."""
    if value is PACMAN:
        return pacman_value
    return lower_value(value)


def without_none(table):
    return {key: value for key, value in table.items() if value is not None}


def as_is(value):
    return value


# ============================================================================
# One function per kind of node
# ============================================================================

def lower_sprite(sprite):
    spec = {}
    if sprite.file is not None:
        spec["file"] = sprite.file
    if sprite.svg is not None:
        spec["inline"] = sprite.svg
    if sprite.mirror is not None:
        spec["from"] = sprite.mirror
        spec["flipX"] = True
    if sprite.scale is not None:
        spec["scale"] = sprite.scale
    if sprite.series is not None:
        spec["series"] = sprite.series
    return spec


def lower_mix(mix):
    """A mix stays a sprite name, or becomes a list of names and variants."""
    if mix is None or isinstance(mix, str):
        return mix
    return [entry if isinstance(entry, str) else lower_pick(entry) for entry in mix]


def lower_pick(pick):
    if pick.count is not None:
        return {"sprite": pick.sprite, "count": pick.count}
    if pick.weight is not None:
        return {"sprite": pick.sprite, "weight": pick.weight}
    return pick.sprite


def lower_bonus(bonus):
    if bonus is None:
        return None
    lowered = {"sprite": lower_mix(bonus.sprite), "rate": bonus.rate}
    if bonus.effect is not None:
        lowered["effect"] = {"duration": bonus.effect.steps, "swap": bonus.effect.swap}
    return lowered


def lower_figures(figures):
    return [lower_figure(figure) for figure in figures]


def lower_figure(figure):
    lowered = {}
    # Going a way that is Current, the figure keeps the drawing it shows, so that way needs none of its own.
    keep = [way for way in ("up", "down") if getattr(figure, way) is Current]
    up = None if figure.up is Current else figure.up
    down = None if figure.down is Current else figure.down
    if figure.right is None and figure.left is None and up is None and down is None:
        lowered["sprite"] = figure.sprite
    else:
        # A direction that is not given is drawn with sprite. With no sprite,
        # going up is drawn like going right, and down like left.
        right = figure.right or figure.sprite
        left = figure.left or figure.sprite
        lowered["sprites"] = {"right": right, "left": left}
        if "up" not in keep:
            lowered["sprites"]["up"] = up or figure.sprite or right
        if "down" not in keep:
            lowered["sprites"]["down"] = down or figure.sprite or left
    if keep:
        lowered["keep"] = keep
    if figure.rotate:
        lowered["rotate"] = True
    if figure.vars:
        lowered["vars"] = figure.vars
    if figure.light is not None:
        light = figure.light
        lowered["light"] = {"reach": light.reach, "spread": light.spread, "color": light.color, "flicker": light.flicker}
    return lowered


def lower_background(background):
    return {"dark": background.dark, "light": background.light}


def lower_environment(environment):
    """A colour or a darkness that was not given is the time's own, which the renderer knows."""
    return without_none({
        "time": environment.time,
        "color": environment.color,
        "darkness": environment.darkness,
    })


def lower_layout(layout):
    return {
        "cellSize": layout.cell_size,
        "cellGap": layout.cell_gap,
        "padding": layout.padding,
        "stepDuration": layout.step_duration,
    }


# ============================================================================
# Which sprites the theme draws
# ============================================================================

def used_sprites(terrain, collectibles, figures, sprites):
    """The set of sprite names a lowered theme refers to, directly or not."""
    names = []
    names += mix_names(terrain.get("wall"))
    names += mix_names(terrain.get("floor"))
    names += mix_names(collectibles.get("pellet"))

    bonus = collectibles.get("bonus")
    if bonus:
        names += mix_names(bonus["sprite"])
        swap = bonus.get("effect", {}).get("swap", {})
        names += list(swap.keys()) + list(swap.values())

    for figure in [figures["leader"]] + figures.get("followers", []):
        names += figure_names(figure)

    # A mirrored sprite also needs the sprite it mirrors.
    used = set()
    while names:
        name = names.pop()
        if name in used:
            continue
        used.add(name)
        if "from" in sprites[name]:
            names.append(sprites[name]["from"])
    return used


def mix_names(mix):
    """The sprite names in a lowered mix."""
    if mix is None:
        return []
    if isinstance(mix, str):
        return [mix]
    return [entry if isinstance(entry, str) else entry["sprite"] for entry in mix]


def figure_names(figure):
    """The sprite names a lowered figure is drawn with."""
    return [figure["sprite"]] if "sprite" in figure else list(figure["sprites"].values())
