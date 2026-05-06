"""Application configuration loaded from environment variables.

The database is a local SQLite file. `DATABASE_PATH` may be relative
(resolved against the project root) or absolute. The directory is
created automatically on first run if it does not exist.
"""
import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent


class Config:
    DATABASE_PATH: str = os.getenv("DATABASE_PATH", "data/oee.db")

    @classmethod
    def database_file(cls) -> Path:
        path = Path(cls.DATABASE_PATH)
        if not path.is_absolute():
            path = PROJECT_ROOT / path
        return path
