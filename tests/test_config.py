import pytest

from app.config import get_settings


def test_get_settings_reads_env(monkeypatch):
    monkeypatch.setattr("app.config.load_dotenv", lambda: None)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@localhost:5432/db")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_MODEL", "gpt-test")
    get_settings.cache_clear()
    s = get_settings()
    assert s.database_url == "postgresql://u:p@localhost:5432/db"
    assert s.openai_api_key == "test-key"
    assert s.openai_model == "gpt-test"


def test_get_settings_requires_database_url(monkeypatch):
    monkeypatch.setattr("app.config.load_dotenv", lambda: None)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    get_settings.cache_clear()
    with pytest.raises(Exception):
        get_settings()
