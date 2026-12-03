from datetime import datetime

from app.core.errors import BusinessException
from app.db.sql_Init import load_sql
from app.schemas.login import LoginResponse
from sqlalchemy import text
from sqlalchemy.orm import Session


# "ログイン認証業務
def login(db: Session, user_id: str, password: str) -> LoginResponse:
    user = authenticate(db, user_id, password)
    if user is None:
        raise BusinessException(status_code=401, message_id="E_KADOU_064")
    return user


def authenticate(db: Session, user_id: str, password: str) -> LoginResponse | None:
    year_id = str(datetime.now().year)
    row = (
        db.execute(
            text(load_sql("login.sql", "user_login")),
            {
                "year_id": year_id,
                "user_id": user_id,
                "password": password,
            },
        )
        .mappings()
        .first()
    )
    if row is None:
        return None
    return LoginResponse(
        userId=row["user_id"],
        name=row["shimei"],
        yakushokukubun=row["yakushoku_kubun"],
        departmentId=(None if row["department_id"] is None else str(row["department_id"])),
        department=row["department_name"],
    )
