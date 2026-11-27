"""VibeSpace - database layer.

Single-responsibility: talk to SQLite. The Flask server and the AI
engine call the functions defined here. The database file lives at:

    database/vibespace.db   (always inside the project -> portable)
"""

import sqlite3

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT UNIQUE NOT NULL,
    email         TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'user',
    created_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS rooms (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code  TEXT UNIQUE NOT NULL,
    name       TEXT NOT NULL,
    owner_id   INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (owner_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS room_members (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id      INTEGER NOT NULL,
    user_id      INTEGER,
    display_name TEXT,
    access_level TEXT NOT NULL DEFAULT 'edit',
    joined_at    TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS messages (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id      INTEGER NOT NULL,
    user_id      INTEGER,
    username     TEXT,
    message_type TEXT NOT NULL DEFAULT 'general',
    content      TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS code_versions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL,
    user_id    INTEGER,
    username   TEXT,
    code       TEXT NOT NULL,
    language   TEXT NOT NULL DEFAULT 'python',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS room_shares (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id          INTEGER NOT NULL,
    token            TEXT UNIQUE NOT NULL,
    permission       TEXT NOT NULL DEFAULT 'edit',
    label            TEXT,
    created_by       INTEGER,
    created_by_name  TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    revoked          INTEGER NOT NULL DEFAULT 0,
    expires_at       TEXT,
    access_count     INTEGER NOT NULL DEFAULT 0,
    last_accessed_at TEXT,
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS activity_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL,
    user_id    INTEGER,
    username   TEXT,
    action     TEXT NOT NULL,
    detail     TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS work_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL,
    user_id    INTEGER,
    username   TEXT,
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS form_submissions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL,
    form_name  TEXT NOT NULL DEFAULT 'form',
    fields     TEXT NOT NULL DEFAULT '{}',
    user_id    INTEGER,
    username   TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS room_files (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id    INTEGER NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'file',
    path       TEXT NOT NULL,
    content    TEXT NOT NULL DEFAULT '',
    language   TEXT NOT NULL DEFAULT 'python',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (room_id) REFERENCES rooms(id),
    UNIQUE(room_id, path)
);

CREATE TABLE IF NOT EXISTS hidden_messages (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY(message_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id);
CREATE INDEX IF NOT EXISTS idx_members_room ON room_members(room_id);
CREATE INDEX IF NOT EXISTS idx_versions_room ON code_versions(room_id);
CREATE INDEX IF NOT EXISTS idx_shares_room ON room_shares(room_id);
CREATE INDEX IF NOT EXISTS idx_activity_room ON activity_log(room_id);
CREATE INDEX IF NOT EXISTS idx_notes_room ON work_notes(room_id);
CREATE INDEX IF NOT EXISTS idx_files_room ON room_files(room_id);
CREATE INDEX IF NOT EXISTS idx_form_submissions_room ON form_submissions(room_id);
"""


# ---------------------------------------------------------------------------
# Low-level connection helpers
# ---------------------------------------------------------------------------
def connect():
    """Open a connection to the SQLite database and return it."""
    conn = sqlite3.connect(config.db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    """Create the tables if they do not exist yet (safe to run every start)."""
    conn = connect()
    try:
        conn.executescript(SCHEMA)
        _migrate(conn)
        conn.commit()
    finally:
        conn.close()


def _migrate(conn):
    """Add columns that newer versions of VibeSpace expect.

    CREATE TABLE IF NOT EXISTS never adds a column to a table that already
    exists, so an old database file needs a small ALTER TABLE pass.
    """
    additions = [
        ("users", "display_name", "TEXT"),
        ("room_members", "access_level", "TEXT NOT NULL DEFAULT 'edit'"),
        ("messages", "deleted_for_all", "INTEGER NOT NULL DEFAULT 0"),
    ]
    for table, column, definition in additions:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(%s)" % table)}
        if column not in cols:
            conn.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, column, definition))


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------
def create_user(username, email, password_hash, role="user"):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)",
            (username, email, password_hash, role),
        )
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False
    finally:
        conn.close()


def get_user_by_username(username):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_login_user(identifier):
    conn = connect()
    try:
        if "@" in identifier:
            rows = conn.execute("SELECT * FROM users WHERE lower(email)=lower(?)", (identifier,)).fetchall()
        else:
            row = conn.execute("SELECT * FROM users WHERE username=?", (identifier,)).fetchone()
            if row:
                return dict(row)
            rows = conn.execute("SELECT * FROM users WHERE lower(username)=lower(?)", (identifier,)).fetchall()
        return dict(rows[0]) if len(rows) == 1 else None
    finally:
        conn.close()


def create_named_user(name, email, password_hash, role="user"):
    import re, uuid
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT 1 FROM users WHERE lower(email)=lower(?)", (email,)).fetchone():
            return None
        base = re.sub(r"[^a-zA-Z0-9_-]", "_", name).strip("_-").lower()[:20] or "user"
        if len(base) < 3:
            base = "user_" + base
        username = base
        while conn.execute("SELECT 1 FROM users WHERE lower(username)=lower(?)", (username,)).fetchone():
            username = base[:11] + "_" + uuid.uuid4().hex[:8]
        cur = conn.execute("INSERT INTO users (username,email,password_hash,role,display_name) VALUES (?,?,?,?,?)", (username,email,password_hash,role,name))
        row = conn.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone()
        conn.commit()
        return dict(row)
    finally:
        conn.close()


def get_user_by_id(user_id):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def update_password_hash(user_id, password_hash):
    """Upgrade an old password hash to Django's native format after login."""
    conn = connect()
    try:
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                     (password_hash, user_id))
        conn.commit()
        return True
    finally:
        conn.close()


def get_users_safe():
    """Safe user list for the admin dashboard (no password fields)."""
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT id, username, email, role, created_at FROM users ORDER BY id"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def count_users():
    conn = connect()
    try:
        return conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Rooms
# ---------------------------------------------------------------------------
def create_room(room_code, name, owner_id=None):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO rooms (room_code, name, owner_id) VALUES (?, ?, ?)",
            (room_code, name, owner_id),
        )
        conn.commit()
        room = conn.execute("SELECT * FROM rooms WHERE room_code = ?", (room_code,)).fetchone()
        return dict(room) if room else None
    finally:
        conn.close()


def get_room_by_code(room_code):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM rooms WHERE room_code = ?", (room_code,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_room_by_id(room_id):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM rooms WHERE id = ?", (room_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_rooms_for_user(user_id):
    """Rooms the user owns OR has joined, newest first."""
    conn = connect()
    try:
        rows = conn.execute(
            """
            SELECT DISTINCT r.* FROM rooms r
            LEFT JOIN room_members m ON m.room_id = r.id
            WHERE r.owner_id = ? OR m.user_id = ?
            ORDER BY r.created_at DESC
            """,
            (user_id, user_id),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_all_rooms():
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT r.*, u.username AS owner_name FROM rooms r "
            "LEFT JOIN users u ON u.id = r.owner_id ORDER BY r.created_at DESC"
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def add_room_member(room_id, user_id=None, display_name=None, access_level="edit"):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO room_members (room_id, user_id, display_name, access_level) "
            "VALUES (?, ?, ?, ?)",
            (room_id, user_id, display_name, access_level),
        )
        conn.commit()
        return True
    finally:
        conn.close()


def get_member_access(room_id, user_id):
    """Return 'owner' | 'edit' | 'view' | None for this user in this room."""
    room = get_room_by_id(room_id)
    if room and room.get("owner_id") == user_id:
        return "owner"
    conn = connect()
    try:
        row = conn.execute(
            "SELECT access_level FROM room_members WHERE room_id = ? AND user_id = ?",
            (room_id, user_id),
        ).fetchone()
        return row["access_level"] if row else None
    finally:
        conn.close()


def get_room_members(room_id):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM room_members WHERE room_id = ? ORDER BY joined_at", (room_id,)
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def count_rooms():
    conn = connect()
    try:
        return conn.execute("SELECT COUNT(*) AS c FROM rooms").fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Messages (chat)
# ---------------------------------------------------------------------------
def add_message(room_id, user_id, username, message_type, content):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO messages (room_id, user_id, username, message_type, content) "
            "VALUES (?, ?, ?, ?, ?)",
            (room_id, user_id, username, message_type, content),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM messages WHERE id = last_insert_rowid()").fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_messages(room_id, limit=100, user_id=None):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT m.* FROM messages m WHERE m.room_id = ? AND NOT EXISTS "
            "(SELECT 1 FROM hidden_messages h WHERE h.message_id=m.id AND h.user_id=?) "
            "ORDER BY m.id DESC LIMIT ?", (room_id, user_id, limit)
        ).fetchall()
        return list(reversed([dict(r) for r in rows]))
    finally:
        conn.close()


def delete_chat_message(room_id, message_id, user_id, scope):
    conn = connect()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM messages WHERE room_id=? AND id=?", (room_id,message_id)).fetchone()
            if not row:
                return False
            if scope == "everyone":
                if row["user_id"] != user_id:
                    return False
                conn.execute("UPDATE messages SET content=?, deleted_for_all=1 WHERE id=?", ("This message was deleted", message_id))
            elif scope == "me":
                conn.execute("INSERT OR IGNORE INTO hidden_messages(message_id,user_id) VALUES(?,?)", (message_id,user_id))
            else:
                return False
        return True
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Code versions
# ---------------------------------------------------------------------------
def save_code_version(room_id, user_id, username, code, language):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO code_versions (room_id, user_id, username, code, language) "
            "VALUES (?, ?, ?, ?, ?)",
            (room_id, user_id, username, code, language),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM code_versions WHERE id = last_insert_rowid()").fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_versions(room_id):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM code_versions WHERE room_id = ? ORDER BY id DESC", (room_id,)
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_version_by_id(version_id):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM code_versions WHERE id = ?", (version_id,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_latest_version(room_id):
    """The most recent saved code snapshot for a room (or None)."""
    conn = connect()
    try:
        row = conn.execute(
            "SELECT * FROM code_versions WHERE room_id = ? ORDER BY id DESC LIMIT 1",
            (room_id,),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def is_room_member(room_id, user_id):
    conn = connect()
    try:
        row = conn.execute(
            "SELECT id FROM room_members WHERE room_id = ? AND user_id = ?",
            (room_id, user_id),
        ).fetchone()
        return row is not None
    finally:
        conn.close()


def count_messages():
    conn = connect()
    try:
        return conn.execute("SELECT COUNT(*) AS c FROM messages").fetchone()["c"]
    finally:
        conn.close()


def count_versions():
    conn = connect()
    try:
        return conn.execute("SELECT COUNT(*) AS c FROM code_versions").fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Sharing: every work (room) owns its own set of share links
# ---------------------------------------------------------------------------
def create_share(room_id, token, permission, created_by, created_by_name,
                 label=None, expires_at=None):
    if permission not in ("view", "edit"):
        raise ValueError("permission must be 'view' or 'edit'")
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO room_shares (room_id, token, permission, label, created_by, "
            "created_by_name, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (room_id, token, permission, label, created_by, created_by_name, expires_at),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM room_shares WHERE token = ?", (token,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_share_by_token(token):
    conn = connect()
    try:
        row = conn.execute("SELECT * FROM room_shares WHERE token = ?", (token,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_shares_for_room(room_id):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM room_shares WHERE room_id = ? ORDER BY id DESC", (room_id,)
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def set_share_revoked(share_id, revoked):
    conn = connect()
    try:
        conn.execute("UPDATE room_shares SET revoked = ? WHERE id = ?",
                     (1 if revoked else 0, share_id))
        conn.commit()
    finally:
        conn.close()


def touch_share(share_id):
    """Record that somebody actually opened this share link."""
    conn = connect()
    try:
        conn.execute(
            "UPDATE room_shares SET access_count = access_count + 1, "
            "last_accessed_at = datetime('now', 'localtime') WHERE id = ?",
            (share_id,),
        )
        conn.commit()
    finally:
        conn.close()


def count_shares(room_id=None):
    conn = connect()
    try:
        if room_id is None:
            return conn.execute("SELECT COUNT(*) AS c FROM room_shares").fetchone()["c"]
        return conn.execute(
            "SELECT COUNT(*) AS c FROM room_shares WHERE room_id = ? AND revoked = 0",
            (room_id,),
        ).fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Activity log: an audit trail for every work
# ---------------------------------------------------------------------------
def log_activity(room_id, user_id, username, action, detail=None):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO activity_log (room_id, user_id, username, action, detail) "
            "VALUES (?, ?, ?, ?, ?)",
            (room_id, user_id, username, action, (detail or "")[:500]),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM activity_log WHERE id = last_insert_rowid()").fetchone()
        result = dict(row) if row else None
    finally:
        conn.close()
    # Push the new row to everyone watching this work's live log.
    # Imported here (not at module level) to avoid a circular import.
    if result:
        try:
            from core import rt
            rt.emit_activity(room_id, result)
        except Exception:
            pass
    return result


def get_activity(room_id, limit=200):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM activity_log WHERE room_id = ? ORDER BY id DESC LIMIT ?",
            (room_id, limit),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def count_activity(room_id=None):
    conn = connect()
    try:
        if room_id is None:
            return conn.execute("SELECT COUNT(*) AS c FROM activity_log").fetchone()["c"]
        return conn.execute(
            "SELECT COUNT(*) AS c FROM activity_log WHERE room_id = ?", (room_id,)
        ).fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Work notes
# ---------------------------------------------------------------------------
def add_note(room_id, user_id, username, body):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO work_notes (room_id, user_id, username, body) VALUES (?, ?, ?, ?)",
            (room_id, user_id, username, body),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM work_notes WHERE id = last_insert_rowid()").fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_notes(room_id, limit=100):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM work_notes WHERE room_id = ? ORDER BY id DESC LIMIT ?",
            (room_id, limit),
        ).fetchall()
        return list(reversed([dict(r) for r in rows]))
    finally:
        conn.close()


def count_notes(room_id=None):
    conn = connect()
    try:
        if room_id is None:
            return conn.execute("SELECT COUNT(*) AS c FROM work_notes").fetchone()["c"]
        return conn.execute(
            "SELECT COUNT(*) AS c FROM work_notes WHERE room_id = ?", (room_id,)
        ).fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Form submissions (data entered into HTML forms running in the preview)
# ---------------------------------------------------------------------------
def add_form_submission(room_id, form_name, fields, user_id=None, username=None):
    """Store one submitted HTML form as JSON. Returns the inserted row."""
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO form_submissions "
            "(room_id, form_name, fields, user_id, username) VALUES (?, ?, ?, ?, ?)",
            (room_id, form_name, fields, user_id, username),
        )
        conn.commit()
        row = conn.execute(
            "SELECT * FROM form_submissions WHERE id = last_insert_rowid()"
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_form_submissions(room_id, limit=200):
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT * FROM form_submissions WHERE room_id = ? ORDER BY id DESC LIMIT ?",
            (room_id, limit),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def count_form_submissions(room_id=None):
    conn = connect()
    try:
        if room_id is None:
            return conn.execute(
                "SELECT COUNT(*) AS c FROM form_submissions"
            ).fetchone()["c"]
        return conn.execute(
            "SELECT COUNT(*) AS c FROM form_submissions WHERE room_id = ?", (room_id,)
        ).fetchone()["c"]
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Tiny key/value settings (used for app-wide preferences)
# ---------------------------------------------------------------------------
def get_setting(key, default=None):
    conn = connect()
    try:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default
    finally:
        conn.close()


def set_setting(key, value):
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, str(value)),
        )
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Room files: every work (room) owns a small file system (folders + files)
#
# Viva explanation: "each room has its own file table - a row is either a
# folder or a file; file paths like src/main.py describe where it lives."
# ---------------------------------------------------------------------------
def get_room_files(room_id):
    """All folders + files of a room, folders first, then by path."""
    conn = connect()
    try:
        rows = conn.execute(
            "SELECT kind, path, content, language, created_at, updated_at "
            "FROM room_files WHERE room_id = ? "
            "ORDER BY kind DESC, path",
            (room_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def get_file(room_id, path):
    conn = connect()
    try:
        row = conn.execute(
            "SELECT kind, path, content, language, created_at, updated_at "
            "FROM room_files WHERE room_id = ? AND path = ?",
            (room_id, path),
        ).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def create_file(room_id, kind, path, content="", language="python"):
    """Create one folder or file row. Returns True on success."""
    if kind not in ("file", "folder"):
        return False
    conn = connect()
    try:
        conn.execute(
            "INSERT INTO room_files (room_id, kind, path, content, language) "
            "VALUES (?, ?, ?, ?, ?)",
            (room_id, kind, path, content, language),
        )
        conn.commit()
        return True
    except sqlite3.IntegrityError:
        return False
    finally:
        conn.close()


def ensure_folder_chain(room_id, folder_path):
    """Make sure every folder on the way exists (e.g. 'src' for 'src/a.py')."""
    parts = [p for p in (folder_path or "").split("/") if p]
    path = ""
    for part in parts:
        path = part if not path else path + "/" + part
        if not get_file(room_id, path):
            create_file(room_id, "folder", path)


def update_file(room_id, path, content, language=None):
    """Auto-save: write the latest content of one file. Returns True if saved."""
    if language == "image": return False
    conn = connect()
    try:
        if language:
            cur = conn.execute(
                "UPDATE room_files SET content = ?, language = ?, "
                "updated_at = datetime('now', 'localtime') "
                "WHERE room_id = ? AND path = ? AND kind = 'file' AND language != 'image'",
                (content, language, room_id, path),
            )
        else:
            cur = conn.execute(
                "UPDATE room_files SET content = ?, "
                "updated_at = datetime('now', 'localtime') "
                "WHERE room_id = ? AND path = ? AND kind = 'file' AND language != 'image'",
                (content, room_id, path),
            )
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def rename_file(room_id, old_path, new_path):
    """Rename a folder or file. Folder rename also moves everything inside."""
    conn = connect()
    try:
        conn.execute(
            "UPDATE room_files SET path = ?, updated_at = datetime('now', 'localtime') "
            "WHERE room_id = ? AND path = ?",
            (new_path, room_id, old_path),
        )
        conn.execute(
            "UPDATE room_files SET path = ? || SUBSTR(path, ?), "
            "updated_at = datetime('now', 'localtime') "
            "WHERE room_id = ? AND path LIKE ?",
            (new_path, len(old_path) + 1, room_id, old_path + "/%"),
        )
        conn.commit()
        return True
    finally:
        conn.close()


def delete_file(room_id, path):
    """Delete a folder or file. Folder delete removes everything inside too."""
    conn = connect()
    try:
        conn.execute("DELETE FROM room_files WHERE room_id = ? AND path = ?",
                     (room_id, path))
        conn.execute("DELETE FROM room_files WHERE room_id = ? AND path LIKE ?",
                     (room_id, path + "/%"))
        conn.commit()
        return True
    finally:
        conn.close()


def delete_all_files(room_id):
    """Used when restoring a version snapshot (replace the whole tree)."""
    conn = connect()
    try:
        conn.execute("DELETE FROM room_files WHERE room_id = ?", (room_id,))
        conn.commit()
    finally:
        conn.close()