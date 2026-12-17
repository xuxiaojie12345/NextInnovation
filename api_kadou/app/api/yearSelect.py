from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from app.services.yearSelect import get_year_summary_list
from app.schemas.yearSelect import YearSummaryRequest, YearSummaryResponse
from app.db.session import get_db

router = APIRouter(prefix="/api/kadou/years",tags=["year"])

@router.post("", response_model=list[YearSummaryResponse])
def get_year_summary(request: YearSummaryRequest, db: Session = Depends(get_db)):
    return get_year_summary_list(db, request.years)
