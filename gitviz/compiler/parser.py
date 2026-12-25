"""Stage 1: read a theme script into nodes.

The script is read, never run. It is written in Python syntax, but only this
shape is accepted, so compiling a stranger's script cannot execute anything:

    from gitviz_dsl import Theme, Sprite        (optional)

    theme = Theme(...)

Inside Theme(...) a script may use the node classes, text, numbers, True, False,
None, [lists] and {"text": value} tables. Nothing else.

Reading stops at the first thing that does not fit this shape.
"""

import ast
import difflib
import inspect
import io
import json
import re
import tokenize
import warnings

from gitviz_dsl import nodes
from gitviz_dsl.nodes import Node, Theme

from .errors import CompilerError

# Every node class in the language, by the name a script calls it.
NODE_CLASSES = {
    name: cls
    for name, cls in vars(nodes).items()
    if isinstance(cls, type) and issubclass(cls, Node) and cls is not Node
}

ALLOWED = "only " + ", ".join(sorted(NODE_CLASSES)) + ", text, numbers, True, False, None, Current, [lists] and {tables} can be used here"

# No setting needs a number anywhere near this size, and Python and JavaScript
# stop agreeing on what larger ones mean.
LARGEST_NUMBER = 10 ** 15


def parse(source):
    """Reads script text into a Theme node, or raises CompilerError."""
    start = _first_formatted_string(source)
    if start:
        raise CompilerError(start[0], start[1] + 1, ALLOWED)
    try:
        # Python only warns about text like "a\\d". Treat it as the mistake it is.
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            tree = ast.parse(source)
    except SyntaxError as e:
        raise CompilerError(e.lineno or 0, e.offset or 0, f"not valid Python: {e.msg}")
    except (ValueError, RecursionError, MemoryError):
        raise CompilerError(0, 0, "the script could not be read as Python")

    theme = None
    for statement in tree.body:
        if isinstance(statement, ast.ImportFrom) and statement.module == "gitviz_dsl":
            if any(alias.asname for alias in statement.names):
                raise _error(statement, 'import the names as they are, without "as"')
            continue
        if _is_docstring(statement):
            continue
        if theme is None and _is_theme_assignment(statement):
            theme = _build(statement.value)
            if not isinstance(theme, Theme):
                raise _error(statement.value, "theme must be Theme(...)")
            continue
        raise _error(statement, 'a theme script holds "from gitviz_dsl import ..." and one "theme = Theme(...)", nothing else')

    if theme is None:
        raise CompilerError(0, 0, 'the script has no "theme = Theme(...)"')
    return theme


# The letters in front of a quote that start an f-string (or a t-string), when they stand on their own.
FORMATTED_START = re.compile(r"(?<![\w])[rRbBuU]*[fFtT][rRbB]*[\"']")


def _first_formatted_string(source):
    """Where the script's first f-string starts, as (line, column), or None.

    The language has none. They are found from the tokens, before the script is
    parsed, because some Pythons take a minute and gigabytes of memory to parse
    a few hundred kilobytes of odd ones. A script that cannot be split into
    tokens is left for ast.parse to explain.
    """
    starts = {getattr(tokenize, name) for name in ("FSTRING_START", "TSTRING_START") if hasattr(tokenize, name)}
    try:
        for token in tokenize.generate_tokens(io.StringIO(source).readline):
            # Before Python 3.12 an f-string is one STRING token, with an f among the letters in front of it.
            prefix = re.match(r"[A-Za-z]*", token.string).group().lower()
            if token.type in starts or (token.type == tokenize.STRING and "f" in prefix):
                return token.start
        return None
    except (tokenize.TokenError, SyntaxError, ValueError, RecursionError, MemoryError):
        # The tokenizer of Python 3.9 and 3.10 gives up on some lines the parser reads, such as one holding only
        # spaces and a "\". Then anything that looks like the start of an f-string counts as one, even in a comment.
        found = FORMATTED_START.search(source)
        if not found:
            return None
        line = source.count("\n", 0, found.start()) + 1
        return line, found.start() - (source.rfind("\n", 0, found.start()) + 1)


def _is_docstring(statement):
    return (isinstance(statement, ast.Expr)
            and isinstance(statement.value, ast.Constant)
            and isinstance(statement.value.value, str))


def _is_theme_assignment(statement):
    return (isinstance(statement, ast.Assign)
            and len(statement.targets) == 1
            and isinstance(statement.targets[0], ast.Name)
            and statement.targets[0].id == "theme")


def _build(expr):
    """Turns one expression of the script into a plain value or a node."""
    if _is_number(expr):
        if abs(expr.value) > LARGEST_NUMBER:
            raise _error(expr, "that number is too large")
        return expr.value
    if isinstance(expr, ast.Constant) and isinstance(expr.value, (str, bool, type(None))):
        return expr.value
    if isinstance(expr, ast.UnaryOp) and isinstance(expr.op, ast.USub) and _is_number(expr.operand):
        return -_build(expr.operand)
    if isinstance(expr, ast.List):
        return [_build(item) for item in expr.elts]
    if isinstance(expr, ast.Dict):
        table = {}
        for key, value in zip(expr.keys, expr.values):
            if not (isinstance(key, ast.Constant) and isinstance(key.value, str)):
                raise _error(key or expr, "the left side of a table entry must be text in quotes")
            table[key.value] = _build(value)
        return table
    if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Name) and expr.func.id in NODE_CLASSES:
        return _build_node(expr)
    if isinstance(expr, ast.Name) and expr.id == "Current":
        return nodes.Current
    base = expr.func if isinstance(expr, ast.Call) else expr.value if isinstance(expr, ast.Attribute) else None
    if isinstance(base, ast.Name) and base.id == "Current":
        raise _error(expr, "write Current on its own, as in Figure(up=Current)")
    if isinstance(expr, ast.Name) and expr.id.lower() == "current":
        raise _error(expr, "did you mean Current, with a capital C?")
    raise _error(expr, ALLOWED)


def _is_number(expr):
    return (isinstance(expr, ast.Constant)
            and isinstance(expr.value, (int, float))
            and not isinstance(expr.value, bool))


def _build_node(call):
    """Builds the node for a call like Sprite("hotdog", file="hotdog.svg")."""
    cls = NODE_CLASSES[call.func.id]
    parameters = inspect.signature(cls).parameters  # the settings the class takes, in order
    names = list(parameters)

    if len(call.args) > len(names):
        raise _error(call, f"{cls.__name__} takes at most {len(names)} values: {', '.join(names)}")

    given = {}
    places = {}
    for name, arg in zip(names, call.args):
        if isinstance(arg, ast.Starred):
            raise _error(arg, ALLOWED)
        given[name] = _build(arg)
        places[name] = (arg.lineno, arg.col_offset + 1)
    for keyword in call.keywords:
        if keyword.arg is None:
            raise _error(keyword.value, ALLOWED)
        if keyword.arg not in parameters:
            close = difflib.get_close_matches(keyword.arg, names, n=1)
            hint = f' Did you mean "{close[0]}"?' if close else ""
            raise _error(keyword.value, f'{cls.__name__} has no "{keyword.arg}".{hint} It takes: {", ".join(names)}')
        if keyword.arg in given:
            raise _error(keyword.value, f'{cls.__name__} was given "{keyword.arg}" twice')
        given[keyword.arg] = _build(keyword.value)
        places[keyword.arg] = (keyword.value.lineno, keyword.value.col_offset + 1)

    for name, parameter in parameters.items():
        if parameter.default is inspect.Parameter.empty and name not in given:
            raise _error(call, f'{cls.__name__} needs "{name}"')

    node = cls(**given)
    node.line = call.lineno
    node.column = call.col_offset + 1
    node.places = places
    return node


def _error(where, message):
    return CompilerError(where.lineno, where.col_offset + 1, message)


def dump(value, indent=0):
    """Renders a parsed tree as indented text, for --parse and the tests.

    Only settings that differ from a class's defaults are shown.
    """
    pad = "  " * min(indent, 40)  # deeper than any real script: past it the indent stops growing, so the dump stays small
    if isinstance(value, Node):
        lines = [f"{pad}{type(value).__name__} @{value.line}:{value.column}"]
        for name, parameter in inspect.signature(type(value)).parameters.items():
            setting = getattr(value, name)
            if parameter.default is not inspect.Parameter.empty and setting == parameter.default:
                continue
            if isinstance(setting, (Node, list)):
                lines.append(f"{pad}  {name}:")
                lines.append(dump(setting, indent + 2))
            else:
                lines.append(f"{pad}  {name}: {_text(setting)}")
        return "\n".join(lines)
    if isinstance(value, list):
        return "\n".join(dump(item, indent) for item in value) or f"{pad}(empty)"
    return pad + _text(value)


def _text(value):
    if value is nodes.Current:
        return "Current"  # not in quotes: it is not the text "Current"
    # Tables and lists are written out here, so that Current inside one is not quoted either.
    if isinstance(value, dict):
        return "{" + ", ".join(f"{json.dumps(key, default=repr)}: {_text(item)}" for key, item in value.items()) + "}"
    if isinstance(value, list):
        return "[" + ", ".join(_text(item) for item in value) + "]"
    text = json.dumps(value, default=repr)  # a node inside a table prints as Sprite(...)
    if isinstance(value, str) and len(text) > 70:
        return f"{text[:60]}... ({len(value)} characters)"
    return text
