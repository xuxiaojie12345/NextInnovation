from app.db.session import get_db
from app.schemas.workStatus import (
    WorkStatusLoadResponse,
    WorkStatusSaveRequest,
    WorkStatusSaveResult,
)
from app.services.workStatus import load_work_status, save_work_status
from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/kadou", tags=["workstatus"])


# 要員稼働管理：指定年度の稼働表（要員・部門・プロジェクト・週割当）を返す。
@router.get("/{year}/work-status", response_model=WorkStatusLoadResponse)
def get_work_status(year: str, db: Session = Depends(get_db)):
    return load_work_status(db, int(year))


# 要員稼働管理：稼働表を当年全量置換で保存する。
@router.put("/{year}/work-status", response_model=WorkStatusSaveResult)
def put_work_status(
    year: str,
    payload: WorkStatusSaveRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    op_user = (x_user_id or "").strip() or "ADMIN"
    return save_work_status(db, int(year), payload, op_user)
