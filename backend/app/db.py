import json
import sqlite3
import time
from contextlib import contextmanager
from typing import Any, Iterator

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users(
  username TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',
  plan TEXT NOT NULL DEFAULT 'paid',
  balance INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT NOT NULL DEFAULT '',
  daily_limit INTEGER NOT NULL DEFAULT 0,
  guide_read INTEGER NOT NULL DEFAULT 0,
  email TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS invites(
  code TEXT PRIMARY KEY,
  plan TEXT NOT NULL DEFAULT 'paid',
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  gift INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0,
  used_by TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS redeem_codes(
  code TEXT PRIMARY KEY,
  amount INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  revoked INTEGER NOT NULL DEFAULT 0,
  used_by TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_shares(
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  username TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  messages TEXT NOT NULL DEFAULT '[]',
  files TEXT NOT NULL DEFAULT '[]',
  allow_fork INTEGER NOT NULL DEFAULT 1,
  revoked INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS share_downloads(
  ip TEXT NOT NULL,
  day TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(ip, day)
);

CREATE TABLE IF NOT EXISTS tf_auth_links(
  sub TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tf_auth_states(
  state TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  next_path TEXT NOT NULL DEFAULT '/',
  redirect_uri TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS providers(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'openai',
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  markup TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS captchas(
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS email_codes(
  username TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS email_outbox(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS models(
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  upstream_name TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  default_effort TEXT NOT NULL DEFAULT '',
  locked_effort TEXT NOT NULL DEFAULT '',
  supports_reasoning INTEGER NOT NULL DEFAULT 0,
  price_input TEXT NOT NULL DEFAULT '0',
  price_output TEXT NOT NULL DEFAULT '0',
  price_cache_read TEXT NOT NULL DEFAULT '0',
  price_cache_write5m TEXT NOT NULL DEFAULT '0',
  price_cache_write1h TEXT NOT NULL DEFAULT '0',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chats(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'general',
  group_id TEXT,
  done_at INTEGER,
  model TEXT NOT NULL DEFAULT '',
  effort TEXT NOT NULL DEFAULT '',
  leaf_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chats_user ON chats(username, updated_at);

CREATE TABLE IF NOT EXISTS groups(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  title TEXT NOT NULL,
  collapsed INTEGER NOT NULL DEFAULT 0,
  is_project INTEGER NOT NULL DEFAULT 0,
  project_notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL,
  parts TEXT NOT NULL DEFAULT '[]',
  metadata TEXT NOT NULL DEFAULT '{}',
  parent_id TEXT,
  created_at INTEGER NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);

CREATE TABLE IF NOT EXISTS usage_events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  chat_id TEXT,
  message_id TEXT,
  model_id TEXT,
  kind TEXT NOT NULL DEFAULT 'chat',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_miss_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  charged INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_events(username, day);
CREATE INDEX IF NOT EXISTS idx_usage_chat ON usage_events(chat_id);

CREATE TABLE IF NOT EXISTS ledger(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tags(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS highlights(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  chat_id TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  before TEXT NOT NULL DEFAULT '',
  after TEXT NOT NULL DEFAULT '',
  shown TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_highlights_user ON highlights(username, created_at);

CREATE TABLE IF NOT EXISTS notes(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  sources TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  chat_id TEXT NOT NULL DEFAULT '',
  tutor_made INTEGER NOT NULL DEFAULT 0,
  student_at INTEGER,
  deleted_at INTEGER,
  rev INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cards(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  note_id TEXT NOT NULL DEFAULT '',
  highlight_id TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '{}',
  back TEXT NOT NULL DEFAULT '',
  asked TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '{}',
  author TEXT NOT NULL DEFAULT 'rule',
  tier INTEGER NOT NULL DEFAULT 0,
  reviews INTEGER NOT NULL DEFAULT 0,
  mastered INTEGER NOT NULL DEFAULT 0,
  left INTEGER NOT NULL DEFAULT 0,
  left_at INTEGER,
  due_day TEXT NOT NULL DEFAULT '',
  skipped_day TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  decks TEXT NOT NULL DEFAULT '[]',
  rev INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_user ON cards(username, due_day);

CREATE TABLE IF NOT EXISTS decks(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  title TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id TEXT NOT NULL,
  username TEXT NOT NULL,
  grade INTEGER NOT NULL,
  prev_tier INTEGER NOT NULL DEFAULT 0,
  prev_due TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notices(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  username TEXT,
  at INTEGER NOT NULL,
  retracted_at INTEGER
);
CREATE TABLE IF NOT EXISTS notice_reads(
  notice_id TEXT NOT NULL,
  username TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY(notice_id, username)
);

CREATE TABLE IF NOT EXISTS praises(
  message_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  username TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_reports(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  chat_id TEXT NOT NULL DEFAULT '',
  message_id TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS message_feedback(
  message_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  username TEXT NOT NULL,
  rating TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_chat ON message_feedback(chat_id);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(config.DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def now_ms() -> int:
    return int(time.time() * 1000)


def row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {k: row[k] for k in row.keys()}


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, str(value)),
    )


def json_loads(text: str | None, default: Any) -> Any:
    if not text:
        return default
    try:
        return json.loads(text)
    except Exception:
        return default


def init_db() -> None:
    from .security import hash_password

    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.WORKSPACE_DIR.mkdir(parents=True, exist_ok=True)
    with get_db() as conn:
        conn.executescript(SCHEMA)

        # lightweight migrations for existing databases
        user_cols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "email" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''")
        if "email_verified" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0")
        prov_cols = {r[1] for r in conn.execute("PRAGMA table_info(providers)").fetchall()}
        if "markup" not in prov_cols:
            conn.execute("ALTER TABLE providers ADD COLUMN markup TEXT NOT NULL DEFAULT ''")
        share_cols = {r[1] for r in conn.execute("PRAGMA table_info(chat_shares)").fetchall()}
        if "expires_at" not in share_cols:
            conn.execute("ALTER TABLE chat_shares ADD COLUMN expires_at INTEGER")

        if not conn.execute("SELECT 1 FROM users WHERE username=?", (config.DEFAULT_ADMIN_USERNAME,)).fetchone():
            admin_balance = 10_000_000  # 首次建库给管理员的初始余额（元 × 1e6，即 10 元）
            conn.execute(
                "INSERT INTO users(username, password_hash, display_name, role, balance, created_at) VALUES(?,?,?,?,?,?)",
                (
                    config.DEFAULT_ADMIN_USERNAME,
                    hash_password(config.DEFAULT_ADMIN_PASSWORD),
                    "管理员",
                    "admin",
                    admin_balance,
                    now_ms(),
                ),
            )
            conn.execute(
                "INSERT INTO ledger(username, kind, amount, note, created_at) VALUES(?,?,?,?,?)",
                (config.DEFAULT_ADMIN_USERNAME, "gift", admin_balance, "初始余额", now_ms()),
            )

        # default settings
        defaults = {
            "markup": "1",
            "general_default_model": "demo",
            "general_default_effort": "low",
            "registration_open": "1",
            "require_invite": "0",
            "register_gift": "0",
            "site_name": "TF AI",
            "site_icon_url": "",
            "deepseek_search_api_key": "",
            "deepseek_search_base_url": "https://api.deepseek.com",
            "deepseek_native_tools": "1",
            "tf_auth_enabled": "0",
            "tf_auth_base_url": "",
            "tf_auth_client_id": "",
            "tf_auth_client_secret": "",
            "tf_auth_scopes": "openid profile email",
            "tf_auth_allow_register": "1",
            "tf_auth_redirect_uri": "",
            "private_skills": "[]",
            "captcha_provider": "off",
            "captcha_site_key": "",
            "captcha_secret_key": "",
            "captcha_on_login": "0",
            "captcha_on_register": "0",
            "smtp_host": "",
            "smtp_port": "587",
            "smtp_username": "",
            "smtp_password": "",
            "smtp_from": "",
            "smtp_tls": "starttls",
            "email_required": "0",
            "email_verify_required": "0",
            "email_dev_mode": "0",
            "recharge_enabled": "0",
            "recharge_note": "## 充值说明\n\n如需充值，请联系管理员获取兑换码，在下方输入兑换码即可把面额充入余额。\n\n- 每个兑换码只能兑换一次；\n- 兑换成功后余额立即到账。",
            "terms": "",
        }
        for k, v in defaults.items():
            if conn.execute("SELECT 1 FROM settings WHERE key=?", (k,)).fetchone() is None:
                conn.execute("INSERT INTO settings(key, value) VALUES(?,?)", (k, v))

        # migrate the old default brand name to the new default
        conn.execute("UPDATE settings SET value='TF AI' WHERE key='site_name' AND value='TFAI'")

        # seed demo provider + model so the app works out of the box
        if not conn.execute("SELECT 1 FROM providers").fetchone():
            conn.execute(
                "INSERT INTO providers(id, name, type, base_url, api_key, created_at) VALUES(?,?,?,?,?,?)",
                ("p_demo", "内置演示接口", "mock", "", "", now_ms()),
            )
        if not conn.execute("SELECT 1 FROM models").fetchone():
            conn.execute(
                """INSERT INTO models(id, label, provider_id, upstream_name, enabled, sort,
                    default_effort, locked_effort, supports_reasoning, price_input, price_output,
                    price_cache_read, price_cache_write5m, price_cache_write1h, created_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                ("demo", "演示模型", "p_demo", "demo", 1, 0, "low", "", 1,
                 "2", "8", "0.2", "2", "2", now_ms()),
            )
