"""Application configuration loaded from environment variables.

The database is a local SQLite file. `DATABASE_PATH` may be relative
(resolved against the project root) or absolute. The directory is
created automatically on first run if it does not exist.
"""
from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import List

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def _allowed_origins() -> List[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "")
    return [o.strip() for o in raw.split(",") if o.strip()]


class Config:
    DATABASE_PATH: str = os.getenv("DATABASE_PATH", "data/oee.db")
    # Generated once per process if unset. Pin SECRET_KEY in `.env` for
    # production so flashes / sessions survive a service restart.
    SECRET_KEY: str = os.getenv("SECRET_KEY") or secrets.token_hex(32)
    ALLOWED_ORIGINS: List[str] = _allowed_origins()

    @classmethod
    def database_file(cls) -> Path:
        path = Path(cls.DATABASE_PATH)
        if not path.is_absolute():
            path = PROJECT_ROOT / path
        return path
