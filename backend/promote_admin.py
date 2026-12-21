"""把已有账号设为管理员（或取消）：在 backend 目录下运行
    .venv\Scripts\python.exe promote_admin.py <用户名>
    .venv\Scripts\python.exe promote_admin.py <用户名> --revoke
"""
import sys

from app.db import get_db


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    revoke = "--revoke" in sys.argv
    if not args:
        print("用法：python promote_admin.py <用户名> [--revoke]")
        return 1
    username = args[0].strip()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        if not row:
            print(f"找不到账号：{username}")
            return 1
        if revoke:
            if row["role"] != "admin":
                print(f"{username} 不是管理员")
                return 0
            others = conn.execute("SELECT COUNT(*) c FROM users WHERE role='admin' AND username<>?", (username,)).fetchone()["c"]
            if others < 1:
                print("至少要保留一个管理员，未更改")
                return 1
            conn.execute("UPDATE users SET role='student' WHERE username=?", (username,))
            print(f"已取消 {username} 的管理员身份")
        else:
            if row["role"] == "admin":
                print(f"{username} 已经是管理员")
                return 0
            conn.execute("UPDATE users SET role='admin' WHERE username=?", (username,))
            print(f"已把 {username} 设为管理员；重新打开或刷新页面后，侧栏账号菜单里会出现「账号管理」")
    return 0


if __name__ == "__main__":
    sys.exit(main())
