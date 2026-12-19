"""Publish content catalogs without losing other builders' entries."""
import fcntl
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        try:
            json.dump(value, tmp, ensure_ascii=False, indent=2, allow_nan=False)
            tmp.write("\n")
            tmp.flush()
            os.fchmod(tmp.fileno(), 0o644)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def merge_rows(existing, updates):
    rows = {row["id"]: row for row in existing}
    rows.update((row["id"], row) for row in updates)
    return list(rows.values())


def merge_file(path, updates, key=None, initial=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        data = read_json(path) if path.exists() else initial
        if key:
            data[key] = merge_rows(data[key], updates)
        else:
            data = merge_rows(data or [], updates)
        write_json(path, data)
        return data
    finally:
        os.close(fd)
