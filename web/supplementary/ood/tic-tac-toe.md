# Design Tic-Tac-Toe

## Constraints and assumptions

* What board size?
    * N × N with N ≥ 3; the classic game is 3 × 3
* How does a player win?
    * By filling an entire row, column or one of the two diagonals (N in a row)
* Who plays?
    * Two players, X and O; X moves first. Either can be a human (moves given by the caller) or a computer player
* What counts as an invalid move?
    * A cell off the board, a taken cell, or any move after the game has ended. The move is rejected and the turn does not change
* When is it a draw?
    * When every cell is filled and nobody has won
* Do we need undo?
    * Yes, any number of moves back
* How fast must win detection be?
    * Better than rescanning the board: O(1) per move
* What is out of scope?
    * A user interface, networking, game persistence, a perfect (unbeatable) AI

## Approach

A frequent mistake is a single `TicTacToe` class that stores the grid, decides whose turn it is, checks wins, prints the board and picks computer moves. Splitting by responsibility gives:

| Class | Responsibility |
|---|---|
| `Mark` (enum) | `X = +1`, `O = −1`; `other` gives the opponent |
| `GameStatus` (enum) | `IN_PROGRESS`, `X_WON`, `O_WON`, `DRAW` |
| `Board` | The grid and the line counters; places and clears marks; reports whether a placement completed a line. Knows nothing about turns |
| `MoveCommand` | One move as an object that can `execute` and `undo` itself |
| `MoveStrategy` (abstract) → `FirstFreeCellStrategy`, `WinOrBlockStrategy` | How a computer player chooses a cell |
| `Player` | Name, mark, optional strategy (none = human) |
| `Game` | Rules of play: turn order, status, history, undo, winner |
| `InvalidMoveError` | Rejected moves |

**Patterns used**

* **Command** — each move is a `MoveCommand` stored in `Game.history`. Undo pops the last command and calls its `undo`. Because the command knows exactly what it changed, undo is exact; the alternative (snapshotting the whole board each turn) costs O(N²) memory per move.
* **Strategy** — computer players differ only in how they choose a cell. A harder AI (minimax) is a new strategy class; `Game` does not change.
* **Separation of rules and state** — `Board` answers "did this placement complete a line?"; `Game` turns that answer into a status and a turn change.

## Solution walkthrough

The code is in `tic-tac-toe.py`.

### O(1) win detection with line sums

Rescanning every row, column and diagonal after each move costs O(N²) (or O(N) if you only check the lines through the last move). The neat trick is to keep a running sum per line:

* `rows[r]` and `cols[c]` for each row and column, plus `diag` (cells where `r == c`) and `anti` (cells where `r + c == N − 1`).
* Placing X adds +1 to every line through the cell; placing O adds −1.

A line containing only X marks sums to +N; only O marks, −N. Any mixed line sums to something strictly between. So after a move at `(r, c)`, the mover has won exactly when one of the (at most four) sums through that cell equals `mark × N`. That is O(1) per move and O(N) memory. The asserts check row, column, diagonal and anti-diagonal wins on 3 × 3 and 4 × 4 boards.

`Board._apply` is the single place that updates both the grid and all counters, and it is used for placing (`delta = +mark`) and clearing (`delta = −mark`). That guarantees the counters can never drift from the grid — the test undoes a centre move and checks that `diag`, `anti` and `filled` return to 0.

### Playing a move

`Game.play(row, col)`:

1. Rejects the move if the game is over.
2. Creates a `MoveCommand` for the current mark and executes it. `Board.place` raises `InvalidMoveError` for off-board or taken cells *before* changing anything, so a rejected move leaves the turn and board unchanged (the test plays an already-taken cell and checks that it is still O's turn).
3. Appends the command to `history`.
4. Sets the status: a win if `place` reported one, a draw if the board is full, otherwise passes the turn.

Checking the win before the draw matters: if the last cell completes a line, the game is a win, not a draw.

### Undo

`undo()` pops the last command, clears its cell, hands the turn back to whoever made that move and sets the status to `IN_PROGRESS` (undoing a winning move reopens the game). The test undoes X's winning move, lets X play elsewhere, and then sees O win instead.

### Computer players

`WinOrBlockStrategy.choose` tries, in order: a cell that wins now; a cell that blocks the opponent's immediate win; the centre; a corner; any free cell. It uses `Board.would_win`, which places and clears a mark to test a hypothetical move — cheap thanks to the counters. The asserts play a short game where the bot takes the centre, blocks X's top row, and then completes the anti-diagonal. `play_computer_turn` raises if the current player is human, and a bot-versus-bot loop confirms a game always terminates.

## Extensions

* **K in a row on a larger board (Gomoku-style):** line sums no longer work because a line can contain K-in-a-row without being entirely one mark. After each move, count consecutive equal marks in the four directions through the cell: O(K) per move.
* **Perfect play:** a `MinimaxStrategy` explores the game tree (with alpha-beta pruning for larger boards). The 3 × 3 game is small enough to search completely.
* **Redo:** keep a second stack; `undo` pushes onto it, a new move clears it.
* **Replays and persistence:** the command history *is* the game record; serialise it to save or replay a game.
* **Networked play:** two clients send moves to a server that owns the `Game`. The server must check that the move comes from the player whose turn it is and serialise moves for a game (one lock or one queue per game).
* **Observers:** a UI subscribes to "move played" and "game over" events instead of polling the game.

## Source(s) and further reading

* [Command pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/command)
* [Strategy pattern — Refactoring.Guru](https://refactoring.guru/design-patterns/strategy)
* [Tic-tac-toe — Wikipedia](https://en.wikipedia.org/wiki/Tic-tac-toe)
* [Minimax — Wikipedia](https://en.wikipedia.org/wiki/Minimax)
* [Primer: design a deck of cards (another game-modelling problem)](primer:solutions/object_oriented_design/deck_of_cards/deck_of_cards.ipynb)
