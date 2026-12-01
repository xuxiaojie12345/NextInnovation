from app.core.errors import BusinessException
from app.schemas.holiday import (
    HolidayImportRequest,
    HolidayImportResponse,
    HolidayRequest,
    HolidaysResponse,
)
from app.sql.sql_Init import load_sql
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session


# 休日情報取得
def findby_holidays(db: Session, year_id: str) -> list[HolidaysResponse]:
    sql = load_sql("holidays.sql", "findby_holidays")
    result = db.execute(text(sql), {"year_id": year_id}).fetchall()
    return [
        HolidaysResponse(
            id=row.holiday_id,
            year=row.year_id,
            data=row.holiday_date,
            name=row.holiday_name,
            kind=row.holiday_kind,
        )
        for row in result
    ]


# 休日情報追加
def add_holiday(
    db: Session, addHolidayRequest: HolidayRequest, x_user_id: str | None, year: str
) -> list[HolidaysResponse]:
    findby_sql = load_sql("holidays.sql", "findby_holiday_date_all")
    conn = db.connection()
    findby_result = conn.execute(text(findby_sql)).fetchall()
    holidayDate: set[str] = {row.holiday_date for row in findby_result}
    if addHolidayRequest.data not in holidayDate:
        sql = load_sql("holidays.sql", "add_holiday")
        result = conn.execute(
            text(sql),
            {
                "year_id": addHolidayRequest.data[:4],
                "holiday_date": addHolidayRequest.data,
                "holiday_name": addHolidayRequest.name,
                "holiday_kind": addHolidayRequest.kind,
                "user_id": x_user_id,
            },
        )
        if result.rowcount <= 0:
            raise BusinessException(status_code=401, message_id="E_KADOU_015")
        db.commit()
    else:
        raise BusinessException(
            status_code=401,
            message_id="E_KADOU_053",
            params=[f"{addHolidayRequest.data[0:4]}-{addHolidayRequest.data[4:6]}-{addHolidayRequest.data[6:8]}"],
        )
    return findby_holidays(db, year)


# 休日情報更新
def update_holiday(
    db: Session,
    updateHolidayRequest: HolidayRequest,
    x_user_id: str | None,
    year: str,
    id: int,
) -> list[HolidaysResponse]:
    sql = load_sql("holidays.sql", "update_holiday")
    conn = db.connection()
    result = conn.execute(
        text(sql),
        {
            "year_id": year,
            "holiday_id": id,
            "holiday_date": updateHolidayRequest.data,
            "holiday_name": updateHolidayRequest.name,
            "holiday_kind": updateHolidayRequest.kind,
            "user_id": x_user_id,
        },
    )
    if result.rowcount <= 0:
        raise BusinessException(status_code=401, message_id="E_KADOU_016")
    db.commit()
    return findby_holidays(db, year)


# 休日情報削除
def delete_holiday(db: Session, id: int, year: str) -> list[HolidaysResponse]:
    sql = load_sql("holidays.sql", "delete_holiday")
    conn = db.connection()
    result = conn.execute(text(sql), {"holiday_id": id, "year_id": year})
    if result.rowcount <= 0:
        raise BusinessException(status_code=401, message_id="E_KADOU_025")
    db.commit()
    return findby_holidays(db, year)


# 休日情報一括追加
def import_holiday(
    db: Session,
    holidayImportRequest: HolidayImportRequest,
    x_user_id: str | None,
    year: str,
) -> HolidayImportResponse:
    conn = db.connection()
    findby_sql = load_sql("holidays.sql", "findby_holiday_date_all")
    findby_result = conn.execute(text(findby_sql)).fetchall()
    holidayDate: set[str] = {row.holiday_date for row in findby_result}

    # 既に登録済みの日付は「更新」、未登録の日付は「新規追加」に振り分ける
    # （同じ日付がファイル内に複数ある場合は後続を無視して 1 件だけ扱う）
    add_dates: list[str] = []
    update_dates: list[str] = []
    seen: set[str] = set()
    for raw in holidayImportRequest.data:
        addData = raw.strip()
        if not addData or addData in seen:
            continue
        seen.add(addData)
        if addData in holidayDate:
            update_dates.append(addData)
        else:
            add_dates.append(addData)

    import_sql = load_sql("holidays.sql", "import_holiday")
    for addData in add_dates:
        import_result = conn.execute(
            text(import_sql),
            {"year_id": addData[:4], "holiday_date": addData, "user_id": x_user_id},
        )
        if import_result.rowcount <= 0:
            raise BusinessException(status_code=401, message_id="E_KADOU_026")

    # NOTE: 既に登録済みの日付は、一括読み込みのファイルに日付しか無いため
    #       名称・区分を変更しない（手動登録した内容を壊さない）。
    #       件数だけを「更新」として返し、画面で件数を通知する。

    db.commit()
    return HolidayImportResponse(
        added=len(add_dates),
        updated=len(update_dates),
        holidays=findby_holidays(db, year),
    )
