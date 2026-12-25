"""Create the original schema or adopt an existing pre-Alembic database."""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    for table, columns in {
        "jobs": [
            sa.Column("id", sa.String, primary_key=True),
            sa.Column("dedup", sa.String, nullable=False, unique=True),
            sa.Column("payload", sa.Text, nullable=False),
            sa.Column("version", sa.Integer, nullable=False),
        ],
        "runs": [
            sa.Column("id", sa.String, primary_key=True),
            sa.Column("payload", sa.Text, nullable=False),
        ],
    }.items():
        if not inspector.has_table(table):
            op.create_table(table, *columns)
        elif {c["name"] for c in inspector.get_columns(table)} != {
            c.name for c in columns
        }:
            raise RuntimeError(
                f"Unrecognized {table} schema. Back up and inspect before upgrading."
            )
