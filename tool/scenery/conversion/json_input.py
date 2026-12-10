"""Bounded UTF-8 JSON input, independent of optional geometry dependencies."""
import json


def read_json(path, limit=8 * 1024**2):
    if path.stat().st_size > limit:
        raise ValueError('JSON input exceeds limit')
    return json.loads(path.read_text(encoding='utf-8-sig'))
