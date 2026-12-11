from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.services.department import get_departments_list, create_department, delete_department, update_department
from app.schemas.department import DepartmentCreate, DepartmentDeleteResult, DepartmentGet, DepartmentUpdate

router = APIRouter(prefix="/api/kadou")

# 指定年度の部門一覧を返す
@router.get("/departments/{year}", response_model=list[DepartmentGet])
def get_departments(year: str, db: Session = Depends(get_db)):
    return get_departments_list(db, year)


# 部門管理画面：部門を追加して作成した部門を返す。
@router.post("/departments/{year}", response_model=DepartmentGet, status_code=201)
def add_department(
    year: str,
    payload: DepartmentCreate,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return DepartmentGet(
        **create_department(
            db,
            year,
            payload.model_dump(),
            (x_user_id or "").strip() or None,
        )
    )


# 部門管理画面：部門を更新して更新後の部門を返す。
@router.put("/departments/{year}/{id}", response_model=DepartmentGet)
def edit_department(
    year: str,
    id: str,
    payload: DepartmentUpdate,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return DepartmentGet(
        **update_department(
            db,
            year,
            id,
            payload.model_dump(),
            (x_user_id or "").strip() or None,
        )
    )


# 部門管理画面：部門を削除する。
@router.delete("/departments/{year}/{id}", response_model=DepartmentDeleteResult)
def remove_department(year: str, id: str, db: Session = Depends(get_db)):
    delete_department(db, year, id)
    return DepartmentDeleteResult(code=0)
