from app.db.session import get_db
from app.schemas.jinanWorkRate import JinanWorkRateResponse
from app.services.jinanWorkRate import fetch_jinan_work_rate
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/kadou", tags=["stats"])


# 済南稼働率統計：指定年度の拠点 JN の稼働率統計を返す。
@router.get("/{year}/stats/jinan", response_model=JinanWorkRateResponse)
def get_jinan_work_rate(
    year: str,
    weekStartDate: str | None = Query(),
    db: Session = Depends(get_db),
):
    return JinanWorkRateResponse(**fetch_jinan_work_rate(db, year, weekStartDate or ""))
