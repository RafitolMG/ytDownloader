"""Text keys shared by matching, dedup and search.

Everything folds the same way (NFKD, combining marks dropped, casefolded,
non-alphanumerics to spaces) and keeps non-Latin scripts, so a Cyrillic or
Japanese title still has a key.
"""
from __future__ import annotations

import re
import unicodedata

_BRACKETS = re.compile(r"\(.*?\)|\[.*?\]|【.*?】")
_FEAT_TAIL = re.compile(r"\b(feat|ft|featuring|prod)\b\.?.*$")
_SPLIT_ARTISTS = re.compile(r"\s*(?:,|&|/|·|;|\bx\b|\bfeat\.?\b|\bft\.?\b)\s*", re.IGNORECASE)

# Packaging words: they tell uploads of one recording apart, not recordings.
NOISE = frozenset({
    "official", "oficial", "video", "videoclip", "audio", "lyric", "lyrics",
    "letra", "letras", "visualizer", "visualiser", "mv", "hd", "hq", "4k",
    "music", "clip", "subtitulada", "subtitulado", "version", "topic",
})

# Words that DO mark a different recording; carried as '::marker' tokens.
VERSION_MARKERS = (
    "remix", "acoustic", "acustico", "live", "en vivo", "instrumental", "cover",
    "demo", "unplugged", "sped up", "slowed", "8d", "rmx",
)


def fold(s: str | None) -> str:
    text = unicodedata.normalize("NFKD", s or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).casefold()
    return " ".join("".join(c if c.isalnum() else " " for c in text).split())


def tokens(s: str | None) -> list[str]:
    return fold(s).split()


def artist_members(credit: str | None) -> list[str]:
    """Display names of every credited artist, de-duplicated, order kept."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in _SPLIT_ARTISTS.split(credit or ""):
        name = raw.strip()
        name = name.removesuffix(" - Topic")
        key = fold(name)
        if key and key not in seen:
            seen.add(key)
            out.append(name)
    return out


def artist_keys(credit: str | None) -> list[str]:
    return [fold(m) for m in artist_members(credit)]


def markers(title: str | None) -> frozenset[str]:
    raw = fold(title)
    return frozenset(
        "::" + m.replace(" ", "") for m in VERSION_MARKERS if re.search(rf"\b{m}\b", raw)
    )


def title_key(title: str | None) -> str:
    """Recording-level title key: asides, feat tails and packaging words gone,
    version markers kept, so 'X (Official Video)' == 'X' but 'X (Remix)' != 'X'."""
    raw = title or ""
    base = fold(_FEAT_TAIL.sub(" ", _BRACKETS.sub(" ", raw.lower())))
    words = [w for w in base.split() if w not in NOISE]
    mk = sorted(markers(raw))
    return " ".join(words + mk)


def strip_artist_prefix(title: str | None, credit: str | None) -> str:
    """'Bad Bunny - Tití Me Preguntó' → 'Tití Me Preguntó' when the prefix is a
    credited artist (plain YouTube uploads embed the artist in the title)."""
    t = title or ""
    if " - " not in t:
        return t
    head, tail = t.split(" - ", 1)
    keys = set(artist_keys(credit)) | set(artist_keys(head.replace(" x ", ", ")))
    if fold(head) in keys or any(k and k in fold(head) for k in artist_keys(credit)):
        return tail
    return t


def fingerprint(title: str | None, credit: str | None = None) -> frozenset[str]:
    base = strip_artist_prefix(title, credit)
    return frozenset(title_key(base).split())


def same_recording(a: frozenset[str], b: frozenset[str]) -> bool:
    ma = {t for t in a if t.startswith("::")}
    mb = {t for t in b if t.startswith("::")}
    if ma != mb:
        return False
    a, b = a - ma, b - mb
    if not a or not b:
        return False
    inter = len(a & b)
    return inter / min(len(a), len(b)) >= 0.85 and (inter >= 2 or a == b)
