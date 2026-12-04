from app.core.audit import system_now
from app.core.errors import BusinessException
from app.db.sql_Init import load_sql
from app.schemas.project import (
    ProjectDeleteResult,
    ProjectImportRequest,
    ProjectImportResult,
    ProjectImportRow,
    ProjectImportWarning,
    ProjectSaveRequest,
)
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

# 操作者が指定されない場合のフォールバック（認証情報が取れないとき用）
_DEFAULT_OP_USER = "ADMIN"

# チーム / Subチーム は任意入力。
# 画面・DB・取込ファイルの値をそのまま保持する（空欄を NULL や "-" へ
# 置き換えることはしない）。
# 一意キー判定も値をそのまま比較する（"-" は空欄と同一視しない）。

# 文字列長の上限（DB 定義に合わせる）
_MAX_PROJECT_ID = 20
_MAX_CUSTOMER = 100
_MAX_CASE_NAME = 100
_MAX_TEAM = 30
_MAX_SUB_TEAM = 30
_MAX_PROJECT_NAME = 100
_MAX_DEPARTMENT_NAME = 20


# プロジェクト一覧を取得する
def fetch_project_list(db: Session, year_id: str) -> list[dict]:
    return list_projects(db, year_id)


# プロジェクト情報を一括取り込みする
def import_project_rows(
    db: Session,
    year_id: str,
    payload: ProjectImportRequest,
    op_user: str | None = None,
) -> ProjectImportResult:
    result = import_projects(db, year_id, payload, op_user or _DEFAULT_OP_USER)
    if result.aborted:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "KADOU_CONFLICT",
                # 業務コード：フロントは messageId として t() で翻訳する
                "message": "E_KADOU_104",
                # 中止理由は {0} で埋め込めるよう位置引数で返す
                "params": [result.abortReason] if result.abortReason else [],
                "detail": "business",
                # 画面がプレビューを復元できるように取り込み結果全体を返す
                "result": result.model_dump(),
            },
        )
    return result


# プロジェクトを新規登録し、登録した内容を返す
def register_project(
    db: Session,
    year_id: str,
    payload: ProjectSaveRequest,
    op_user: str | None = None,
) -> dict:
    data = payload.model_dump()
    _require_text(data.get("customer"), "E_KADOU_096")
    _require_text(data.get("caseName"), "E_KADOU_097")

    # 一意キー (顧客/案件/チーム/Subチーム) が既存データと一致する場合は登録しない
    if project_key_exists(
        db,
        year_id,
        data.get("customer"),
        data.get("caseName"),
        data.get("team"),
        data.get("subTeam"),
    ):
        raise BusinessException(status_code=409, message_id="E_KADOU_101")

    try:
        return create_project(db, year_id, data, op_user or _DEFAULT_OP_USER)
    except ValueError as e:
        # 文字数超過などの入力不備
        raise _length_error(str(e))
    except IntegrityError:
        db.rollback()
        raise BusinessException(status_code=409, message_id="E_KADOU_101")


# プロジェクトを更新し、更新後の内容を返す
def modify_project(
    db: Session,
    year_id: str,
    key: str,
    payload: ProjectSaveRequest,
    op_user: str | None = None,
) -> dict:
    sys_project_id = _require_text(key, "E_KADOU_098")
    data = payload.model_dump()
    _require_text(data.get("customer"), "E_KADOU_096")
    _require_text(data.get("caseName"), "E_KADOU_097")

    # 一意キーが「他の」既存データと一致する場合は更新しない
    if project_key_exists(
        db,
        year_id,
        data.get("customer"),
        data.get("caseName"),
        data.get("team"),
        data.get("subTeam"),
        exclude_sys_id=sys_project_id,
    ):
        raise BusinessException(status_code=409, message_id="E_KADOU_101")

    try:
        updated = update_project(db, year_id, sys_project_id, data, op_user or _DEFAULT_OP_USER)
    except ValueError as e:
        raise _length_error(str(e))
    except IntegrityError:
        db.rollback()
        raise BusinessException(status_code=409, message_id="E_KADOU_103")

    if updated is None:
        raise BusinessException(status_code=404, message_id="E_KADOU_099")
    return updated


# プロジェクトを削除する
def remove_project(db: Session, year_id: str, key: str) -> ProjectDeleteResult:
    sys_project_id = _require_text(key, "E_KADOU_098")
    if not delete_project(db, year_id, sys_project_id):
        raise BusinessException(status_code=404, message_id="E_KADOU_099")
    return ProjectDeleteResult(code=0)


# SQL の1行を画面（フロントエンド）の形式へ変換する。
def _row_to_project(r) -> dict:
    customer = r["customer"] or ""
    case_name = r["case_name"] or ""
    team = r["team"] or ""
    sub_team = r["sub_team"] or ""
    return {
        # sys_project_id は DB 側の INT なので、画面向けに文字列化する
        "projectId": (None if r["sys_project_id"] is None else str(r["sys_project_id"])),
        "projectCode": r["project_id"] or "",
        "customer": customer,
        "caseName": case_name,
        "team": team,
        "subTeam": sub_team,
        # 略称は要員情報と同じ規則で都度組み立てる
        # （顧客の1文字目・案件・チーム・Subチーム／未入力は連結しない）
        "abbr": build_project_abbr(customer, case_name, team, sub_team),
        "departmentId": (None if r["department_id"] is None else str(r["department_id"])),
        "project_name": r["project_name"] or "",
        # DB は varchar(1) のため '1' / '0'（NULL は既定値に倒す）
        "validFlg": _to_flag(r.get("valid_flg"), True),
        "educationFlg": _to_flag(r.get("education_flg"), False),
    }


# DB の有効/教育フラグ（'1'/1/True など）を真偽値へ変換する。
def _to_flag(value, default: bool) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, str):
        return value.strip() not in ("0", "", "false", "False")
    return bool(value)


# 登録・更新用に '1' / '0' へ変換する（列は varchar(1)）。
def _flag_value(value, default: bool) -> str:
    if value is None:
        value = default
    return "1" if bool(value) else "0"


# 入力を前後空白除去 + 全角スペース除去した文字列にする。
def _norm(value) -> str:
    return "" if value is None else str(value).replace("\u3000", " ").strip()


# 重複判定（一意制約）用の正規化。
def _key_norm(value) -> str:
    return _norm(value)


# チーム / Subチーム の登録値（入力された値をそのまま登録する）。
# NOTE: 空欄を NULL や "-" に変換しない。DB にある値＝画面に出る値、
#       取込ファイルにある値＝DB に入る値 とするため。
def _team_value(value) -> str | None:
    return _norm(value)


# DB の文字列長を超えていないか検証する（超えていれば ValueError）。
def _check_length(data: dict) -> None:
    limits = (
        ("customer", _MAX_CUSTOMER, "顧客"),
        ("caseName", _MAX_CASE_NAME, "案件"),
        ("team", _MAX_TEAM, "チーム"),
        ("subTeam", _MAX_SUB_TEAM, "Subチーム"),
        ("projectCode", _MAX_PROJECT_ID, "項目ID"),
        ("project_name", _MAX_PROJECT_NAME, "Project名称"),
    )
    for key, limit, label in limits:
        if len(_norm(data.get(key))) > limit:
            raise ValueError(f"{label}が {limit} 文字を超えています。")


# 略称で「未入力」とみなす値（空欄のみ。DB の "-" はそのまま使う）
_ABBR_EMPTY_VALUES = {""}


# 略称用の1項目を整形する（未入力なら空文字を返す）。
def _abbr_part(value) -> str:
    text_value = _norm(value)
    return "" if text_value in _ABBR_EMPTY_VALUES else text_value


# プロジェクトの「略称」を組み立てる（フロントエンドと同一規則）。
def build_project_abbr(customer: str, case_name: str, team: str, sub_team: str) -> str:
    parts = [
        _abbr_part(customer)[:1],
        _abbr_part(case_name),
        _abbr_part(team),
        _abbr_part(sub_team),
    ]
    return "・".join(p for p in parts if p)


# 指定年度のプロジェクト一覧を返す。
def list_projects(db: Session, year_id: str) -> list[dict]:
    rows = db.execute(text(load_sql("project.sql", "projects_select")), {"year_id": year_id}).mappings().all()
    return [_row_to_project(r) for r in rows]


# 年度 + システム項目IDでプロジェクトを1件取得する。
def get_project(db: Session, year_id: str, sys_project_id: str) -> dict | None:
    row = (
        db.execute(
            text(load_sql("project.sql", "project_select")),
            {"year_id": year_id, "sys_project_id": sys_project_id},
        )
        .mappings()
        .first()
    )
    return None if row is None else _row_to_project(row)


# 既存の sys_project_id の最大値 + 1 でシステム項目IDを採番する。
def _next_project_id(db: Session, year_id: str) -> int:
    rows = db.execute(text(load_sql("project.sql", "project_max_id")), {"year_id": year_id}).scalars().all()
    nums = [int(n) for n in rows if n is not None]
    return (max(nums) if nums else 0) + 1


# システム項目IDが存在するか。
def project_exists(db: Session, year_id: str, sys_project_id: str) -> bool:
    return (
        db.execute(
            text(load_sql("project.sql", "project_exists")),
            {"year_id": year_id, "sys_project_id": sys_project_id},
        ).first()
        is not None
    )


# プロジェクトを新規追加し、追加したプロジェクトを返す。
def create_project(db: Session, year_id: str, data: dict, op_user: str = _DEFAULT_OP_USER) -> dict:
    _check_length(data)
    sys_project_id = _next_project_id(db, year_id)
    db.execute(
        text(load_sql("project.sql", "project_insert")),
        {
            "year_id": year_id,
            "sys_project_id": sys_project_id,
            "customer": _norm(data.get("customer")),
            "case_name": _norm(data.get("caseName")),
            "team": _team_value(data.get("team")),
            "sub_team": _team_value(data.get("subTeam")),
            "department_id": _norm(data.get("departmentId")),
            "project_id": _norm(data.get("projectCode")) or None,
            "project_name": _norm(data.get("project_name")) or None,
            "valid_flg": _flag_value(data.get("validFlg"), True),
            "education_flg": _flag_value(data.get("educationFlg"), False),
            "now_dt": system_now(db),
            "op_user": op_user,
        },
    )
    db.commit()
    saved = get_project(db, year_id, str(sys_project_id))
    return saved or {
        "projectId": str(sys_project_id),
        "projectCode": data.get("projectCode") or "",
        "customer": data["customer"],
        "caseName": data["caseName"],
        "team": _norm(data.get("team")),
        "subTeam": _norm(data.get("subTeam")),
        "abbr": build_project_abbr(
            data["customer"],
            data["caseName"],
            data.get("team") or "",
            data.get("subTeam") or "",
        ),
        "departmentId": data.get("departmentId") or "",
        "project_name": data.get("project_name") or "",
        "validFlg": bool(data.get("validFlg", True)),
        "educationFlg": bool(data.get("educationFlg", False)),
    }


# プロジェクトを更新する。存在しない場合は None を返す。
def update_project(
    db: Session,
    year_id: str,
    sys_project_id: str,
    data: dict,
    op_user: str = _DEFAULT_OP_USER,
) -> dict | None:
    if not project_exists(db, year_id, sys_project_id):
        return None
    _check_length(data)
    db.execute(
        text(load_sql("project.sql", "project_update")),
        {
            "year_id": year_id,
            "sys_project_id": sys_project_id,
            "customer": _norm(data.get("customer")),
            "case_name": _norm(data.get("caseName")),
            "team": _team_value(data.get("team")),
            "sub_team": _team_value(data.get("subTeam")),
            "department_id": _norm(data.get("departmentId")),
            "project_id": _norm(data.get("projectCode")) or None,
            "project_name": _norm(data.get("project_name")) or None,
            "valid_flg": _flag_value(data.get("validFlg"), True),
            "education_flg": _flag_value(data.get("educationFlg"), False),
            "now_dt": system_now(db),
            "op_user": op_user,
        },
    )
    db.commit()
    return get_project(db, year_id, sys_project_id)


# プロジェクトを削除する。削除できた場合は True を返す。
def delete_project(db: Session, year_id: str, sys_project_id: str) -> bool:
    conn = db.connection()
    res = conn.execute(
        text(load_sql("project.sql", "project_delete")),
        {"year_id": year_id, "sys_project_id": sys_project_id},
    )
    db.commit()
    return res.rowcount > 0


# 取り込み行の検証。問題があれば警告（messageId + params + line）を返す。
def _validate(row) -> dict | None:
    line = row.line

    def warn(message_id: str, params: list) -> dict:
        return {"messageId": message_id, "params": params, "line": line}

    # 顧客（必須・桁数）
    if not _norm(row.customer):
        return warn("W_KADOU_037", ["顧客"])
    if len(_norm(row.customer)) > _MAX_CUSTOMER:
        return warn("E_KADOU_102", ["顧客", _MAX_CUSTOMER])

    # 案件（必須・桁数）
    if not _norm(row.caseName):
        return warn("W_KADOU_037", ["案件"])
    if len(_norm(row.caseName)) > _MAX_CASE_NAME:
        return warn("E_KADOU_102", ["案件", _MAX_CASE_NAME])

    # 任意項目（桁数のみ）
    if len(_norm(row.team)) > _MAX_TEAM:
        return warn("E_KADOU_102", ["チーム", _MAX_TEAM])
    if len(_norm(row.subTeam)) > _MAX_SUB_TEAM:
        return warn("E_KADOU_102", ["Subチーム", _MAX_SUB_TEAM])
    if len(_norm(row.department)) > _MAX_DEPARTMENT_NAME:
        return warn("E_KADOU_102", ["所属部門", _MAX_DEPARTMENT_NAME])
    if len(_norm(row.projectCode)) > _MAX_PROJECT_ID:
        return warn("E_KADOU_102", ["項目ID", _MAX_PROJECT_ID])
    if len(_norm(row.project_name)) > _MAX_PROJECT_NAME:
        return warn("E_KADOU_102", ["Project名称", _MAX_PROJECT_NAME])

    return None


# チーム / Subチーム を一意キー用に正規化する。
# NOTE: 値をそのまま使う（"-" を空欄と同一視しない）。
def _team_key(value) -> str:
    return _key_norm(value)


# 一意制約の判定用キー。
def _unique_key(customer, case_name, team, sub_team) -> str:
    return "\x1f".join(
        [
            _key_norm(customer),
            _key_norm(case_name),
            _team_key(team),
            _team_key(sub_team),
        ]
    )


# 取込行の一意キー。
def _row_unique_key(row) -> str:
    return _unique_key(row.customer, row.caseName, row.team, row.subTeam)


# 部門名称の照合キー。
def _dept_match_key(value) -> str:
    if value is None:
        return ""
    return "".join(str(value).split())


# 部門名称 → 部門ID の索引を作る（年度単位）。
# NOTE: 照合は部門名称のみで行う（部門別名は照合に使わない）。
def _department_index(db: Session, year_id: str) -> dict[str, list[str]]:
    rows = (
        db.execute(
            text(load_sql("project.sql", "department_resolve")),
            {"year_id": year_id},
        )
        .mappings()
        .all()
    )
    index: dict[str, list[str]] = {}
    for r in rows:
        dept_id = str(r["department_id"])
        text_key = _dept_match_key(r["department_name"])
        if not text_key:
            continue
        ids = index.setdefault(text_key, [])
        if dept_id not in ids:
            ids.append(dept_id)
    return index


# 所属部門（名称 / ID）から部門IDを解決する。
def _resolve_department_id(index: dict[str, list[str]], department: str, year_id: str = "") -> tuple[str | None, bool]:
    # 既に部門ID（数字）が書かれている場合は、そのまま部門IDとして扱う
    text_value = _norm(department)
    if not text_value:
        return None, False
    if text_value.isdigit():
        return text_value, True

    ids = index.get(_dept_match_key(department))
    if ids and len(ids) == 1:
        return ids[0], True
    return None, False


# 指定年度の既存プロジェクトから「一意キー → システム項目ID」の索引を作る。
# 一括取り込みで、既存データと一致した行を「更新」に振り分けるために使う。
def _existing_project_map(db: Session, year_id: str) -> dict[str, str]:
    rows = (
        db.execute(
            text(load_sql("project.sql", "project_duplicate_select")),
            {"year_id": year_id},
        )
        .mappings()
        .all()
    )
    return {
        _unique_key(r["customer"], r["case_name"], r["team"], r["sub_team"]): str(r["sys_project_id"]) for r in rows
    }


# 一意キー判断
def project_key_exists(
    db: Session,
    year_id: str,
    customer,
    case_name,
    team,
    sub_team,
    exclude_sys_id: str | None = None,
) -> bool:
    target = _unique_key(customer, case_name, team, sub_team)
    for r in (
        db.execute(
            text(load_sql("project.sql", "project_duplicate_select")),
            {"year_id": year_id},
        )
        .mappings()
        .all()
    ):
        if exclude_sys_id is not None and str(r["sys_project_id"]) == str(exclude_sys_id):
            continue
        if _unique_key(r["customer"], r["case_name"], r["team"], r["sub_team"]) == target:
            return True
    return False


# プロジェクト情報を一括取り込みする。
def import_projects(
    db: Session,
    year_id: str,
    payload: ProjectImportRequest,
    op_user: str = _DEFAULT_OP_USER,
) -> ProjectImportResult:
    result = ProjectImportResult()
    if payload.abortOnFileDuplicate:
        grouped: dict[str, list[int]] = {}
        for row in payload.rows:
            if row.line is None:
                continue
            grouped.setdefault(_row_unique_key(row), []).append(row.line)

        dup_groups = [sorted(lines) for lines in grouped.values() if len(lines) > 1]
        if dup_groups:
            dup_groups.sort(key=lambda g: g[0])
            file_dup_lines = sorted({n for g in dup_groups for n in g})
            result.aborted = True
            result.fileDuplicateLines = file_dup_lines
            result.fileDuplicateGroups = dup_groups
            result.abortReason = (
                "取り込みファイル内に、顧客・案件・チーム・Subチームが"
                "同じ行が複数あります"
                f"（{', '.join(str(n) for n in file_dup_lines)} 行目）。"
                "重複行を削除してから、もう一度取り込んでください。"
                "このファイルの内容は 1 件も登録していません。"
            )
            result.skipped = len(payload.rows)
            return result

    # --- 1) 行単位の検証 ---
    valid_rows = []
    for row in payload.rows:
        warning = _validate(row)
        if warning is not None:
            # 構造化データ（messageId + params）を返し、文言はフロントで生成する
            # （バックエンドは日本語の業務文言を持たない）
            result.warningDetails.append(ProjectImportWarning(**warning))
            result.skipped += 1
            continue
        valid_rows.append(row)

    # 所属部門（名称）→ 部門ID の索引（年度単位で 1 回だけ作る）
    dept_index = _department_index(db, year_id)

    # --- 2) 既存データとの照合（一意キー）---
    existing_map = _existing_project_map(db, year_id)
    to_add: list[tuple[ProjectImportRow, str | None]] = []
    to_update: list[tuple[ProjectImportRow, str, str | None]] = []
    for row in valid_rows:
        key = _row_unique_key(row)
        department_id, resolved = _resolve_department_id(dept_index, row.department)

        # 既存データと同じ一意キー → 新規追加ではなく更新する
        # NOTE: ファイル内重複は中止対象だが、中止しない設定でも
        #       2 行目以降が新規追加されないよう空文字を目印に登録する。
        existing_id = existing_map.get(key)
        if existing_id:
            result.updated += 1
            result.duplicated += 1
            if row.line is not None:
                result.updatedLines.append(row.line)
                result.duplicatedLines.append(row.line)
                result.duplicatedReasons[row.line] = ["既存データを更新"]
            # 所属部門が特定できない場合は所属を変更しない（既存値を維持する）
            to_update.append((row, existing_id, department_id if resolved else None))
            continue

        # 同じファイル内で既に追加した行（中止しない設定時）は追加しない
        if key in existing_map:
            result.skipped += 1
            continue

        # 新規追加は所属部門が必須（部門マスタに無い／曖昧な場合は取り込まない）
        if not resolved:
            result.skipped += 1
            continue

        # 以降の行を重複として判定できるよう、キーを集合へ入れる
        existing_map[key] = ""
        if row.line is not None:
            result.addableLines.append(row.line)
        to_add.append((row, department_id))

    result.added = len(to_add)

    # --- 3) 検証のみ（dryRun）→ ここで終了 ---
    if payload.dryRun:
        return result

    # --- 4) 既存データの更新 ---
    for row, sys_project_id, department_id in to_update:
        db.execute(
            text(load_sql("project.sql", "project_import_update")),
            {
                "year_id": year_id,
                "sys_project_id": sys_project_id,
                "department_id": department_id,
                # チーム / Subチーム はファイルの値をそのまま反映する
                # （空欄は空欄のまま。NULL や "-" へは変換しない）。
                # 一意キーは値をそのまま比較する（"-" は空欄と同一視しない）。
                "team": _team_value(row.team),
                "sub_team": _team_value(row.subTeam),
                "project_id": _norm(row.projectCode) or None,
                "project_name": _norm(row.project_name) or None,
                "now_dt": system_now(db),
                "op_user": op_user,
            },
        )
    db.commit()

    # --- 5) 新規追加 ---
    for row, department_id in to_add:
        create_project(
            db,
            year_id,
            {
                "customer": _norm(row.customer),
                "caseName": _norm(row.caseName),
                "team": _team_value(row.team),
                "subTeam": _team_value(row.subTeam),
                # 部門マスタの ID を登録する（名称をそのまま登録しない）
                "departmentId": department_id,
                "projectCode": _norm(row.projectCode),
                "project_name": _norm(row.project_name),
                # 取込ファイルにフラグ列は無いため既定値（有効 / 非教育）
                "validFlg": True,
                "educationFlg": False,
            },
            op_user,
        )

    return result


# 必須文字列を検証して返す（空なら業務エラー）。
def _require_text(value: str | None, message_id: str) -> str:
    """必須文字列を検証して返す（空なら業務エラー）。

    message_id は messages.ts のメッセージコード。
    ログイン画面と同じく「API は業務 code のみを返し、文言はフロントで
    code → 文言に変換する」方針のため、code だけを渡す（文面は埋め込まない）。
    """
    text_value = _norm(value)
    if not text_value:
        raise BusinessException(status_code=400, message_id=message_id)
    return text_value


# 文字数超過などの入力不備を業務エラーにする（詳細文は params で渡す）。
def _length_error(message: str):
    return BusinessException(status_code=400, message_id="E_KADOU_100", params=[message])
