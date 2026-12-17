import logging
from datetime import date

from sqlalchemy import text
from sqlalchemy.orm import Session
from app.schemas.yearSelect import YearSummaryResponse
from app.db.sql_Init import load_sql

logger = logging.getLogger(__name__)

def get_year_summary_list(db: Session, years: list[int]) -> list[YearSummaryResponse]:

    result: list[YearSummaryResponse] = []

    for y in years:
        try:
            department_cnt = db.execute(text(load_sql("yearSelect.sql", "count_department")), {"year_id": y}).scalar() or 0
            personnel_cnt = db.execute(text(load_sql("yearSelect.sql", "count_personnel")), {"year_id": y}).scalar() or 0
            project_cnt = db.execute(text(load_sql("yearSelect.sql", "count_project")), {"year_id": y}).scalar() or 0
            holiday_cnt = db.execute(text(load_sql("yearSelect.sql", "count_holiday")), {"year_id": y}).scalar() or 0
            
            week_cnt = week_count(y)
            
            has_data = (department_cnt + personnel_cnt + project_cnt + holiday_cnt) > 0

            result.append(YearSummaryResponse(
                year=y,
                hasData=has_data,
                departmentCount=department_cnt,
                personnelCount=personnel_cnt,
                projectCount=project_cnt,
                holidayCount=holiday_cnt,
                weekCount=week_cnt
            ))

        except Exception as e:
            logger.error(f"年度サマリ取得失敗 {y}: {e}")
            result.append(YearSummaryResponse(
                year=y,
                hasData=False,
                departmentCount=0,
                personnelCount=0,
                projectCount=0,
                holidayCount=0,
                weekCount=week_count(y)
            ))
    return result


def week_count(year: int) -> int:
    last_day = date(year, 12, 28)
    return last_day.isocalendar()[1]
