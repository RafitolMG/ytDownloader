"""Library search: an in-memory inverted index rebuilt with the snapshot.

The old search was `fold(title) LIKE '%q%'` sorted by owner count: no ranking,
no typo tolerance, and a multi-word query had to appear verbatim. This one
matches every query token independently against title / artist / album as an
exact word, a prefix (the token being typed) or a near miss (trigram
candidates verified by edit distance), weights fields and rarity, rewards
phrase and whole-field matches, and breaks ties with the listener's taste.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from src.engine import taste as taste_mod
from src.engine import text
from src.engine.model import Snapshot, snapshot

_FIELD_W = {"title": 3.0, "artist": 2.6, "album": 1.4}
_EXACT, _PREFIX, _FUZZY = 1.0, 0.75, 0.55


def _trigrams(tok: str) -> set[str]:
    padded = f"  {tok} "
    return {padded[i:i + 3] for i in range(len(padded) - 2)}


def _edit_within(a: str, b: str, k: int) -> bool:
    """Optimal-string-alignment distance <= k (a swap of neighbours costs 1,
    the commonest typo on a phone keyboard)."""
    if abs(len(a) - len(b)) > k:
        return False
    la, lb = len(a), len(b)
    d = [[0] * (lb + 1) for _ in range(la + 1)]
    for i in range(la + 1):
        d[i][0] = i
    for j in range(lb + 1):
        d[0][j] = j
    for i in range(1, la + 1):
        lo = k + 1
        for j in range(1, lb + 1):
            cost = a[i - 1] != b[j - 1]
            v = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                v = min(v, d[i - 2][j - 2] + 1)
            d[i][j] = v
            lo = min(lo, v)
        if lo > k:
            return False
    return d[la][lb] <= k


@dataclass
class Index:
    postings: dict[str, dict[str, str]]        # token → {vid: best field}
    vocab_by_prefix: dict[str, list[str]]       # 2-char prefix → tokens
    trigram_vocab: dict[str, set[str]]          # trigram → tokens
    idf: dict[str, float]
    n: int


def _build(snap: Snapshot) -> Index:
    postings: dict[str, dict[str, str]] = {}
    order = ("album", "artist", "title")  # later fields overwrite: title wins
    for vid, t in snap.tracks.items():
        fields = {
            "title": text.tokens(text.strip_artist_prefix(t.title, t.artist)),
            "artist": text.tokens(" ".join(text.artist_members(t.artist))),
            "album": text.tokens(t.album),
        }
        for f in order:
            for tok in fields[f]:
                postings.setdefault(tok, {})[vid] = f
    by_prefix: dict[str, list[str]] = {}
    tri: dict[str, set[str]] = {}
    for tok in postings:
        by_prefix.setdefault(tok[:2], []).append(tok)
        if len(tok) >= 3:
            for g in _trigrams(tok):
                tri.setdefault(g, set()).add(tok)
    n = max(1, len(snap.tracks))
    idf = {tok: math.log(1 + n / len(p)) for tok, p in postings.items()}
    return Index(postings, by_prefix, tri, idf, n)


def index(snap: Snapshot) -> Index:
    return snap.memo("search-index", lambda: _build(snap))


def _expand(ix: Index, q: str, is_last: bool) -> list[tuple[str, float]]:
    """Vocabulary tokens a query token stands for, with a match-kind weight."""
    out: dict[str, float] = {}
    if q in ix.postings:
        out[q] = _EXACT
    if is_last or len(q) >= 3:
        for tok in ix.vocab_by_prefix.get(q[:2], ()):
            if tok != q and tok.startswith(q):
                out[tok] = max(out.get(tok, 0.0), _PREFIX if is_last else _PREFIX * 0.8)
    if len(q) >= 4:
        k = 1 if len(q) < 8 else 2
        grams = _trigrams(q)
        counts: dict[str, int] = {}
        for g in grams:
            for tok in ix.trigram_vocab.get(g, ()):
                counts[tok] = counts.get(tok, 0) + 1
        need = max(2, len(grams) - 4 * k)
        for tok, c in counts.items():
            if tok not in out and c >= need and _edit_within(q, tok, k):
                out[tok] = max(out.get(tok, 0.0), _FUZZY)
        if is_last:
            # A typo inside the word still being typed: compare against
            # same-length prefixes of the vocabulary.
            for tok, c in counts.items():
                if tok not in out and len(tok) > len(q) and _edit_within(q, tok[: len(q)], 1):
                    out[tok] = _FUZZY * 0.8
    return list(out.items())


def search(user_id: str, q: str, *, limit: int = 60, snap: Snapshot | None = None) -> list[dict]:
    snap = snap or snapshot()
    qtoks = text.tokens(q)
    if not qtoks:
        return []
    ix = index(snap)
    t = taste_mod.taste(snap, user_id)

    scores: dict[str, float] = {}
    matched: dict[str, float] = {}
    default_idf = math.log(1 + ix.n)
    qweights: list[float] = []
    for i, qt in enumerate(qtoks):
        best_for_doc: dict[str, float] = {}
        expanded = _expand(ix, qt, i == len(qtoks) - 1)
        # Rarity of the query word itself: "de" carries little, "amantes" a lot.
        qw = max((ix.idf.get(tok, default_idf) for tok, _ in expanded), default=default_idf)
        qweights.append(qw)
        for tok, kind_w in expanded:
            idf = ix.idf.get(tok, 1.0)
            for vid, field in ix.postings[tok].items():
                s = _FIELD_W[field] * kind_w * idf
                if s > best_for_doc.get(vid, 0.0):
                    best_for_doc[vid] = s
        for vid, s in best_for_doc.items():
            scores[vid] = scores.get(vid, 0.0) + s
            matched[vid] = matched.get(vid, 0.0) + qw

    if not scores:
        return []
    nq = len(qtoks)
    total_w = sum(qweights) or 1.0
    phrase = " ".join(qtoks)
    ranked: list[tuple[float, str]] = []
    for vid, s in scores.items():
        coverage = matched[vid] / total_w
        if nq > 1 and coverage < 0.6:
            continue
        tr = snap.tracks[vid]
        s *= coverage ** 2
        title_f = text.fold(text.strip_artist_prefix(tr.title, tr.artist))
        if title_f == phrase:
            s += 6.0
        elif title_f.startswith(phrase):
            s += 3.5
        elif phrase in tr.search_blob:
            s += 2.0
        if phrase in tr.members:
            s += 5.5
        s += 1.5 * max(0.0, t.track_score(vid)) + 0.8 * max(0.0, t.artist_score(tr.members))
        s += 0.3 * (len(tr.owners) / snap.max_owner_count)
        ranked.append((s, vid))
    ranked.sort(key=lambda x: (-x[0], snap.tracks[x[1]].title or ""))
    return [snap.tracks[v].row(user_id) | {"match_score": round(s, 3)} for s, v in ranked[:limit]]


def rerank_external(user_id: str, items: list[dict], *, snap: Snapshot | None = None) -> list[dict]:
    """Upstream search results stay roughly in upstream order (it knows
    popularity); artists the listener already likes float up a little, and
    other uploads of one recording collapse to the first."""
    snap = snap or snapshot()
    t = taste_mod.taste(snap, user_id)
    kept: list[frozenset] = []
    scored: list[tuple[float, int, dict]] = []
    for rank, it in enumerate(items):
        fp = text.fingerprint(it.get("title"), it.get("artist"))
        if any(text.same_recording(fp, k) for k in kept):
            continue
        kept.append(fp)
        aff = t.artist_score(tuple(text.artist_keys(it.get("artist"))))
        scored.append((1.0 / (1 + rank / 6) + 0.35 * max(0.0, aff), rank, it))
    scored.sort(key=lambda x: (-x[0], x[1]))
    return [it for _, _, it in scored]
