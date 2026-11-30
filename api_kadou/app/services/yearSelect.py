from datetime import date, timedelta

from app.schemas.yearSelect import YearSummary
from app.sql.sql_Init import load_sql
from sqlalchemy import text
from sqlalchemy.orm import Session


# 指定年度の週数を返す（月曜始まり）。
def compute_week_count(year: int) -> int:
    jan1 = date(year, 1, 1)
    dec31 = date(year, 12, 31)

    def monday(d: date) -> date:
        # Python の weekday(): 月=0 ... 日=6 → 今週の月曜に戻す
        return d - timedelta(days=d.weekday())

    first_monday = monday(jan1)
    last_monday = monday(dec31)
    return ((last_monday - first_monday).days // 7) + 1


# 年度ごとのデータ概要を year_summary.sql の SELECT で取得し、週数を付与する。
def get_year_summaries(db: Session) -> list[YearSummary]:
    rows = db.execute(text(load_sql("year_summary.sql"))).mappings().all()
    items = []
    for r in rows:
        year = int(r["year"])
        items.append(
            {
                "year": year,
                "departmentCount": int(r["departmentCount"] or 0),
                "personnelCount": int(r["personnelCount"] or 0),
                "projectCount": int(r["projectCount"] or 0),
                "holidayCount": int(r["holidayCount"] or 0),
                "weekCount": compute_week_count(year),
            }
        )
    return items
