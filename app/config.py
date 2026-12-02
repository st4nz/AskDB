import os
from dataclasses import dataclass
from functools import lru_cache

from dotenv import load_dotenv


@dataclass(frozen=True)
class Settings:
    database_url: str
    openai_api_key: str
    openai_model: str
    openai_base_url: str | None


@lru_cache
def get_settings() -> Settings:
    load_dotenv()
    database_url = os.getenv("DATABASE_URL")
    openai_api_key = os.getenv("OPENAI_API_KEY")
    if not database_url:
        raise RuntimeError("DATABASE_URL is required")
    if not openai_api_key:
        raise RuntimeError("OPENAI_API_KEY is required")
    return Settings(
        database_url=database_url,
        openai_api_key=openai_api_key,
        openai_model=os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
        openai_base_url=os.getenv("OPENAI_BASE_URL") or None,
    )
