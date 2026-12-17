import os
import pytest

os.environ["SC_SKIP_ENV_FILE"] = "1"
os.environ.setdefault("DATABASE_URL", "sqlite://")


@pytest.fixture(autouse=True)
def legacy_question_transport(monkeypatch):
    """Existing synthetic provider fixtures explicitly exercise the JSON protocol.

    Text transport tests override or delete this variable to verify the new
    production default independently of a developer's private .env.
    """
    monkeypatch.setenv('AI_QUESTION_OUTPUT_FORMAT', 'json')
