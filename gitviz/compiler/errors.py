"""The one error type every compiler stage reports with."""


class CompilerError(Exception):
    """A mistake in a theme script, with where it is."""

    def __init__(self, line, column, message):
        super().__init__(f"{line}:{column} error: {message}")
        self.line = line  # 1-based; 0 when the mistake has no single place
        self.column = column
        self.message = message
