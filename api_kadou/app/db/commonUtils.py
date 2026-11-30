from app.schemas.commonUtils import PersonnelDto
from app.sql.sql_Init import load_sql
from sqlalchemy import text
from sqlalchemy.orm import Session


def _current_personnel(rows) -> list[PersonnelDto]:
    by_emp: dict[str, list] = {}
    for r in rows:
        by_emp.setdefault(r["employee_no"], []).append(r)
    return [_row_to_personnel(_pick_current_row(items)) for items in by_emp.values()]


def _personnel_rows(db: Session, year_id: int):
    return (
        db.execute(
            text(load_sql("work_status.sql", "personnel")),
            {"year_id": str(year_id)},
        )
        .mappings()
        .all()
    )


def _row_to_personnel(r) -> PersonnelDto:
    return PersonnelDto(
        employeeNo=r["employee_no"],
        name=r["person_name"] or "",
        departmentId=(r["department_id"] if r["department_id"] is None else str(r["department_id"])),
        role=r["role"] or "",
        leavePlan=r["leave_plan"],
    )


# 要員マスタの複数行から「現在の所属」の行を選ぶ。
def _pick_current_row(rows):
    idou_rows = [r for r in rows if (r["idoubi"] or "")]
    if idou_rows:
        return max(idou_rows, key=lambda r: r["idoubi"])
    # 異動日の無いデータ: 異動フラグ付きの行、無ければ最後の行
    flagged = [r for r in rows if (r["idou_flag"] or "0") == "1"]
    if flagged:
        return flagged[-1]
    return rows[-1]
