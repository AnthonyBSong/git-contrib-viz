#!/usr/bin/env python3
"""Tests the shop's upload step: python3 gitviz/tests/upload_tests.py (also run by npm test).

Each test uploads a copy of the zombie-town example, changed in one way, and
checks whether the upload is accepted and what is left in the folder. The
renderer has to be built first (npm run build), since the step draws the theme.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from gitviz.compiler.main import compile_script  # noqa: E402
from gitviz.compiler.checker import called, hidden_at  # noqa: E402
from gitviz.upload import accept, largest_cells, name_problem, one_way  # noqa: E402

EXAMPLE = ROOT / "gitviz-dsl" / "examples" / "zombie-town"
COMPILED = (EXAMPLE / "theme.json").read_text(encoding="utf-8")


def upload(change=None, name="zombie-town"):
    """Uploads a copy of the example into a folder with that name, after change(folder).

    Returns (accepted, messages, theme.json text or None, the files and folders left in the folder).
    """
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / name
        shutil.copytree(EXAMPLE, folder)
        for path in [folder, *folder.rglob("*")]:  # writable, as an upload unpacked by the shop is, from any checkout
            path.chmod(0o755 if path.is_dir() else 0o644)
        (folder / "theme.json").unlink()
        if change:
            change(folder)
        accepted, messages = accept(folder)
        output = folder / "theme.json"
        written = output.read_text(encoding="utf-8") if output.is_file() and not output.is_symlink() else None
        left = sorted(Path(top, name).relative_to(folder).as_posix() for top, folders, files in os.walk(folder) for name in folders + files)
        # No message names the shop's own folders: the uploader is told about their files.
        assert not any(scratch in m or os.path.realpath(scratch) in m for m in messages), "\n".join(messages)
        return accepted, messages, written, left


def run_shop(folder, path, cwd=None):
    """Runs the upload step as the shop does, with PATH set to path. Returns its exit code and what it printed."""
    command = [sys.executable, "-B", str(ROOT / "gitviz" / "upload.py"), str(folder)]
    run = subprocess.run(command, env={"PATH": path, "PYTHONDONTWRITEBYTECODE": "1"}, capture_output=True, text=True, cwd=cwd)
    return run.returncode, run.stdout + run.stderr


def refused_with(result, words):
    accepted, messages, written, left = result
    assert not accepted, "accepted"
    assert written is None, "a refused upload left a theme.json"
    assert any(words in m for m in messages), "\n".join(messages)


def test_an_upload_is_compiled():
    accepted, messages, written, left = upload()
    assert accepted, "\n".join(messages)
    assert written == COMPILED
    assert messages == [], "\n".join(messages)


def test_a_theme_json_that_came_with_the_upload_is_replaced():
    accepted, messages, written, left = upload(lambda f: (f / "theme.json").write_text('{"schemaVersion": 1, "id": "something-else"}'))
    assert accepted, "\n".join(messages)
    assert written == COMPILED
    assert messages == ["note: the theme.json that came with the upload was replaced by one compiled from theme.py"], "\n".join(messages)


def test_whatever_is_called_theme_json_is_replaced():
    def folder_and_note(folder):
        (folder / "theme.json").mkdir()
        (folder / "theme.json" / "note.txt").write_text("mine")
    for make in (folder_and_note, lambda f: os.mkfifo(f / "theme.json")):
        accepted, messages, written, left = upload(make)
        assert accepted and written == COMPILED, "\n".join(messages)
        assert "theme.json/note.txt" not in left
        assert messages == ["note: the theme.json that came with the upload was replaced by one compiled from theme.py"], messages


def test_what_cannot_be_deleted_at_first_is_made_deletable():
    def locked(folder):
        for junk in ("__MACOSX/sprites", "theme.json/inside"):
            (folder / junk).mkdir(parents=True)
            (folder / junk / "._x").write_text("")
            (folder / junk).chmod(0o500)
            (folder / junk).parent.chmod(0o500)
    accepted, messages, written, left = upload(locked)
    assert accepted and written == COMPILED, "\n".join(messages)
    assert "__MACOSX" not in left and "theme.json/inside" not in left, left


def test_folders_nested_past_what_a_computer_can_open_are_refused():
    def deep(folder):
        # Made one folder at a time from the one before, as an unzip tool can, past the longest path the system opens.
        fd = os.open(folder, os.O_RDONLY)
        os.mkdir("theme.json", dir_fd=fd)
        for level in range(700):
            inner = os.open("theme.json" if level == 0 else "abcdefgh", os.O_RDONLY, dir_fd=fd)
            os.close(fd)
            fd = inner
            os.mkdir("abcdefgh", dir_fd=fd)
        os.close(fd)
    accepted, messages, written, left = upload(deep)
    assert not accepted and written is None
    assert messages == ["the upload has folders nested so deep that they cannot be opened: keep names under 200 characters, counted from the top folder"], messages


def test_long_and_unreadable_names_are_refused_not_retried():
    def deep(folder):
        path = folder / "sprites"
        for level in range(30):
            path = path / f"level{level:02}"
        path.mkdir(parents=True)
        odd = folder / "sprites" / "my\tart"
        odd.mkdir()
        odd.chmod(0)
    result = upload(deep)
    refused_with(result, "is longer than 200 characters, counted from the top folder")
    refused_with(result, "sprites/my\\tart: the name holds a control character, U+0009")


def test_folders_and_files_that_cannot_be_read_are_checked_all_the_same():
    with tempfile.TemporaryDirectory() as outside:
        secret = Path(outside) / "secret.svg"
        secret.write_text("<svg/>")

        def hide(folder):
            hidden = folder / "sprites" / "hidden"
            hidden.mkdir()
            (hidden / "run.js").write_text("alert(1)")
            os.link(secret, hidden / "hard.svg")
            (folder / "sprites" / "bush.svg").chmod(0)
            hidden.chmod(0o311)
            folder.chmod(0o311)
        result = upload(hide)
        refused_with(result, "sprites/hidden/run.js: only theme.py")
        refused_with(result, "sprites/hidden/hard.svg: a file that is also somewhere else")
        assert not any("bush.svg" in m for m in result[1]), "\n".join(result[1])


def test_names_have_to_be_ones_a_mac_and_windows_can_make():
    def odd_names(folder):
        for name in ("\x1b[2Kok\n.svg", "evil\u202egvs.svg", "bu\u200bsh.svg", "accepted: theme.json written", "aux.svg", "COM\u00b9.svg",
                     "trailing.svg.", "a?.svg", "con .svg", "bu\u3164sh.svg", "CON.SVG", "\u3000.svg", "my\u00a0bush.svg",
                     "my bush.svg"):
            shutil.copy(folder / "sprites" / "bush.svg", folder / "sprites" / name)
        (folder / "art ").mkdir()
        (folder / "\u200d").mkdir()
        for inner in ("sprites/.GIT", ".gi\u200ct"):
            (folder / inner).mkdir()
            shutil.copy(folder / "sprites" / "bush.svg", folder / inner / "bush.svg")
    result = upload(odd_names)
    refused_with(result, "sprites/\\x1b[2Kok\\n.svg: the name holds a control character, U+001B, which does not show, or changes how the name around it shows. A name may hold only characters that show, which leaves out some emoji, and words typed with a joiner or a zero-width space: rename it, and its file= in theme.py")
    refused_with(result, "sprites/evil\\u202egvs.svg: the name holds RIGHT-TO-LEFT OVERRIDE")
    refused_with(result, "sprites/bu\\u200bsh.svg: the name holds ZERO WIDTH SPACE")  # it would look like bush.svg
    refused_with(result, "sprites/COM\u00b9.svg: COM\u00b9 is a name Windows keeps for itself")
    refused_with(result, 'sprites/accepted: theme.json written: a name cannot hold < > : " | ? * or \\, since Windows cannot make such a file')
    refused_with(result, "sprites/aux.svg: aux is a name Windows keeps for itself")
    refused_with(result, "sprites/con .svg: con is a name Windows keeps for itself")  # Windows drops the space
    assert "at most 255 bytes" in name_problem("\u732b" * 100 + ".svg"), "Linux holds no more, though a Mac does"
    refused_with(result, "\\u200d: the name holds ZERO WIDTH JOINER, which does not show")
    refused_with(result, "sprites/\\u3000.svg: the name shows as nothing")
    refused_with(result, "sprites/my\\xa0bush.svg: looks the same as sprites/my bush.svg")
    refused_with(result, "sprites/.GIT: git cannot keep a file or folder with this name")
    refused_with(result, ".gi\\u200ct: the name holds ZERO WIDTH NON-JOINER, which does not show")
    # Letters after a black flag that make no flag would hide text in the name.
    hidden = "".join(chr(0xE0000 + ord(letter)) for letter in "rm -rf")
    assert "TAG" in name_problem(f"bush\U0001f3f4{hidden}\U000e007f.svg"), "text hidden in a flag"
    refused_with(result, "sprites/bu\\u3164sh.svg: the name holds HANGUL FILLER")  # a letter that shows nothing
    refused_with(result, "sprites/CON.SVG: CON is a name Windows keeps for itself: rename it, and its file= in theme.py")
    assert "newer than this shop knows" in name_problem("ho\u0378tdog.svg"), "a character this Python does not know"
    refused_with(result, "sprites/trailing.svg.: a name cannot end in a dot or a space")
    refused_with(result, "art : a name cannot end in a dot or a space, since Windows drops them: rename it, and its file= in theme.py")
    # A no-break or ideographic space at either end would make a name look like the one without it.
    for name in ("sprites\u00a0", "theme.json\u3000", "bush.svg\u2003", " sprites", "\u00a0bush.svg"):
        assert "cannot start or end with a space, which looks like none" in (name_problem(name) or ""), name
    refused_with(upload(lambda f: (f / "accepted").write_text("")), "accepted: only theme.py and .svg drawings can be uploaded")
    assert not any(m.startswith(("accepted", "aux")) for m in result[1]), "a name started a line"
    # Names people really use: a no-break space, the space a Japanese keyboard types, Persian, Thai and Mongolian
    # words, a kanji, an emoji, one with a skin tone.
    def honest_names(folder):
        for name in ("hot\u00a0dog.svg", "ねこ\u3000あるく.svg", "\u062e\u0627\u0646\u0647.svg", "\u0e41\u0e21\u0e27\u0e14\u0e33.svg",
                     "\u182c\u1820\u1837.svg", "\u8fbb.svg", "\U0001f436 dog.svg", "\U0001f469\U0001f3fd.svg"):
            shutil.copy(folder / "sprites" / "bush.svg", folder / "sprites" / name)
    accepted, messages, written, left = upload(honest_names)
    assert accepted, "\n".join(messages)


def test_a_name_may_hold_only_characters_that_show():
    # Not even where an alphabet or an emoji uses one: a Persian non-joiner, the zero-width space Thai keyboards type
    # between words, a virama's joiner, a Mongolian vowel separator, a kanji's selector, a heart drawn as an emoji, a
    # symbol drawn as text, a keycap, a family, a skin tone joined to an emoji, the rainbow flag, Scotland's flag.
    for name in ("\u062e\u0627\u0646\u0647\u200c\u0647\u0627.svg", "\u0e41\u0e21\u0e27\u200b\u0e14\u0e33.svg", "\u0915\u094d\u200d\u0937.svg",
                 "\u182c\u1820\u1837\u180e\u1820.svg", "\u8fbb\U000e0100.svg", "\u2764\ufe0f heart.svg", "\u271a\ufe0e medkit.svg", "1\ufe0f\u20e3.svg",
                 "\U0001f468\u200d\U0001f469\u200d\U0001f467.svg", "\U0001f469\U0001f3fd\u200d\U0001f4bb.svg", "\U0001f3f3\ufe0f\u200d\U0001f308.svg",
                 "\U0001f3f4\U000e0067\U000e0062\U000e0073\U000e0063\U000e0074\U000e007f.svg"):
        assert "which does not show" in (name_problem(name) or ""), (name, name_problem(name))
    # Nor anything else that shows nothing: an object replacement character, a private-use one, a hair space, a
    # Mongolian selector this Python may not know yet.
    for name, said in (("bu\ufffcsh.svg", "OBJECT REPLACEMENT CHARACTER"), ("bu\uf860sh.svg", "U+F860"), ("bu\u200ash.svg", "HAIR SPACE"),
                       ("\u1820\u180f.svg", "which does not show")):
        assert said in (name_problem(name) or ""), (name, name_problem(name))
    # A script may name no such file either, and is told which way round the two names differ.
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / "zombie-town"
        shutil.copytree(EXAMPLE, folder)
        for path in [folder, *folder.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        joined, plain = "sprites/\u062e\u0627\u0646\u0647\u200c\u0647\u0627.svg", "sprites/\u062e\u0627\u0646\u0647\u0647\u0627.svg"
        said = lambda: "\n".join(error.message for error in compile_script(folder / "theme.py")[1])
        shutil.copy(folder / "sprites" / "grass.svg", folder / joined)
        change_script(folder, '"sprites/grass.svg"', f'"{joined}"')
        named = json.dumps(joined.split("/")[1], ensure_ascii=False)
        assert f"has ZERO WIDTH NON-JOINER in the name {named}, which does not show" in said(), said()
        change_script(folder, f'"{joined}"', f'"{plain}"')
        assert f"has ZERO WIDTH NON-JOINER in the name {named} on disk, which does not show" in said(), said()
        (folder / joined).rename(folder / plain)
        assert said() == "", said()
        # In a folder's name, the message names the folder.
        (folder / "spr\u200bites2").mkdir()
        shutil.copy(folder / "sprites" / "bush.svg", folder / "spr\u200bites2" / "bush.svg")
        change_script(folder, f'"{plain}"', '"sprites2/bush.svg"')
        assert 'has ZERO WIDTH SPACE in the name "spr\u200bites2" on disk' in said(), said()
        change_script(folder, '"sprites2/bush.svg"', f'"{plain}"')
        # Written with a joiner, a kind of space or full-width letters that the name on disk does not have: its spelling.
        for written, on_disk in ((joined, plain), ("sprites/my grass.svg", "sprites/my\u00a0grass.svg"), ("sprites/\uff47\uff52\uff41\uff53\uff53.svg", "sprites/grass.svg")):
            shutil.copy(folder / "sprites" / "bush.svg", folder / on_disk)
            change_script(folder, f'"{plain}"', f'"{written}"')
            assert f"is spelled {json.dumps(on_disk, ensure_ascii=False)} on disk; write it the same way" in said(), (written, said())
            change_script(folder, f'"{written}"', f'"{plain}"')
        # Two names that look alike, and a third way of writing them: the one a Mac would open is the one meant.
        for name in ("m2.svg", "m\u00b2.svg"):
            shutil.copy(folder / "sprites" / "bush.svg", folder / "sprites" / name)
        change_script(folder, f'"{plain}"', '"sprites/M2.svg"')
        assert 'is spelled "sprites/m2.svg" on disk' in said(), said()


def test_in_text_a_joiner_or_selector_has_to_stand_where_it_is_used():
    # In a theme's text and its script. Each would show as nothing, or carry hidden text.
    for text, named in (("bu\ufffcsh", "OBJECT REPLACEMENT CHARACTER"), ("bu\uf860sh", "U+F860"), ("bu\u200ash", "HAIR SPACE"),
                        ("b\u0335\ufe00ush", "VARIATION SELECTOR-1"), ("\u0455\u0440\u043e\u043e\u043a\u0443\ufe01", "VARIATION SELECTOR-2"),
                        ("\u306d\U000e0100\u3053", "VARIATION SELECTOR-17"), ("\u00e9\U000e0141", "VARIATION SELECTOR"),
                        ("\u8fbb\U000e0100\U000e0101", "VARIATION SELECTOR-18"), ("hid\u200c\u200dden", "ZERO WIDTH"),
                        ("\u0645\u06cc\u200c\u200c\u062e", "ZERO WIDTH NON-JOINER"), ("\u2764\ufe0f\ufe0f", "VARIATION SELECTOR-16"),
                        ("bu\u200d\u094dsh", "ZERO WIDTH JOINER"), ("\u0628\u0651\u200c\u0651\u200c", "ZERO WIDTH NON-JOINER"),
                        ("hid" + "\u200c\u200d" * 3 + "den", "ZERO WIDTH"), ("\u8fbb\ufe0f\ufe0f", "VARIATION SELECTOR-16"), ("\u732b \ufe0f", "VARIATION SELECTOR-16"),
                        # Joiners taking turns with marks that draw as one, and two joiners on a kanji's selector before a virama.
                        ("bush\u1a60\u200d\u1a60\u200c", "ZERO WIDTH NON-JOINER"), ("\u0915\u200d\u094d\u200d\u094d", "ZERO WIDTH JOINER"),
                        ("\u5f71\ufe00\u200d\u094d", "ZERO WIDTH JOINER"),
                        # A zero-width space between Latin letters, in a run, at the end, next to a space, with no Thai beside it.
                        ("bu\u200bsh", "ZERO WIDTH SPACE"), ("\u0e41\u0e21\u0e27\u200b\u200b\u0e14\u0e33", "ZERO WIDTH SPACE"),
                        ("\u0e2b\u0e0d\u0e49\u0e32\u200b", "ZERO WIDTH SPACE"), ("\u0e2b\u0e0d\u0e49\u0e32\u200b \u0e14\u0e33", "ZERO WIDTH SPACE"),
                        ("(\u200b)", "ZERO WIDTH SPACE")):
        index = hidden_at(text)
        assert index is not None and named in called(text[index]), (text, index)
    # As alphabets and emoji use them: a virama's joiner, a Mongolian letter's selector, an emoji family, a keycap,
    # a skin tone joined to an emoji, Sinhala's joined letters, the rainbow flag, a heart on fire, Bengali's joiner
    # before a virama (র‍্যালি), a Persian non-joiner after a shadda, Scotland's flag, and the zero-width space Thai,
    # Khmer and Burmese keyboards type between words.
    for text in ("\u0915\u094d\u200d\u0937", "\u1820\u180b", "\U0001f468\u200d\U0001f469\u200d\U0001f467", "1\ufe0f\u20e3",
                 "\U0001f469\U0001f3fd\u200d\U0001f4bb", "\u0dbb\u0dca\u200d\u0dba", "\U0001f3f3\ufe0f\u200d\U0001f308",
                 "\u2764\ufe0f\u200d\U0001f525", "\u09b0\u200d\u09cd\u09af\u09be\u09b2\u09bf", "\u0628\u0646\u0651\u200c\u0647\u0627",
                 "\U0001f3f4\U000e0067\U000e0062\U000e0073\U000e0063\U000e0074\U000e007f",
                 "\u0e41\u0e21\u0e27\u200b\u0e14\u0e33", "\u1786\u17d2\u1798\u17b6\u200b\u1781\u17d2\u1798\u17c5", "\u1000\u103c\u1031\u102c\u1004\u103a\u200b\u1014\u1000\u103a",
                 # ... after a word that ends in a digit or a full stop, or next to a Latin word or a number.
                 "\u17e2\u17e0\u17e2\u17e6\u200b\u1786\u17d2\u1793\u17b6\u17c6", "\u1786\u17d2\u1798\u17b6\u17d4\u200b\u1781\u17d2\u1798\u17c5",
                 "\u0e1b\u0e35\u200b2026\u200b\u0e19\u0e35\u0e49", "Pac-Man\u200b\u0e43\u0e2b\u0e21\u0e48",
                 # ... and before a word that starts with a bracket, a quote, a Burmese sign, a price or an emoji.
                 "\u0e40\u0e21\u0e37\u0e2d\u0e07\u200b(\u0e09\u0e1a\u0e31\u0e1a\u200b\u0e43\u0e2b\u0e21\u0e48)", "\u1796\u17b6\u1780\u17d2\u1799\u200b\u00ab\u1786\u17d2\u1798\u17b6\u00bb",
                 "\u1000\u103c\u1031\u102c\u1004\u103a\u200b\u104e\u1004\u103a\u1038", "\u0e41\u0e21\u0e27\u200b\u0e3f100", "\U0001f431\u200b\u0e41\u0e21\u0e27"):
        assert hidden_at(text) is None, (text, hidden_at(text))
    # A joiner after an emoji newer than this Python: it shows, as itself or as a box.
    assert hidden_at("# \U0001faef\u200d\U0001f9d1 \U0001faef\ufe0f") is None


def test_the_advice_for_a_name_typed_another_way_can_be_followed():
    # The folder and the file are saved as a Mac saves them, and written in theme.py as an editor types them. Pasted
    # into a shell, the advice renames both, runs nothing their names hold, does not take the folder's - for an
    # option, and moves nothing into a folder of the theme's own.
    written = "-d\u00e9cor/l'\u00e9t\u00e9 $(touch ran) `touch ran`!.svg"
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / "zombie-town"
        shutil.copytree(EXAMPLE, folder)
        for path in [folder, *folder.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        (folder / unicodedata.normalize("NFD", "-d\u00e9cor")).mkdir()
        (folder / "_renaming").mkdir()
        (folder / "_RENAMING_").mkdir()  # the same name on a Mac, where the advice is run
        shutil.copy(folder / "sprites" / "grass.svg", folder / unicodedata.normalize("NFD", written))
        change_script(folder, '"sprites/grass.svg"', f'"{written}"')
        advice = "\n".join(error.message for error in compile_script(folder / "theme.py")[1])
        assert "rename each to another name and back in Terminal, in the theme folder: " in advice, advice
        subprocess.run(["/bin/sh", "-c", advice.split("in the theme folder: ")[1]], cwd=folder, check=True)
        assert not (folder / "ran").exists(), "a command in the name ran"
        assert compile_script(folder / "theme.py")[1] == [], "the advice did not rename them"
        assert list((folder / "_renaming").iterdir()) == list((folder / "_RENAMING_").iterdir()) == [], "the advice moved something into the theme's own folder"


def test_names_stay_apart_on_a_mac():
    if (Path(EXAMPLE) / "sprites" / "BUSH.svg").exists():  # this disk is a Mac's, and cannot hold both names
        return
    refused_with(upload(lambda f: shutil.copy(f / "sprites" / "bush.svg", f / "sprites" / "BUSH.svg")),
                 "sprites/bush.svg: looks the same as sprites/BUSH.svg, or a Mac or Windows computer would keep only one of the two")


def test_names_that_look_the_same_are_refused():
    # Letters drawn as others: a Roman numeral ⅿ, a digraph ǉ, full-width letters. And two kinds of space.
    pairs = [("minivan.svg", "\u217finivan.svg"), ("ljubljana.svg", "\u01c9ubljana.svg"), ("lamp.svg", "\uff4c\uff41\uff4d\uff50.svg"),
             ("old car.svg", "old\u3000car.svg")]
    def twins(folder):
        for pair in pairs:
            for name in pair:
                shutil.copy(folder / "sprites" / "bush.svg", folder / "sprites" / name)
    result = upload(twins)
    assert sum("looks the same as" in m for m in result[1]) == len(pairs), "\n".join(result[1])


def test_nothing_may_look_like_the_theme_json_the_shop_writes():
    # A full-width j: a Mac or Windows computer would keep it apart, but it reads as theme.json.
    def lookalike(folder):
        (folder / "theme.\uff4ason").mkdir()
        shutil.copy(folder / "sprites" / "bush.svg", folder / "theme.\uff4ason" / "bush.svg")
    refused_with(upload(lookalike), "theme.\uff4ason: looks the same as theme.json, which the shop writes there")


def test_each_mix_is_drawn_with_its_largest_pick_in_every_cell():
    # Counts and weights can be set so that a calendar with more cells than the made-up ones deals the largest pick to
    # all the rest, counted or weighted. Largest is what the renderer writes, which the theme's own text need not show:
    # here "loud" is long, but all of it is a <desc> the renderer takes out.
    text = json.dumps({"terrain": {"wall": [{"sprite": "small", "count": 146}, {"sprite": "loud", "weight": 5}, {"sprite": "flipped", "weight": 1}],
                                   "floor": [{"sprite": "small", "count": 2}, {"sprite": "small", "weight": 1}]},
                       "collectibles": {"pellet": ["small", "big"], "bonus": {"sprite": [{"sprite": "big", "count": 1}, {"sprite": "small", "weight": 1}]}}})
    sizes = {"small": 12, "loud": 3, "big": 120, "flipped": 120}
    drawn = json.loads(largest_cells(text, sizes))
    # A mix of one sprite is drawn as written: it is already in every cell.
    assert drawn["terrain"] == {"wall": "flipped", "floor": [{"sprite": "small", "count": 2}, {"sprite": "small", "weight": 1}]}, drawn
    assert drawn["collectibles"] == {"pellet": "big", "bonus": {"sprite": "big"}}, drawn
    # A pick counted 0 is dealt to no cell, so it is not the largest of anything.
    off = json.dumps({"terrain": {"wall": [{"sprite": "big", "count": 0}, "small"], "floor": [{"sprite": "big", "count": 0}, "small", "loud"]}, "collectibles": {}})
    assert json.loads(largest_cells(off, sizes))["terrain"] == {"wall": [{"sprite": "big", "count": 0}, "small"], "floor": "small"}
    # Drawings in files are carried once whatever is dealt, so a theme of them is not drawn again.
    assert largest_cells(COMPILED, {}) == json.dumps(json.loads(COMPILED)), "zombie-town's mixes are all files"


def test_a_git_folder_is_refused_with_its_name():
    def kept_in_git(folder):
        for name in ("objects/ab/cdef", "HEAD", "config"):
            (folder / ".git" / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / ".git" / name).write_text("x")
    result = upload(kept_in_git)
    refused_with(result, ".git: a git repository's history cannot be uploaded. Zip the theme without it")
    assert len(result[1]) == 1, "\n".join(result[1])
    # Files Finder hides come along in its zips, a drawing too, and so does a pack of drawings cloned into the theme.
    def hidden(folder):
        (folder / ".gitignore").write_text("x")
        (folder / ".vscode").mkdir()
        (folder / ".vscode" / "settings.json").write_text("{}")
        shutil.copy(folder / "sprites" / "bush.svg", folder / "sprites" / ".bush.svg")
        (folder / "sprites" / "pack" / ".git").mkdir(parents=True)
        (folder / "sprites" / "pack" / ".git" / "HEAD").write_text("x")
    result = upload(hidden)
    refused_with(result, ".gitignore: a name that starts with a dot is hidden, so it would come along unseen: delete it (Finder shows")
    refused_with(result, ".vscode: a name that starts with a dot is hidden")
    refused_with(result, "sprites/.bush.svg: a name that starts with a dot is hidden, so it would come along unseen: delete it "
                         "(Finder shows such files after you press Command-Shift-.), or rename it without the dot, and its file= in theme.py")
    refused_with(result, "sprites/pack/.git: a git repository's history cannot be uploaded")
    assert len(result[1]) == 4, "\n".join(result[1])


def test_a_script_that_reads_otherwise_than_it_shows_is_refused():
    script = (EXAMPLE / "theme.py").read_text(encoding="utf-8")
    result = upload(lambda f: (f / "theme.py").write_text("# safe \u202e\n" + script, encoding="utf-8"))
    refused_with(result, "theme.py:1:8 error: the script holds RIGHT-TO-LEFT OVERRIDE, which does not show, or turns the text round")
    # A terminal moves the cursor for an escape, and goes back to the start of the line for a carriage return on its
    # own, so what comes after prints over what came before. One before a line break, as Windows saves, is fine.
    result = upload(lambda f: (f / "theme.py").write_bytes(b"# \x1b[1A\x1b[2K\n" + script.encode()))
    refused_with(result, "theme.py:1:3 error: the script holds a control character, U+001B, which does not show, or turns the text round or moves it in a terminal")
    result = upload(lambda f: (f / "theme.py").write_bytes(b"# one\r# two\n" + script.encode()))
    refused_with(result, "theme.py:1:6 error: the script holds a control character, U+000D")
    # Selectors in a run, a joiner after a plain letter or a zero-width space could carry hidden words.
    for hidden, said in (("\ufe0f\ufe0e\ufe0f", "1:8 error: the script holds VARIATION SELECTOR-16 where"), ("a\u200db", "1:9 error: the script holds ZERO WIDTH JOINER where"),
                         ("\u200b", "1:8 error: the script holds ZERO WIDTH SPACE where"), ("\u2060", "1:8 error: the script holds WORD JOINER, which does not show")):
        result = upload(lambda f: (f / "theme.py").write_text(f"# safe {hidden}\n" + script, encoding="utf-8"))
        refused_with(result, f"theme.py:{said}")
    # As Windows saves it, with a tab, an emoji, a Persian word and a kanji's selector in a comment.
    commented = "#\t\u2764\ufe0f \u062e\u0627\u0646\u0647\u200c\u0647\u0627 \u8fbb\U000e0100\n" + script
    accepted, messages, written, left = upload(lambda f: (f / "theme.py").write_bytes(commented.replace("\n", "\r\n").encode()))
    assert accepted, "\n".join(messages)


def test_each_heading_is_drawn_as_if_figures_headed_only_that_way():
    text = '{"sprites": {"ghost": {"series": {"eye": {"right": "a", "left": "bbb", "up": "c", "down": "d"}}}, "pill": {}}}'
    assert '"left": "bbb"' in one_way(text, "left") and '"right": "bbb"' in one_way(text, "left")
    assert len({one_way(text, heading) for heading in ("right", "left", "up", "down")}) == 4
    assert one_way(COMPILED, "up") == one_way(COMPILED, "down"), "a theme whose series agree is drawn once per pair"


def test_what_a_mac_or_windows_computer_adds_is_deleted():
    junk = [".DS_Store", "._theme.py", "Thumbs.db", "Icon\r", "sprites/.DS_Store", "sprites/._hotdog.svg", "sprites/desktop.ini",
            "__MACOSX/._sprites", "__MACOSX/sprites/._grass.svg", "theme.py:Zone.Identifier"]

    def add(folder):
        for name in junk:
            (folder / name).parent.mkdir(exist_ok=True)
            (folder / name).write_bytes(b"\x00\x05\x16\x07Mac OS X        \x00\x02")
    accepted, messages, written, left = upload(add)
    assert accepted and written == COMPILED, "\n".join(messages)
    assert messages == ["note: deleted what a Mac or Windows computer adds to folders (.DS_Store, __MACOSX, Thumbs.db and the like)"], "\n".join(messages)
    assert not any(name in left for name in junk) and "__MACOSX" not in left, left
    assert "sprites/hotdog.svg" in left


def wrapped(folder, inner="zombie-town"):
    """Puts everything in the folder one folder down, as zipping the theme folder itself does."""
    inside = folder / "-wrapping"  # named after it is filled, since it may share a name with what it holds
    inside.mkdir()
    for path in list(folder.iterdir()):
        if path != inside:
            path.rename(inside / path.name)
    return inside.rename(folder / inner)


def test_a_zip_of_the_theme_folder_itself_is_unwrapped():
    def zipped_on_a_mac(folder):
        (folder / "-lifted").mkdir()  # what the step names a folder of its own for a moment
        shutil.copy(folder / "sprites" / "bush.svg", folder / "-lifted" / "bush.svg")
        inside = wrapped(folder, "sprites")  # a folder can hold something with its own name
        (inside / "sprites").chmod(0o555)  # zip and unzip keep modes, so a folder can come read-only
        inside.chmod(0o500)
        (folder / "__MACOSX").mkdir()
        (folder / "__MACOSX" / "._sprites").write_text("")
    accepted, messages, written, left = upload(zipped_on_a_mac)
    assert accepted and written == COMPILED, "\n".join(messages)
    assert "note: the upload was one folder, sprites/, with theme.py in it: what it held was moved up" in messages, messages
    assert "sprites/hotdog.svg" in left and "-lifted/bush.svg" in left and "__MACOSX" not in left, left
    accepted, messages, written, left = upload(lambda f: wrapped(f).chmod(0o500))
    assert accepted and written == COMPILED, "\n".join(messages)


def test_a_zip_of_the_theme_folder_with_more_next_to_it_is_explained_first():
    def wrap(folder):
        inside = wrapped(folder)
        for number in range(30):  # more files than are listed one by one
            (inside / f"notes{number}.txt").write_text("")
        (folder / "README.md").write_text("")
    accepted, messages, written, left = upload(wrap)
    assert not accepted and written is None
    assert messages[0] == "the upload has no theme.py in its top folder, only in zombie-town/: zip what is inside your theme folder, not the folder itself", messages[0]
    assert messages[-1] == "and 12 more files", messages[-1]


def test_a_script_with_a_mistake_is_refused_and_leaves_no_theme_json():
    def mistake(folder):
        (folder / "theme.json").write_text(COMPILED)
        script = folder / "theme.py"
        script.write_text(script.read_text().replace('"hotdog"', '"hotdgo"', 1))
    refused_with(upload(mistake), "theme.py:")


def test_only_the_script_and_drawings_can_be_uploaded():
    refused_with(upload(lambda f: (f / "run.js").write_text("alert(1)")), "run.js: only theme.py and .svg drawings can be uploaded")
    refused_with(upload(lambda f: (f / "sprites" / "theme.json").write_text("{}")), "sprites/theme.json: only theme.py")
    refused_with(upload(lambda f: (f / "theme.py").unlink()), "the upload has no theme.py in its top folder: upload the theme script")
    refused_with(upload(lambda f: (f / "LICENSE").write_text("CC BY 4.0")), "LICENSE: only theme.py and .svg drawings can be uploaded: a licence or notes can go in a comment")


def test_the_script_has_to_be_called_theme_py():
    for name in ("Theme.py", "theme.py.txt"):
        result = upload(lambda f: (f / "theme.py").rename(f / name))
        refused_with(result, f"{name}: the script has to be called theme.py, in small letters")
        refused_with(result, "the upload has no theme.py in its top folder")


def test_links_are_refused():
    with tempfile.TemporaryDirectory() as outside:
        secret = Path(outside) / "secret.svg"
        secret.write_text("<svg/>")
        refused_with(upload(lambda f: (f / "sprites" / "linked.svg").symlink_to(secret)), "sprites/linked.svg: links")
        refused_with(upload(lambda f: (f / "more").symlink_to(outside)), "more: links")
        refused_with(upload(lambda f: os.link(secret, f / "sprites" / "hard.svg")), "sprites/hard.svg: a file that is also somewhere else")
        # A theme.json that is a link is thrown away, and what it leads to is left alone.
        accepted, messages, written, left = upload(lambda f: (f / "theme.json").symlink_to(secret))
        assert accepted and written == COMPILED, "\n".join(messages)
        assert secret.read_text() == "<svg/>"


def test_drawings_are_held_to_the_renderers_limits():
    refused_with(upload(lambda f: (f / "sprites" / "big.svg").write_bytes(b" " * (4 * 2**20 + 1))), "sprites/big.svg: a drawing is at most 4 MB")


def test_a_theme_whose_drawings_could_grow_too_large_on_a_real_calendar_is_refused():
    def big_hotdogs(folder):
        script = folder / "theme.py"
        rects = "".join(f'<rect x="{i % 14}" y="{i // 14 % 14}" width="1" height="1" fill="#ffaa00"/>' for i in range(850))
        text = script.read_text().replace('Sprite("hotdog", file="sprites/hotdog.svg", scale=0.8)', f'Sprite("hotdog", svg={rects!r})', 1)
        assert text != script.read_text()
        script.write_text(text)
    refused_with(upload(big_hotdogs), "the shop takes themes whose drawings stay under 10 MB, so that they draw on every calendar")


def change_script(folder, old, new):
    script = folder / "theme.py"
    text = script.read_text(encoding="utf-8").replace(old, new, 1)
    assert text != script.read_text(encoding="utf-8"), old
    script.write_text(text, encoding="utf-8")


def test_a_style_that_a_heading_would_empty_is_refused():
    # Filled with "a counter-set", the style would be taken out: only on steps heading down, so how large the drawing
    # is would depend on the calendar. The renderer refuses it, and the shop draws every heading.
    series = '{"s": {"right": "fill", "left": "fill", "up": "fill", "down": "a counter-set"}}'
    survivor = f"""Sprite("survivor-right", svg='<rect width="14" height="14" style="{{{{s}}}}: 1"/>', series={series})"""
    result = upload(lambda f: change_script(f, 'Sprite("survivor-right", file="sprites/survivor.svg")', survivor))
    refused_with(result, 'a value filled into its style starts a setting the cleaner takes out')


def test_text_that_cannot_be_written_as_it_is_does_not_stop_the_shop():
    # Half of an emoji, written as an escape: it shows as nothing, and is said to.
    result = upload(lambda f: change_script(f, 'description="', 'description="half \\ud83d: '))
    refused_with(result, "description holds U+D83D, which does not show")
    # The compiler's messages show what does not show, too.
    result = upload(lambda f: change_script(f, '"sprites/grass.svg"', '"sprites/gr\\ufe0fass.svg"'))
    refused_with(result, 'gr\\ufe0fass.svg')


def test_a_drawing_the_renderer_refuses_fails_the_upload():
    deep = "<svg viewBox='0 0 1 1'>" + "<g>" * 101 + "</g>" * 101 + "</svg>"
    result = upload(lambda f: (f / "sprites" / "hotdog.svg").write_text(deep))
    refused_with(result, "nested more than 100 deep")
    assert result[1][0].startswith('theme "zombie-town": sprite "hotdog"'), result[1][0]


def test_what_the_renderer_cleans_is_reported():
    def handler(folder):
        drawing = folder / "sprites" / "hotdog.svg"
        drawing.write_text(drawing.read_text().replace("<svg ", '<svg onload="alert(1)" ', 1))
    accepted, messages, written, left = upload(handler)
    assert accepted, "\n".join(messages)
    assert any(m.startswith("warning: ") and "event handler" in m for m in messages), "\n".join(messages)


def test_any_theme_id_will_do_and_any_way_of_naming_the_folder():
    # The step's own files in its scratch folder cannot be confused with the copy of the upload.
    for name in ("chart.svg", "calendar-busy.json"):
        accepted, messages, written, left = upload(name=name)
        assert accepted, "\n".join(messages)
    with tempfile.TemporaryDirectory() as scratch:
        folder = Path(scratch) / "zombie-town"
        shutil.copytree(EXAMPLE, folder)
        code, said = run_shop(".", os.environ["PATH"], cwd=folder)
        assert code == 0 if sys.version_info >= (3, 10) else code == 2, said


def test_the_shops_own_trouble_is_not_the_uploaders():
    with tempfile.TemporaryDirectory() as scratch:
        # The shop names the folder, so a name that is no theme id is the shop's mistake. The upload is left alone.
        named = Path(scratch) / "Zombie Town"
        shutil.copytree(EXAMPLE, named)
        assert run_shop(named, os.environ["PATH"])[0] == 2
        assert (named / "theme.json").read_text(encoding="utf-8") == COMPILED
        if sys.version_info < (3, 10):  # so is a Python that can crash on a script made to
            assert run_shop(Path(scratch) / "zombie-town", os.environ["PATH"])[0] == 2
            return
        # With no Node to draw with, the upload cannot be checked: the shop is told to try again, and no theme.json is left.
        folder = Path(scratch) / "zombie-town"
        shutil.copytree(EXAMPLE, folder)
        code, said = run_shop(folder, scratch)
        assert code == 3, said
        assert not (folder / "theme.json").exists()
        # What the shop prints may reach the uploader, so it names no folder of the shop's.
        assert scratch not in said and os.path.realpath(scratch) not in said, said
        # A renderer that draws Pac-Man, then finds too many files open while it reads the theme's drawings.
        fake = Path(scratch) / "bin" / "node"
        fake.parent.mkdir()
        fake.write_text(f"""#!/bin/sh
case "$*" in *"--theme pacman"*) exec "{shutil.which('node')}" "$@";; esac
echo 'git-viz: theme "zombie-town" ({scratch}): EMFILE: too many open files, open sprites/bush.svg' >&2
exit 1
""")
        fake.chmod(0o755)
        code, said = run_shop(folder, f"{fake.parent}{os.pathsep}{os.environ['PATH']}")
        assert code == 3 and "the renderer could not draw here (EMFILE)" in said, said


def main():
    tests = [(name, test) for name, test in globals().items() if name.startswith("test_")]
    failed = 0
    for name, test in tests:
        try:
            test()
            print(f"  ✓ {name}")
        except Exception as error:  # one test that fails in another way does not stop the rest
            failed += 1
            print(f"  ✗ {name}\n      {'' if isinstance(error, AssertionError) else type(error).__name__ + ': '}{error}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
