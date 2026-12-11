"""Design Tic-Tac-Toe on an N x N board.

* O(1) win detection: keep a running sum per row, column and diagonal
  (+1 for X, -1 for O); a line is won when its sum reaches +N or -N.
* Moves are Command objects kept in a history, so undo is exact and cheap.
* Computer players are Strategies (FirstFreeCell, WinOrBlock).
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Optional


class Mark(Enum):
    X = 1
    O = -1

    @property
    def other(self) -> "Mark":
        return Mark.O if self is Mark.X else Mark.X


class GameStatus(Enum):
    IN_PROGRESS = "in_progress"
    X_WON = "x_won"
    O_WON = "o_won"
    DRAW = "draw"


class InvalidMoveError(Exception):
    """Off-board cell, taken cell, or move after the game ended."""


class Board:
    """Grid plus line counters. Knows nothing about turns or players."""

    def __init__(self, size: int = 3) -> None:
        if size < 3:
            raise ValueError("board must be at least 3 x 3")
        self.size = size
        self._cells: list[list[Optional[Mark]]] = [[None] * size for _ in range(size)]
        self._rows = [0] * size
        self._cols = [0] * size
        self._diag = 0
        self._anti = 0
        self.filled = 0

    def get(self, row: int, col: int) -> Optional[Mark]:
        return self._cells[row][col]

    def empty_cells(self) -> list[tuple[int, int]]:
        return [(r, c) for r in range(self.size) for c in range(self.size) if self._cells[r][c] is None]

    def _apply(self, row: int, col: int, mark: Optional[Mark], delta: int) -> None:
        self._cells[row][col] = mark
        self._rows[row] += delta
        self._cols[col] += delta
        if row == col:
            self._diag += delta
        if row + col == self.size - 1:
            self._anti += delta
        self.filled += 1 if mark is not None else -1


    def place(self, row: int, col: int, mark: Mark) -> bool:
        """Place a mark; return True if this move completes a line."""
        if not (0 <= row < self.size and 0 <= col < self.size):
            raise InvalidMoveError(f"({row}, {col}) is off the board")
        if self._cells[row][col] is not None:
            raise InvalidMoveError(f"({row}, {col}) is already taken")
        self._apply(row, col, mark, mark.value)
        target = mark.value * self.size
        return (self._rows[row] == target or self._cols[col] == target
                or (row == col and self._diag == target)
                or (row + col == self.size - 1 and self._anti == target))

    def clear(self, row: int, col: int) -> None:
        mark = self._cells[row][col]
        if mark is None:
            raise InvalidMoveError("cell is already empty")
        self._apply(row, col, None, -mark.value)

    def would_win(self, row: int, col: int, mark: Mark) -> bool:
        """Check a hypothetical move without changing the board."""
        if self._cells[row][col] is not None:
            return False
        won = self.place(row, col, mark)
        self.clear(row, col)
        return won

    def __str__(self) -> str:
        return "\n".join(" ".join(m.name if m else "." for m in row) for row in self._cells)


@dataclass
class MoveCommand:
    """Command pattern: a move that can execute and undo itself."""
    row: int
    col: int
    mark: Mark

    def execute(self, board: Board) -> bool:
        return board.place(self.row, self.col, self.mark)

    def undo(self, board: Board) -> None:
        board.clear(self.row, self.col)


class MoveStrategy(ABC):
    @abstractmethod
    def choose(self, board: Board, mark: Mark) -> tuple[int, int]:
        """Pick an empty cell for `mark`."""


class FirstFreeCellStrategy(MoveStrategy):
    def choose(self, board: Board, mark: Mark) -> tuple[int, int]:
        return board.empty_cells()[0]


class WinOrBlockStrategy(MoveStrategy):
    """Win if possible, else block the opponent, else prefer centre, corners, edges."""

    def choose(self, board: Board, mark: Mark) -> tuple[int, int]:
        empty = board.empty_cells()
        for who in (mark, mark.other):
            for cell in empty:
                if board.would_win(*cell, who):
                    return cell
        n = board.size
        centre = (n // 2, n // 2)
        corners = [(0, 0), (0, n - 1), (n - 1, 0), (n - 1, n - 1)]
        for cell in [centre, *corners]:
            if cell in empty:
                return cell
        return empty[0]


@dataclass
class Player:
    name: str
    mark: Mark
    strategy: Optional[MoveStrategy] = None   # None = human, moves supplied by the caller


class Game:
    def __init__(self, player_x: Player, player_o: Player, size: int = 3) -> None:
        if player_x.mark is not Mark.X or player_o.mark is not Mark.O:
            raise ValueError("player_x must play X and player_o must play O")
        self.board = Board(size)
        self.players = {Mark.X: player_x, Mark.O: player_o}
        self.current = Mark.X
        self.status = GameStatus.IN_PROGRESS
        self.history: list[MoveCommand] = []

    @property
    def current_player(self) -> Player:
        return self.players[self.current]

    def play(self, row: int, col: int) -> GameStatus:
        if self.status is not GameStatus.IN_PROGRESS:
            raise InvalidMoveError("game is over")
        command = MoveCommand(row, col, self.current)
        won = command.execute(self.board)       # raises on illegal moves, state unchanged
        self.history.append(command)
        if won:
            self.status = GameStatus.X_WON if self.current is Mark.X else GameStatus.O_WON
        elif self.board.filled == self.board.size ** 2:
            self.status = GameStatus.DRAW
        else:
            self.current = self.current.other
        return self.status

    def play_computer_turn(self) -> GameStatus:
        strategy = self.current_player.strategy
        if strategy is None:
            raise InvalidMoveError(f"{self.current_player.name} is a human player")
        return self.play(*strategy.choose(self.board, self.current))

    def undo(self) -> None:
        if not self.history:
            raise InvalidMoveError("nothing to undo")
        command = self.history.pop()
        command.undo(self.board)
        self.current = command.mark          # it is that player's turn again
        self.status = GameStatus.IN_PROGRESS

    @property
    def winner(self) -> Optional[Player]:
        if self.status is GameStatus.X_WON:
            return self.players[Mark.X]
        if self.status is GameStatus.O_WON:
            return self.players[Mark.O]
        return None


def expect_invalid(action) -> None:
    try:
        action()
    except InvalidMoveError:
        return
    raise AssertionError("expected InvalidMoveError")


def expect_raises(error: type[BaseException], action) -> None:
    """Test helper: fail unless `action()` raises `error`."""
    try:
        action()
    except error:
        return
    raise AssertionError(f"expected {error.__name__}")


if __name__ == "__main__":
    ann, ben = Player("Ann", Mark.X), Player("Ben", Mark.O)

    # Row win for X
    g = Game(ann, ben)
    for r, c in [(0, 0), (1, 0), (0, 1), (1, 1)]:
        assert g.play(r, c) is GameStatus.IN_PROGRESS
    assert g.play(0, 2) is GameStatus.X_WON and g.winner is ann
    expect_invalid(lambda: g.play(2, 2))     # game over

    # Undo reopens the game and returns the turn
    g.undo()
    assert g.status is GameStatus.IN_PROGRESS and g.current is Mark.X
    assert g.board.get(0, 2) is None
    g.play(2, 2)
    assert g.play(1, 2) is GameStatus.O_WON and g.winner is ben   # O completes row 1

    # Anti-diagonal win and invalid moves
    g = Game(ann, ben)
    expect_invalid(lambda: g.play(3, 0))
    g.play(0, 2)
    expect_invalid(lambda: g.play(0, 2))     # taken; turn does not change
    assert g.current is Mark.O
    g.play(0, 0)
    g.play(1, 1)
    g.play(1, 0)
    assert g.play(2, 0) is GameStatus.X_WON

    # Draw
    g = Game(ann, ben)
    for r, c in [(0, 0), (0, 1), (0, 2), (1, 1), (1, 0), (1, 2), (2, 1), (2, 0)]:
        g.play(r, c)
    assert g.play(2, 2) is GameStatus.DRAW and g.winner is None

    # 4 x 4 board: column and main diagonal need 4 in a row
    g = Game(ann, ben, size=4)
    for r in range(3):
        g.play(r, 0)
        g.play(r, 1)
    assert g.status is GameStatus.IN_PROGRESS
    assert g.play(3, 0) is GameStatus.X_WON
    g = Game(ann, ben, size=4)
    for i in range(3):
        g.play(i, i)
        g.play(i, 3 - i if i != 1 else 0)
    assert g.play(3, 3) is GameStatus.X_WON

    # Counters stay exact through undo
    g = Game(ann, ben)
    g.play(1, 1)
    g.undo()
    assert g.board._diag == 0 and g.board._anti == 0 and g.board.filled == 0
    expect_invalid(g.undo)                 # empty history

    # Strategy: the bot wins when it can and blocks otherwise
    bot = Player("Bot", Mark.O, WinOrBlockStrategy())
    g = Game(ann, bot)
    g.play(0, 0)
    g.play_computer_turn()                 # takes the centre
    assert g.board.get(1, 1) is Mark.O
    g.play(0, 1)
    g.play_computer_turn()                 # must block (0, 2)
    assert g.board.get(0, 2) is Mark.O
    g.play(2, 2)
    assert g.play_computer_turn() is GameStatus.O_WON   # (2, 0) completes the anti-diagonal
    expect_invalid(lambda: Game(ann, bot).play_computer_turn())   # X is human

    # Two simple bots always finish a game
    g = Game(Player("B1", Mark.X, FirstFreeCellStrategy()), Player("B2", Mark.O, WinOrBlockStrategy()))
    while g.status is GameStatus.IN_PROGRESS:
        g.play_computer_turn()
    assert g.status in (GameStatus.O_WON, GameStatus.X_WON, GameStatus.DRAW)

    expect_raises(ValueError, lambda: Board(2))  # 2 x 2 board must be rejected

    print("tic_tac_toe: all assertions passed")
