"""Typed configuration, read from PARSER_* environment variables."""

from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

#: Same as the web app's upload limit (apps/web/app/api/admin/documents/route.ts).
DEFAULT_MAX_BYTES = 20 * 1024 * 1024


class Settings(BaseSettings):
    """Service settings."""

    model_config = SettingsConfigDict(env_prefix="PARSER_")

    device: Literal["auto", "cuda", "cpu"] = "cpu"
    #: Largest PDF accepted, in bytes.
    max_bytes: int = Field(default=DEFAULT_MAX_BYTES, ge=1024)
