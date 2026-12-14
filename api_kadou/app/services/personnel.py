from app.core.audit import normalize_op_user, system_now
# 年度 + 社員番号で要員情報を1件取得する。存在しない場合は None を返す。
from app.schemas.personnel import (
    PersonnelSaveRequest,
    PersonnelImportRequest,
    PersonnelImportResult,
    PersonnelImportRow,
    )
from app.core.errors import BusinessException
from app.db.sql_Init import load_sql
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
# 操作者が指定されない場合のフォールバック（認証情報が取れないとき用）
_DEFAULT_OP_USER = normalize_op_user(None)

# 未指定時の既定値（DB の NOT NULL 制約を満たすため）
_DEFAULT_ROLE = "要員"
# 異動フラグの初期値：0 = 異動なし
_DEFAULT_IDOU_FLAG = "0"
# 文字列長の上限（DB 定義に合わせる）
_MAX_EMPLOYEE_NO = 5
_MAX_PERSON_NAME = 20
_MAX_ROLE = 6
_MAX_DEPARTMENT_NAME = 20


def get_personnel(db: Session, year_id: str, employee_no: str) -> dict | None:
    row = (
        db.execute(
            text(load_sql("personnel.sql", "personnel_select")),
            {"year_id": year_id, "employee_no": employee_no},
        )
        .mappings()
        .first()
    )
    if row is None:
        return None
    return {
        "id": row["employee_no"],
        "employeeNo": row["employee_no"],
        "name": row["person_name"],
        "department": row["department_name"],
        "role": row["role"],
        "leavePlan": row["leave_plan"],
    }


# 要員情報を1件取得する（存在しなければ業務エラー）。
def fetch_personnel_info(db: Session, year_id: str, employee_no: str) -> dict:
    no = (employee_no or "").strip()
    if not no:
        raise BusinessException(status_code=400, message_id="E_KADOU_030")

    personnel = get_personnel(db, year_id, no)
    if personnel is None:
        raise BusinessException(status_code=404, message_id="I_KADOU_006", params=[no])
    return personnel  

# 要員を保存する（年度 + 社員番号で upsert）。
def save_personnel(
    db: Session,
    year_id: str,
    employee_no: str,
    data: PersonnelSaveRequest,
    op_user: str = _DEFAULT_OP_USER,
) -> tuple[dict, bool]:
    op_user = normalize_op_user(op_user)
    now_dt = system_now(db)
    current = get_personnel(db, year_id, employee_no)

    if current is not None:
        # 既存データ → 更新
        # NOTE: 所属は更新時に変更できない（画面の「所属は変更不可」仕様）
        db.execute(
            text(load_sql("personnel.sql", "personnel_save_update")),
            {
                "year_id": year_id,
                "employee_no": employee_no,
                "person_name": data.name,
                "role": data.role or current.get("role") or _DEFAULT_ROLE,
                "leave_plan": (data.leavePlan if data.leavePlan is not None else current.get("leavePlan")),
                "now_dt": now_dt,
                "op_user": op_user,
            },
        )
        db.commit()
        saved = get_personnel(db, year_id, employee_no) or current
        return saved, False

    # 新規データ → 追加
    # 所属は必須（未指定のまま登録すると誤った部門に紐づくため、推測での補完はしない）
    if not data.departmentId:
        raise ValueError("所属を選択してください。")

    db.execute(
        text(load_sql("personnel.sql", "personnel_insert")),
        {
            "year_id": year_id,
            "employee_no": employee_no,
            "department_id": int(data.departmentId),
            "idou_flag": _DEFAULT_IDOU_FLAG,
            "idoubi": None,
            "person_name": data.name,
            "role": data.role or _DEFAULT_ROLE,
            "leave_plan": data.leavePlan,
            "now_dt": now_dt,
            "op_user": op_user,
        },
    )
    db.commit()
    saved = get_personnel(db, year_id, employee_no) or {
        "id": employee_no,
        "employeeNo": employee_no,
        "name": data.name,
        "department": None,
        "role": data.role or _DEFAULT_ROLE,
        "leavePlan": data.leavePlan,
    }
    return saved, True

# 要員を保存する（存在すれば更新・なければ追加）。
def register_personnel(
    db: Session,
    year_id: str,
    employee_no: str,
    data: PersonnelSaveRequest,
    x_user_id: str | None = None,
) -> dict:
    no = (employee_no or "").strip()
    if not no:
        raise BusinessException(status_code=400, message_id="E_KADOU_030")
    if not (data.name or "").strip():
        raise BusinessException(status_code=400, message_id="E_KADOU_034")

    op_user = normalize_op_user(x_user_id)
    try:
        saved, _created = save_personnel(db, year_id, no, data, op_user)
    except ValueError as e:
        raise BusinessException(status_code=400, message_id=str(e)) from e
    return saved

# 指定年度の部門一覧を返す。
def list_departments(db: Session, year_id: str) -> list[dict]:
    rows = db.execute(text(load_sql("personnel.sql", "list")), {"year_id": year_id}).mappings().all()
    return [_row_to_department(r) for r in rows]

def _row_to_department(r) -> dict:
    return {
        "departmentId": str(int(r["department_id"])),
        "name": r["department_name"],
        "alisa": r["department_alisa"] or "",
        "location": r["location"],
        "kind": r["kind"] or "dept",
    }

# 要員を削除する。削除できた場合は True を返す。
def delete_personnel(
    db: Session,
    year_id: str,
    employee_no: str,
) -> bool:
    conn = db.connection()
    res = conn.execute(
        text(load_sql("personnel.sql", "personnel_delete")),
        {"year_id": year_id, "employee_no": employee_no},
    )
    deleted = res.rowcount > 0

    if deleted:
        db.execute(
            text(load_sql("personnel.sql", "weekly_assignment_delete")),
            {"year_id": year_id, "employee_no": employee_no},
        )

    db.commit()
    return deleted

# 要員を削除する（当年度の稼働データもカスケード削除する）。
def remove_personnel(
    db: Session,
    year_id: str,
    employee_no: str,
) -> tuple[bool, int]:
    no = (employee_no or "").strip()
    if not no:
        raise BusinessException(status_code=400, message_id="E_KADOU_030")
    # 削除前に件数を控える（実際に消えた件数を返すため）
    weekly_count = count_weekly_assignments(db, year_id, no)


    if not delete_personnel(db, year_id, no):
        raise BusinessException(status_code=404, message_id="I_KADOU_006", params=[no])

    return True, weekly_count


# 指定年度 + 社員番号の週割当件数（jn_weekly_assignment_table）を返す。
def count_weekly_assignments(db: Session, year_id: str, employee_no: str) -> int:
    return int(
        db.execute(
            text(load_sql("personnel.sql", "weekly_assignment_count")),
            {"year_id": year_id, "employee_no": employee_no},
        ).scalar_one()
    )

# 社員情報を一括取り込みする（業務判断を含む入口）。
def import_personnel_or_raise(
    db: Session,
    year_id: str,
    payload: PersonnelImportRequest,
    x_user_id: str | None = None,
) -> PersonnelImportResult:
    op_user = normalize_op_user(x_user_id)
    result = import_personnel(db, year_id, payload, op_user)

    # ファイル全体を中止した場合は 409 で返す（1件も反映していない）。
    # NOTE: 画面がプレビューを復元できるよう result 全体を detail に含める。
    if result.aborted:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "KADOU_CONFLICT",
                "message": result.abortReason or "取り込みを中止しました。",
                "detail": "business",
                "result": result.model_dump(),
            },
        )
    return result

# "取り込み行の前後空白を除去する。
def _normalize(row: PersonnelImportRow) -> PersonnelImportRow:
    return PersonnelImportRow(
        employeeNo=row.employeeNo.strip(),
        name=row.name.strip(),
        role=row.role.strip(),
        department=row.department.strip(),
        line=row.line,
    )
# 警告メッセージ用の行ラベル（「3行目：」形式）。
def _label(row: PersonnelImportRow) -> str:
    """警告メッセージ用の行ラベル（「3行目：」形式）。"""
    return f"{row.line}行目：" if row.line else ""

# 取り込み行の検証を行い、問題を「すべて」返す（1 行 0〜複数件）。
def _validate_all(row: PersonnelImportRow, require_department: bool = True) -> list[str]:
    label = _label(row)
    problems: list[str] = []
    if not row.employeeNo:
        problems.append(f"{label}社員番号が空欄")
    elif len(row.employeeNo) > _MAX_EMPLOYEE_NO:
        problems.append(f"{label}社員番号「{row.employeeNo}」が {_MAX_EMPLOYEE_NO} 文字を超えています")
    if not row.name:
        problems.append(f"{label}社員番号「{row.employeeNo}」の名前が空欄")
    elif len(row.name) > _MAX_PERSON_NAME:
        problems.append(f"{label}社員番号「{row.employeeNo}」の名前が {_MAX_PERSON_NAME} 文字を超えています")
    if require_department and not row.department:
        problems.append(f"{label}社員番号「{row.employeeNo}」の所属が空欄")
    if len(row.role) > _MAX_ROLE:
        problems.append(f"{label}社員番号「{row.employeeNo}」の役割が {_MAX_ROLE} 文字を超えています")
    if len(row.department) > _MAX_DEPARTMENT_NAME:
        problems.append(f"{label}社員番号「{row.employeeNo}」の所属が {_MAX_DEPARTMENT_NAME} 文字を超えています")
    return problems

# 中止時でも「既存データと重複する行」の情報を結果へ詰める。
def _fill_duplicated_info(
    db: Session,
    year_id: str,
    payload: PersonnelImportRequest,
    result: PersonnelImportResult,
) -> None:
    dup_nos: list[str] = []
    for row in payload.rows:
        normalized_no = (row.employeeNo or "").strip()
        if not normalized_no or normalized_no in dup_nos:
            continue
        existing = (
            db.execute(
                text(load_sql("personnel.sql", "personnel_select")),
                {"year_id": year_id, "employee_no": normalized_no},
            )
            .mappings()
            .first()
        )
        if existing is None:
            continue
        dup_nos.append(normalized_no)
        if existing["department_name"]:
            result.duplicatedDepartments[normalized_no] = existing["department_name"]

    result.duplicated = len(dup_nos)
    result.duplicatedEmployeeNos = dup_nos

# "部門名から部門IDを引く。該当なしの場合は None を返す。
def _resolve_department_id(db: Session, year_id: str, department_name: str) -> str | None:
    if not department_name:
        return None
    return db.execute(
        text(load_sql("personnel.sql", "department_by_name")),
        {"year_id": year_id, "department_name": department_name},
    ).scalar()


# 社員情報を一括取り込みする。
def import_personnel(
    db: Session,
    year_id: str,
    payload: PersonnelImportRequest,
    op_user: str = _DEFAULT_OP_USER,
) -> PersonnelImportResult:
    result = PersonnelImportResult()
    op_user = normalize_op_user(op_user)
    now_dt = system_now(db)

    # --- 1) 行単位の検証（所属空欄はここで検出してファイル全体を中止） ---
    valid_rows: list[PersonnelImportRow] = []
    invalid_messages: list[str] = []
    # 所属だけが空欄の行（dryRun では画面で選び直せるため中止しない）
    pending_department_rows: list[PersonnelImportRow] = []
    for raw in payload.rows:
        row = _normalize(raw)
        # 所属が空欄の行は、既存データと重複していれば「上書き（所属は変更しない）」
        # として扱えるため、所属必須チェックを保留して先に登録有無を調べる。
        problems = _validate_all(row, require_department=bool(row.department))
        if problems:
            invalid_messages.extend(problems)
            continue
        if not row.department:
            pending_department_rows.append(row)
            continue
        valid_rows.append(row)

    if invalid_messages:
        result.aborted = True
        result.abortReason = (
            f"入力内容に不備が {len(invalid_messages)} 件あります。ファイル全体の取り込みを中止しました。"
        )
        result.warnings.extend(invalid_messages)
        result.skipped = len(payload.rows)
        # NOTE: 画面は中止でもプレビューを表示し、「上書き（＝所属は変更しない）」
        #       行をグレー表示する。その判定に必要な情報をここでも返しておく。
        #       （ここが空だと上書き行が「追加」扱いになり所属列が壊れる）
        _fill_duplicated_info(db, year_id, payload, result)
        return result

    # --- 2) ファイル内の重複を検出（重複があればファイル全体を中止） ---
    seen: dict[str, PersonnelImportRow] = {}
    duplicates: list[str] = []
    # 社員番号 → その社員番号の行（行番号）。画面で重複行を特定するために返す
    grouped: dict[str, list[int]] = {}
    for row in valid_rows + pending_department_rows:
        if row.line is not None:
            grouped.setdefault(row.employeeNo, []).append(row.line)
        first = seen.get(row.employeeNo)
        if first is not None:
            origin = f"{first.line}行目の" if first.line else "同一ファイル内の"
            duplicates.append(f"{_label(row)}社員番号「{row.employeeNo}」が{origin}社員番号と重複しています")
            continue
        seen[row.employeeNo] = row

    if duplicates:
        # 重複している行番号のまとまり（2 行以上のもの）を返す
        # NOTE: 画面はこの行だけを「ファイル内重複」として表示し、
        #       「取り込む」操作自体を無効化する（项目管理画面と同じ挙動）。
        dup_groups = [sorted(lines) for lines in grouped.values() if len(lines) > 1]
        dup_groups.sort(key=lambda g: g[0])
        result.fileDuplicateGroups = dup_groups
        result.fileDuplicateLines = sorted({n for g in dup_groups for n in g})
        result.aborted = True
        result.abortReason = f"ファイル内に社員番号の重複が {len(duplicates)} 件あります。取り込みを中止しました。"
        result.warnings.extend(duplicates)
        result.skipped = len(payload.rows)
        # 中止でも画面の「新規予定／更新予定」件数を正しく数えられるよう、
        # 既存データと一致する社員番号を返しておく。
        _fill_duplicated_info(db, year_id, payload, result)
        return result

    # --- 2.5) 所属が未確定の行（E列×N列が部門マスタに一致しない）---
    # 既存データと重複する行（＝上書き）は所属を更新しないため、未確定でも取り込める。
    # 新規追加の行だけは所属が必須なので、確定していない場合はファイル全体を中止する。
    pending_existing_rows: list[PersonnelImportRow] = []
    pending_new_rows: list[PersonnelImportRow] = []
    for r in pending_department_rows:
        exists = (
            db.execute(
                text(load_sql("personnel.sql", "personnel_exists")),
                {"year_id": year_id, "employee_no": r.employeeNo},
            ).first()
            is not None
        )
        (pending_existing_rows if exists else pending_new_rows).append(r)

    if pending_new_rows and not payload.dryRun:
        result.aborted = True
        result.abortReason = (
            f"所属を特定できない行が {len(pending_new_rows)} 件あります。プレビュー上で所属を選択してください。"
        )
        result.warnings.extend(f"{_label(r)}社員番号「{r.employeeNo}」の所属が未確定です" for r in pending_new_rows)
        result.skipped = len(payload.rows)
        return result

    if pending_department_rows:
        result.pendingDepartmentNos = [r.employeeNo for r in pending_department_rows]

    # --- 3) 既存データとの重複を検出 ---
    # 所属が部門マスタに存在しない行があれば、誤った部門で登録しないよう全体を中止する
    unknown_departments: list[str] = []
    new_rows: list[tuple[PersonnelImportRow, str]] = []
    dup_rows: list[tuple[PersonnelImportRow, str]] = []
    for row in valid_rows:
        department_id = _resolve_department_id(db, year_id, row.department)
        if department_id is None:
            unknown_departments.append(
                f"{_label(row)}社員番号「{row.employeeNo}」の所属「{row.department}」が部門マスタにありません"
            )
            continue
        exists = (
            db.execute(
                text(load_sql("personnel.sql", "personnel_exists")),
                {"year_id": year_id, "employee_no": row.employeeNo},
            ).first()
            is not None
        )
        if exists:
            dup_rows.append((row, department_id))
        else:
            new_rows.append((row, department_id))

    if unknown_departments:
        result.aborted = True
        result.abortReason = (
            f"部門マスタに存在しない所属が {len(unknown_departments)} 件あります。"
            "ファイル全体の取り込みを中止しました。"
        )
        result.warnings.extend(unknown_departments)
        result.skipped = len(payload.rows)
        # 中止でも画面の「新規予定／更新予定」件数を正しく数えられるよう、
        # 既存データと一致する社員番号を返しておく。
        _fill_duplicated_info(db, year_id, payload, result)
        return result

    # 所属が未確定でも既存データと重複する行は「上書き（所属は変更しない）」対象にする
    for row in pending_existing_rows:
        dup_rows.append((row, ""))

    result.duplicated = len(dup_rows)
    # 画面で「追加／上書き」を行単位で判定できるよう、重複した社員番号を返す
    result.duplicatedEmployeeNos = [row.employeeNo for row, _ in dup_rows]

    # 上書き行の所属は更新しないため、画面には DB 上の既存所属を表示する
    for row, _ in dup_rows:
        existing = (
            db.execute(
                text(load_sql("personnel.sql", "personnel_select")),
                {"year_id": year_id, "employee_no": row.employeeNo},
            )
            .mappings()
            .first()
        )
        if existing and existing["department_name"]:
            result.duplicatedDepartments[row.employeeNo] = existing["department_name"]

    # 重複があり、上書きが許可されていない → ファイル全体を中止する
    # NOTE: dryRun はプレビュー表示が目的のため中止しない（画面で選択させる）
    if dup_rows and not payload.overwrite and not payload.dryRun:
        result.aborted = True
        result.abortReason = (
            f"既存データと重複する社員番号が {len(dup_rows)} 件あります。"
            "「重複を上書きして取り込む」を選択すると更新されます。"
        )
        result.warnings.extend(
            f"{_label(row)}社員番号「{row.employeeNo}」は既に登録されています" for row, _ in dup_rows
        )
        result.skipped = len(payload.rows)
        # 中止時も「上書きした場合の内訳」を返す（プレビューに追加件数を表示するため）
        result.added = len(new_rows)
        result.updated = len(dup_rows)
        return result

    # --- 4) 検証のみ（dryRun）→ ここで終了 ---
    if payload.dryRun:
        # 追加件数 = 所属確定済みの新規行 + 未確定行のうち既存に無い行
        dup_nos = {row.employeeNo for row, _ in dup_rows}
        pending_new = [r for r in pending_department_rows if r.employeeNo not in dup_nos]
        result.added = len(new_rows) + len(pending_new)
        result.updated = len(dup_rows)
        return result

    # --- 5) 新規追加 ---
    # 所属はここまでで必ず解決済み（空欄・部門マスタに無い行は上で全体中止している）
    for row, department_id in new_rows:
        no = row.employeeNo

        db.execute(
            text(load_sql("personnel.sql", "personnel_insert")),
            {
                "year_id": year_id,
                "employee_no": no,
                "department_id": int(department_id),
                "idou_flag": _DEFAULT_IDOU_FLAG,
                "idoubi": None,
                "person_name": row.name,
                "role": row.role or _DEFAULT_ROLE,
                "leave_plan": None,
                "now_dt": now_dt,
                "op_user": op_user,
            },
        )
        result.added += 1

    # --- 6) 既存データの更新（重複分を上書き） ---
    # NOTE: 所属は更新時に変更できない（画面の「所属は変更不可」仕様）。
    #       所属がファイル内容と違っても、DB の既存値を維持する。
    for row, department_id in dup_rows:
        no = row.employeeNo
        current = (
            db.execute(
                text(load_sql("personnel.sql", "personnel_select")),
                {"year_id": year_id, "employee_no": no},
            )
            .mappings()
            .first()
        )
        if current is None:
            continue

        # 役割が空欄の場合は現在の役割を維持する
        role = row.role or current["role"]

        db.execute(
            text(load_sql("personnel.sql", "personnel_update")),
            {
                "year_id": year_id,
                "employee_no": no,
                "person_name": row.name,
                "role": role,
                "now_dt": now_dt,
                "op_user": op_user,
            },
        )
        result.updated += 1

    db.commit()
    return result

# 社員情報を一括取り込みする（業務判断を含む入口）。
def import_personnel_or_raise(
    db: Session,
    year_id: str,
    payload: PersonnelImportRequest,
    x_user_id: str | None = None,
) -> PersonnelImportResult:
    op_user = normalize_op_user(x_user_id)
    result = import_personnel(db, year_id, payload, op_user)

    # ファイル全体を中止した場合は 409 で返す（1件も反映していない）。
    # NOTE: 画面がプレビューを復元できるよう result 全体を detail に含める。
    if result.aborted:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "KADOU_CONFLICT",
                "message": result.abortReason or "取り込みを中止しました。",
                "detail": "business",
                "result": result.model_dump(),
            },
        )
    return result
