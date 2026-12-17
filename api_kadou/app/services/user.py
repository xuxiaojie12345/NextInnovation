from app.core.errors import BusinessException
from app.db.sql_Init import load_sql
from app.schemas.user import User
from sqlalchemy import text
from sqlalchemy.orm import Session

# 操作者が指定されない場合のフォールバック（認証情報が取れないとき用）
_DEFAULT_OP_USER = "ADMIN"

# 役職区分コード → 表示名（jn_user_table.yakushoku_kubun）
_YAKUSHOKU_LABELS: dict[str, str] = {
    "0": "部長",
    "1": "管理者",
    "2": "事業部長",
}

# フロントの役職文字列 → DB の役職区分コード（0=部長 / 1=管理者 / 2=事業部長）
_ROLE_TO_KUBUN: dict[str, str] = {
    "bucho": "0",
    "admin": "1",
    "jigyo-bucho": "2",
}


# 役職区分コード → 表示名（未定義の区分は部長扱い）
def _role_label(kubun: str) -> str:
    return _YAKUSHOKU_LABELS.get(kubun, "部長")


# フロントが送る役職文字列（bucho/admin/jigyo-bucho）を DB コード（0/1/2）に変換する。
# すでに数字コードで来た場合はそのまま返す（幂等）。
def _to_kubun(role: str | None) -> str | None:
    if role is None:
        return None
    return _ROLE_TO_KUBUN.get(role, role)


def _row_to_user(r) -> User:
    return User(
        userId=r["user_id"],
        name=r["shimei"],
        role=r["yakushoku_kubun"],
        roleLabel=_role_label(r["yakushoku_kubun"]),
        departmentId=r["department_id"] or None,
        password=r["password"],
    )


# ユーザー一覧を返す。
def list_users(db: Session) -> list[User]:
    rows = db.execute(text(load_sql("user.sql", "list"))).mappings().all()
    return [_row_to_user(r) for r in rows]


# ユーザーを追加し、作成したユーザーを返す。
def create_user(db: Session, data: dict, op_user: str | None = _DEFAULT_OP_USER) -> User | None:
    if _get_user(db, data["userId"]) is not None:
        raise BusinessException(
            status_code=409,
            message_id="E_KADOU_066",
            params=[data["userId"]],
        )
    db.execute(
        text(load_sql("user.sql", "insert")),
        {
            "user_id": data["userId"],
            "shimei": data["name"],
            "yakushoku_kubun": _to_kubun(data.get("role")),
            # department_id は NOT NULL。未選択を表す「全部門」は NULL でなく '' を入れる
            "department_id": data.get("departmentId") or "",
            "password": data["password"],
            "register_user": op_user,
            "update_user": op_user,
        },
    )
    db.commit()
    return _get_user(db, data["userId"])


# ユーザーを更新して更新後のユーザーを返す。
def update_user(db: Session, user_id: str, data: dict, op_user: str | None = _DEFAULT_OP_USER) -> User | None:
    conn = db.connection()
    res = conn.execute(
        text(load_sql("user.sql", "update")),
        {
            "user_id": user_id,
            "shimei": data["name"],
            "yakushoku_kubun": _to_kubun(data.get("role")),
            "department_id": data.get("departmentId") or "",
            "password": data["password"],
            "update_user": op_user,
        },
    )
    db.commit()
    if res.rowcount == 0:
        raise BusinessException(status_code=404, message_id="E_KADOU_079")
    return _get_user(db, user_id)


# ユーザーを削除する
def delete_user(db: Session, user_id: str) -> None:
    conn = db.connection()
    res = conn.execute(text(load_sql("user.sql", "delete")), {"user_id": user_id})
    db.commit()
    if res.rowcount == 0:
        raise BusinessException(status_code=404, message_id="E_KADOU_079")


# ユーザー単件を取得する
def _get_user(db: Session, user_id: str) -> User | None:
    row = db.execute(text(load_sql("user.sql", "get")), {"user_id": user_id}).mappings().first()
    if row is None:
        return None
    return _row_to_user(row)
