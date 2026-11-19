from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, DeclarativeBase
import os
from dotenv import load_dotenv

load_dotenv()

_default_db = f"sqlite:///{os.path.join(os.path.dirname(__file__), 'safety.db')}"
DATABASE_URL = os.getenv("DATABASE_URL", _default_db)

# The app stores India-time timestamps without a zone. On Postgres, columns of type
# "timestamp with time zone" read such values in the session's zone, so the session
# must be India time too (the database default here is UTC).
APP_TZ = os.getenv("APP_TZ", "Asia/Kolkata")
if DATABASE_URL.startswith("sqlite"):
    _connect_args = {"check_same_thread": False}
else:
    _connect_args = {"options": f"-c timezone={APP_TZ}"}

engine = create_engine(DATABASE_URL, connect_args=_connect_args, echo=False)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _run_migrations():
    """Apply schema migrations that create_all cannot handle (new columns on existing tables)."""
    is_sqlite = DATABASE_URL.startswith("sqlite")

    # Each entry: (table, column, sql_type_sqlite, sql_type_pg)
    # Using None for sql_type_pg means same as sqlite type (no FK syntax differences needed here).
    _obs_columns = [
        ("observations", "contractor_user_ids", "TEXT",                                None),
        ("observations", "target_date_actual",  "VARCHAR",                             None),
        ("observations", "closed_at",           "DATETIME",                            "TIMESTAMP"),
        ("observations", "eic_user_id",         "INTEGER REFERENCES users(id)",        "INTEGER REFERENCES users(id)"),
        ("observations", "eic_user_ids",        "TEXT",                                None),
        ("observations", "ai_summary",          "TEXT",                                None),
        ("observations", "ai_summary_at",       "DATETIME",                            "TIMESTAMP"),
        ("observations", "ai_summary_by",       "INTEGER REFERENCES users(id)",        "INTEGER REFERENCES users(id)"),
    ]
    _user_columns = [
        ("users", "mobile", "VARCHAR", None),
    ]
    _training_columns = [
        ("trainings", "project_ids",           "TEXT",    None),
        ("trainings", "assessment_applicable", "BOOLEAN", "BOOLEAN"),
        ("trainings", "category",              "VARCHAR", None),
    ]
    _permit_columns = [
        ("work_permits", "receiver_roles",    "TEXT",    None),
        ("work_permits", "receiver_user_ids", "TEXT",    None),
        ("work_permits", "floor",             "VARCHAR", None),
        ("work_permits", "extension_status",       "VARCHAR",  None),
        ("work_permits", "extension_hours",        "FLOAT",    None),
        ("work_permits", "extension_new_expiry",   "VARCHAR",  None),
        ("work_permits", "extension_reason",       "TEXT",     None),
        ("work_permits", "extension_requested_by", "INTEGER REFERENCES users(id)", "INTEGER REFERENCES users(id)"),
        ("work_permits", "extension_requested_at", "DATETIME", "TIMESTAMP"),
        ("work_permits", "extension_approved_by",  "INTEGER REFERENCES users(id)", "INTEGER REFERENCES users(id)"),
        ("work_permits", "extension_approved_at",  "DATETIME", "TIMESTAMP"),
    ]
    _ai_columns = [
        ("ai_settings", "provider",       "VARCHAR", None),
        ("ai_settings", "openai_api_key", "VARCHAR", None),
        ("ai_settings", "openai_model",   "VARCHAR", None),
    ]
    _library_columns = [
        ("guidelines", "link_url", "VARCHAR", None),
    ]
    _escalation_columns = [
        ("escalation_logs", "kind", "VARCHAR", None),
    ]
    all_migrations = (_obs_columns + _user_columns + _training_columns + _permit_columns + _ai_columns
                      + _library_columns + _escalation_columns)

    with engine.connect() as conn:
        if is_sqlite:
            conn.execute(text("PRAGMA foreign_keys = ON"))

        for table, column, sqlite_type, pg_type in all_migrations:
            col_type = sqlite_type if is_sqlite else (pg_type or sqlite_type)
            if is_sqlite:
                try:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}"))
                    conn.commit()
                except Exception:
                    pass  # column already exists
            else:
                try:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {col_type}"))
                    conn.commit()
                except Exception:
                    pass

        # PostgreSQL: ensure tables created without SERIAL have a proper id sequence.
        # Run each statement separately so a partial failure doesn't block the rest.
        if not is_sqlite:
            _tables_needing_seq = [
                "root_cause_specifics",
                "root_cause_categories",
                "violations",
                "possible_outcomes",
                "target_dates",
                "specific_concerns",
                "core_concerns",
            ]
            for tbl in _tables_needing_seq:
                seq = f"{tbl}_id_seq"
                for stmt in [
                    f"CREATE SEQUENCE IF NOT EXISTS {seq}",
                    f"SELECT setval('{seq}', COALESCE((SELECT MAX(id) FROM {tbl}), 0), true)",
                    f"ALTER TABLE {tbl} ALTER COLUMN id SET DEFAULT nextval('{seq}')",
                    f"ALTER SEQUENCE {seq} OWNED BY {tbl}.id",
                ]:
                    try:
                        conn.execute(text(stmt))
                        conn.commit()
                    except Exception:
                        conn.rollback()  # clear failed transaction so next stmt can run

        # Severity 0 × Probability 0 = risk not applicable (older rows were scored 1 × 1 = Low)
        try:
            conn.execute(text("UPDATE observations SET risk_factor=NULL, risk_level=NULL "
                              "WHERE severity=0 AND probability=0 AND risk_level IS NOT NULL"))
            conn.commit()
        except Exception:
            conn.rollback()

        # Rename status: Pending → Overdue
        try:
            conn.execute(text("UPDATE observations SET status='Overdue' WHERE status='Pending'"))
            conn.commit()
        except Exception:
            conn.rollback()

        # De-duplicate OH&S form items (created by concurrent multi-worker seeding),
        # keeping the earliest row per (section, item_key), then enforce uniqueness so
        # it cannot recur. Values are keyed by item_key, so removing duplicate rows is safe.
        for stmt in [
            "DELETE FROM ohs_form_items WHERE id NOT IN "
            "(SELECT MIN(id) FROM ohs_form_items GROUP BY section, item_key)",
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_ohs_form_items_section_key "
            "ON ohs_form_items (section, item_key)",
        ]:
            try:
                conn.execute(text(stmt))
                conn.commit()
            except Exception:
                conn.rollback()


def init_db():
    from models import Base as ModelBase
    from sqlalchemy.exc import ProgrammingError, IntegrityError
    try:
        ModelBase.metadata.create_all(bind=engine)
    except (ProgrammingError, IntegrityError):
        # Another worker already created the tables (race condition with --workers 2)
        pass
    _run_migrations()
    _fix_utc_saved_timestamps()


def _fix_utc_saved_timestamps():
    """One-off: before the session was set to India time, India times were saved into
    "timestamp with time zone" columns as if they were UTC — 5h30m too late. Shift them
    back once. Guarded by a marker row and an advisory lock (several workers start at once)."""
    if not DATABASE_URL.startswith("postgres"):
        return
    with engine.begin() as conn:
        conn.execute(text("SELECT pg_advisory_xact_lock(20261120)"))
        conn.execute(text("CREATE TABLE IF NOT EXISTS app_data_fixes (name VARCHAR PRIMARY KEY, applied_at TIMESTAMP)"))
        if conn.execute(text("SELECT 1 FROM app_data_fixes WHERE name = 'ist_saved_as_utc'")).first():
            return
        cols = conn.execute(text(
            "SELECT table_name, column_name FROM information_schema.columns "
            "WHERE table_schema = current_schema() AND data_type = 'timestamp with time zone'"
        )).fetchall()
        for table, column in cols:
            conn.execute(text(f"UPDATE \"{table}\" SET \"{column}\" = \"{column}\" - INTERVAL '5 hours 30 minutes' "
                              f"WHERE \"{column}\" IS NOT NULL"))
        conn.execute(text("INSERT INTO app_data_fixes (name, applied_at) VALUES ('ist_saved_as_utc', NOW())"))
