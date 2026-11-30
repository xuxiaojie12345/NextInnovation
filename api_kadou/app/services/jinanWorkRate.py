from datetime import date, timedelta

from app.core.errors import BusinessException
from app.sql.sql_Init import load_sql
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

# 集計対象拠点（部門マスタの location）
_TARGET_LOCATION = "JN"

# 離職（内・退職）を表すプロジェクトの 顧客 / 案件名
LEAVE_CUSTOMER = "内"
LEAVE_CASE_NAME = "退職"

# 年度の書式（4桁の数字）
_YEAR_LENGTH = 4


# 済南稼働率統計を取得する
def fetch_jinan_work_rate(db: Session, year: str, week_start_date: str = "") -> dict:
    year_id = _validate_year(year)
    # 基準週はフロントから 'YYYY-MM-DD'（月曜）で渡される。検証しつつ 'YYYYMMDD' に正規化する
    base_week = _validate_week(week_start_date) or _current_monday(year_id)
    try:
        rows = (
            db.execute(
                text(load_sql("stats/jinan_stats.sql", "count_sums")),
                {
                    "year_id": year_id,
                    "location": _TARGET_LOCATION,
                    "leave_customer": LEAVE_CUSTOMER,
                    "leave_case_name": LEAVE_CASE_NAME,
                    "week_start_date": base_week,
                },
            )
            .mappings()
            .all()
        )
    except DBAPIError as e:
        raise BusinessException(status_code=500, message_id="E_KADOU_092") from e

    departments = [_row_to_stat(r) for r in rows]
    return {
        "year": year_id,
        "location": _TARGET_LOCATION,
        # 実際に集計した基準週（呼び出し側で確認用）
        "weekStartDate": base_week,
        "departments": departments,
        "total": _total_of(departments),
        "leaveCustomer": LEAVE_CUSTOMER,
        "leaveCaseName": LEAVE_CASE_NAME,
    }


# 統計の集計基準週（当週）に使う。
# 集計基準週の月曜日（DB 格納形式 'YYYYMMDD'）を返す。
def _current_monday(year_id: str) -> str:
    today = date.today()
    this_monday = today - timedelta(days=today.weekday())
    y = int(year_id)

    if y != today.year:
        if y < today.year:
            # 過年度: その年度の 12/31 を含む週の月曜（年度末週）
            anchor = date(y, 12, 31)
        else:
            # 未来年度: その年度の 1/1 を含む週の月曜（第 1 週）
            anchor = date(y, 1, 1)
        this_monday = anchor - timedelta(days=anchor.weekday())

    return this_monday.strftime("%Y%m%d")


# SQL の1行（部門別の件数合計）を画面（フロントエンド）の形式へ変換する。
def _row_to_stat(r) -> dict:
    headcount = _as_int(r["headcount"])
    leavers = _as_int(r["leavers"])
    active_total = _as_int(r["active_total"])
    non_contract = _as_int(r["non_contract"])
    training = _as_int(r["training"])
    contract = max(0, active_total - non_contract)
    return {
        "departmentId": str(int(r["department_id"])),
        "departmentName": r["department_name"] or "",
        "headcount": headcount,
        "leavers": leavers,
        "activeTotal": active_total,
        # 4. 総稼動率
        "activeRate": _rate(active_total, headcount),
        "nonContractActive": non_contract,
        "training": training,
        # 7. 現地稼動人数（日本出張含） = 総稼動人数
        "localActive": active_total,
        # 8. 現地稼動率 = 総稼動率
        "localRate": _rate(active_total, headcount),
        # 9. 契約稼動率 = (総稼動人数 - 非契約稼動人数) ÷ 総人数
        "contractRate": _rate(contract, headcount),
    }


# 済南拠点全体（対象部門の合計）の統計値を算出する。
# 率は部門ごとの率を平均せず、合計値から再計算する。
def _total_of(rows: list[dict]) -> dict:
    headcount = sum(r["headcount"] for r in rows)
    leavers = sum(r["leavers"] for r in rows)
    active_total = sum(r["activeTotal"] for r in rows)
    non_contract = sum(r["nonContractActive"] for r in rows)
    training = sum(r["training"] for r in rows)
    contract = max(0, active_total - non_contract)
    return {
        "headcount": headcount,
        "leavers": leavers,
        "activeTotal": active_total,
        "activeRate": _rate(active_total, headcount),
        "nonContractActive": non_contract,
        "training": training,
        "localActive": active_total,
        "localRate": _rate(active_total, headcount),
        "contractRate": _rate(contract, headcount),
    }


# 年度を検証して返す
def _validate_year(year: str) -> str:
    value = (year or "").strip()
    if len(value) != _YEAR_LENGTH or not value.isdigit():
        raise BusinessException(status_code=400, message_id="E_KADOU_026")
    return value


# "基準週を検証し、DB 格納形式 'YYYYMMDD' に正規化して返す（未指定は空文字）
def _validate_week(value: str) -> str:
    week = (value or "").strip()
    if not week:
        return ""
    compact = week.replace("-", "")
    if len(compact) != 8 or not compact.isdigit():
        raise BusinessException(status_code=400, message_id="E_KADOU_026")
    try:
        d = date(int(compact[0:4]), int(compact[4:6]), int(compact[6:8]))
    except ValueError:
        # '20261399' のような実在しない日付
        raise BusinessException(status_code=400, message_id="E_KADOU_026") from None
    # 集計基準は週の月曜（week_start_date の意味と一致させる）
    if d.weekday() != 0:
        raise BusinessException(status_code=400, message_id="E_KADOU_026")
    return d.strftime("%Y%m%d")


# DB の COUNT 結果などを安全に int にする（NULL は 0）。
def _as_int(v) -> int:
    return 0 if v is None else int(v)


# 率（%）= 分子 ÷ 分母 × 100。分母が 0 以下なら 0.0。小数第 1 位で丸める。
def _rate(num: int, den: int) -> float:
    """"""
    if den <= 0:
        return 0.0
    return round(num / den * 100, 1)
