"""Keep feed observations separate from user edits and their version numbers."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.add_column("jobs", sa.Column("last_seen_at", sa.String))
