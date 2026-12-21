"""Stage 4: write a manifest out as the text of theme.json."""

import json


def emit(manifest):
    """Returns the manifest as theme.json text."""
    return json.dumps(manifest, indent=2) + "\n"
