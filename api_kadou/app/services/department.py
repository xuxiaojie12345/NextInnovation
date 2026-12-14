from app.core.errors import BusinessException
from app.db.sql_Init import load_sql
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

# 操作者が指定されない場合のフォールバック（認証情報が取れないとき用）
_DEFAULT_OP_USER = "ADMIN"

# 部門一覧を取得する。
def get_departments_list(db: Session, year_id: str) -> list[dict]:
    rows = db.execute(text(load_sql("department.sql", "get_department")), {"year_id": year_id}).mappings().all()
    return [_row_to_department(r) for r in rows]

def _row_to_department(r) -> dict:
    return {
        "departmentId": str(int(r["department_id"])),
        "name": r["department_name"],
        "departmentAlisa": r["department_alisa"] or "",
        "location": r["location"],
        "kind": r["kind"] or "dept",
    }

# 部門を追加し、作成した部門を返す
def create_department(db: Session, year_id: str, data: dict, op_user: str | None = _DEFAULT_OP_USER) -> dict:
    conn = db.connection()
    try:
        res = conn.execute(
            text(load_sql("department.sql", "insert")),
            {
                "year_id": year_id,
                "department_name": data["name"],
                "department_alisa": data.get("departmentAlisa") or "",
                "location": data["location"],
                "kind": data["kind"] or "dept",
                "op_user": op_user,
            },
        )
    except IntegrityError:
        raise BusinessException(status_code=409, message_id="E_KADOU_077")
    db.commit()
    department_id = str(res.lastrowid)
    return {
        "departmentId": department_id,
        "name": data["name"],
        "departmentAlisa": data.get("department_alisa") or "",
        "location": data["location"],
        "kind": data["kind"] or "dept",
    }

# 部門を更新して更新後の部門を返す。
def update_department(
    db: Session,
    year_id: str,
    department_id: str,
    data: dict,
    op_user: str | None = _DEFAULT_OP_USER,
) -> dict:
    conn = db.connection()
    res = conn.execute(
        text(load_sql("department.sql", "update")),
        {
            "year_id": year_id,
            "department_id": department_id,
            "department_name": data["name"],
            "department_alisa": data.get("departmentAlisa") or "",
            "location": data["location"],
            "kind": data["kind"] or "dept",
            "op_user": op_user,
        },
    )
    db.commit()
    if res.rowcount == 0:
        raise BusinessException(status_code=404, message_id="E_KADOU_079")
    return {
        "departmentId": department_id,
        "name": data["name"],
        "departmentAlisa": data.get("departmentAlisa") or "",
        "location": data["location"],
        "kind": data["kind"] or "dept",
    }


# 部門を削除する。
def delete_department(db: Session, year_id: str, department_id: str) -> None:
    counts = {
        name: db.execute(
            text(load_sql("department.sql", name)),
            {"year_id": year_id, "department_id": department_id},
        ).scalar_one()
        for name in ("personnel_count", "project_count", "assignment_count")
    }
    reasons = [
        reason
        for name, reason in (
            ("personnel_count", "要員"),
            ("project_count", "プロジェクト"),
            ("assignment_count", "要員稼働データ（異動の旧行を含む）"),
        )
        if counts[name]
    ]
    if reasons:
        raise BusinessException(
            status_code=403,
            message_id="E_KADOU_065",
            params=["・".join(reasons)],
        )
    conn = db.connection()
    res = conn.execute(
        text(load_sql("department.sql", "delete")),
        {"year_id": year_id, "department_id": department_id},
    )
    db.commit()
    if res.rowcount == 0:
        raise BusinessException(status_code=404, message_id="E_KADOU_079")
