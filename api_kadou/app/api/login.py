from app.db.session import get_db
from app.schemas.login import LoginRequest, LoginResponse
from app.services.login import login as login_Service
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/auth")


# ログイン認証
@router.post("/loginAPI", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    return login_Service(db, payload.userId.strip(), payload.password)
