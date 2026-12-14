"""Corrected version of the Iterator example (written for The Design Desk).

Upstream: awesome-low-level-design, design-patterns/python/iterator/ (GPL-3.0,
Ashish Pratap Singh and contributors). This file is derived from it and is also GPL-3.0.

What changed:
- Upstream playlist.py and playlist_iterator.py import each other at module level, a
  circular import that makes the package fail with an ImportError; here everything is one
  module, so the cycle is gone.
- Upstream's Java-style has_next()/next() pair did not work with for loops, iter(), next(),
  list() or zip(). Iterator now follows Python's protocol: __next__() returns the next song
  and raises StopIteration at the end, and __iter__() returns the iterator itself.
  has_next() is dropped because the protocol signals the end with StopIteration instead.
- IterableCollection keeps create_iterator() (the factory method) and adds __iter__(), which
  calls it, so `for song in playlist` works and every loop gets a fresh, independent iterator.
- Once PlaylistIterator has raised StopIteration it keeps raising it, even if songs are added
  to the playlist afterwards, as the iterator protocol requires.
- MusicPlayer.play_all() is now a plain for loop over the playlist.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Generic, TypeVar

T = TypeVar("T")


class Iterator(ABC, Generic[T]):
    """Python's iterator protocol: __next__ plus an __iter__ that returns self."""

    @abstractmethod
    def __next__(self) -> T:
        """Return the next element or raise StopIteration."""

    def __iter__(self) -> Iterator[T]:
        return self


class IterableCollection(ABC, Generic[T]):
    @abstractmethod
    def create_iterator(self) -> Iterator[T]:
        """Factory method: each collection decides how it is traversed."""

    def __iter__(self) -> Iterator[T]:
        return self.create_iterator()


class Playlist(IterableCollection[str]):
    def __init__(self) -> None:
        self.songs: list[str] = []

    def add_song(self, song: str) -> None:
        self.songs.append(song)

    def get_song_at(self, index: int) -> str:
        return self.songs[index]

    def get_size(self) -> int:
        return len(self.songs)

    def create_iterator(self) -> Iterator[str]:
        return PlaylistIterator(self)


class PlaylistIterator(Iterator[str]):
    """Remembers its own position; reads the playlist only through its public methods."""

    def __init__(self, playlist: Playlist) -> None:
        self.playlist = playlist
        self.index = 0
        self._exhausted = False

    def __next__(self) -> str:
        # Once exhausted, stay exhausted even if songs are added later (the iterator protocol requires it).
        if self._exhausted or self.index >= self.playlist.get_size():
            self._exhausted = True
            raise StopIteration
        song = self.playlist.get_song_at(self.index)
        self.index += 1
        return song


class MusicPlayer:
    def __init__(self) -> None:
        self.playlist = Playlist()

    def add_song(self, song: str) -> None:
        self.playlist.add_song(song)

    def play_all(self) -> list[str]:
        print("Playing all songs:")
        played = []
        for song in self.playlist:
            print(f"Now playing: {song}")
            played.append(song)
        return played


def main() -> None:
    songs = [
        "Bohemian Rhapsody - Queen",
        "Stairway to Heaven - Led Zeppelin",
        "Hotel California - Eagles",
        "Sweet Child O' Mine - Guns N' Roses",
        "Smells Like Teen Spirit - Nirvana",
    ]
    player = MusicPlayer()
    for song in songs:
        player.add_song(song)

    # Works in a for loop, in order, and stops after the last song.
    assert player.play_all() == songs

    playlist = player.playlist
    # Works with built-ins that consume iterables.
    assert list(playlist) == songs
    assert [n for n, _ in zip(range(10), playlist)] == [0, 1, 2, 3, 4]

    # Works with iter()/next(), and raises StopIteration at the end.
    it = iter(playlist)
    assert isinstance(it, PlaylistIterator) and iter(it) is it
    assert next(it) == songs[0]
    assert next(it) == songs[1]
    assert list(it) == songs[2:]  # continues from where it was
    try:
        next(it)
    except StopIteration:
        pass
    else:
        raise AssertionError("exhausted iterator should raise StopIteration")
    assert next(it, None) is None  # stays exhausted
    playlist.add_song("Added later")
    assert next(it, None) is None  # still exhausted after the playlist grows
    assert list(playlist)[-1] == "Added later"  # a fresh iterator sees the new song

    # Two traversals at once do not interfere: each has its own position.
    a, b = iter(playlist), iter(playlist)
    assert next(a) == songs[0]
    assert next(a) == songs[1]
    assert next(b) == songs[0]

    # An empty collection yields nothing.
    assert list(Playlist()) == []
    print("\nAll iterator checks passed.")


if __name__ == "__main__":
    main()
