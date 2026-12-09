"""Covers that users upload for their playlists.

Every upload is decoded, cropped square and re-encoded here, so what gets stored
and served is always a JPEG this module wrote: no EXIF (phone photos carry the
location), no polyglot files, one predictable format.
"""
from __future__ import annotations

import base64
import binascii
import io
import os
import re
import secrets

from PIL import Image, ImageOps, UnidentifiedImageError

from src import config

SIZE = 1080
URL_PREFIX = "/api/playlist-covers/"
# The client scales down before it uploads; this only bounds the decode of a
# hand-made request (a flat 16-megapixel PNG fits in the 1 MiB body limit).
_MAX_PIXELS = 4096 * 4096
_FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}
_NAME_RE = re.compile(r"^[0-9a-f]{32}\.jpg$")


class CoverError(ValueError):
    pass


def decode_data_url(data: str) -> bytes:
    """Bytes of a `data:image/...;base64,` URL (or of bare base64)."""
    _, sep, payload = data.partition(";base64,")
    try:
        return base64.b64decode(payload if sep else data, validate=True)
    except (binascii.Error, ValueError) as e:
        raise CoverError("the image is not valid base64") from e


def normalize(raw: bytes) -> bytes:
    """Square JPEG of at most SIZE px from any supported image."""
    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.format not in _FORMATS:
                raise CoverError("unsupported image format")
            if im.width * im.height > _MAX_PIXELS:
                raise CoverError("the image is too large")
            im.draft("RGB", (SIZE, SIZE))
            img = ImageOps.exif_transpose(im)
            if img.mode != "RGB":
                rgba = img.convert("RGBA")
                img = Image.new("RGB", rgba.size)
                img.paste(rgba, mask=rgba)
            side = min(SIZE, img.width, img.height)
            img = ImageOps.fit(img, (side, side), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            img.save(out, "JPEG", quality=88, optimize=True)
            return out.getvalue()
    except CoverError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as e:
        raise CoverError("the file is not an image") from e


def save(jpeg: bytes) -> str:
    """Store a normalized cover and return the url it's served at."""
    os.makedirs(config.PLAYLIST_COVERS_DIR, exist_ok=True)
    name = f"{secrets.token_hex(16)}.jpg"
    path = os.path.join(config.PLAYLIST_COVERS_DIR, name)
    with open(path + ".tmp", "wb") as f:
        f.write(jpeg)
    os.replace(path + ".tmp", path)
    return URL_PREFIX + name


def path_for(name: str) -> str | None:
    if not _NAME_RE.match(name):
        return None
    return os.path.join(config.PLAYLIST_COVERS_DIR, name)


def remove(url: str | None) -> None:
    """Delete the file behind an uploaded cover's url; other urls are ignored."""
    if not url or not url.startswith(URL_PREFIX):
        return
    path = path_for(url[len(URL_PREFIX):])
    if path:
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
