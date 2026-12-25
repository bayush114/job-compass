from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Column, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


class Job(Base):
    __tablename__ = "jobs"
    id = Column(String, primary_key=True)
    dedup = Column(String, unique=True, nullable=False)
    payload = Column(Text, nullable=False)
    version = Column(Integer, nullable=False, default=1)
    last_seen_at = Column(String)


class Run(Base):
    __tablename__ = "runs"
    id = Column(String, primary_key=True)
    payload = Column(Text, nullable=False)


def migrate(engine):
    config = Config()
    config.set_main_option(
        "script_location", str(Path(__file__).with_name("migrations"))
    )
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
