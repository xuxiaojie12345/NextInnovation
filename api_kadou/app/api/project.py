from app.db.session import get_db
from app.schemas.project import (
    ProjectDeleteResult,
    ProjectImportRequest,
    ProjectImportResult,
    ProjectInfo,
    ProjectSaveRequest,
)
from app.services.project import (
    fetch_project_list,
    import_project_rows,
    modify_project,
    register_project,
    remove_project,
)
from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/kadou/projects", tags=["projects"])


# プロジェクト管理画面：指定年度のプロジェクト一覧を返す。
@router.get("/{year}", response_model=list[ProjectInfo])
def get_projects(year: str, db: Session = Depends(get_db)):
    return fetch_project_list(db, year)


# プロジェクト情報の一括取り込み。
@router.post("/import/{year}", response_model=ProjectImportResult)
def post_project_import(
    year: str,
    payload: ProjectImportRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return import_project_rows(db, year, payload, x_user_id)


# プロジェクト管理画面：プロジェクトを追加して追加後のオブジェクトを返す。
@router.post("/{year}", response_model=ProjectInfo, status_code=201)
def add_project(
    year: str,
    payload: ProjectSaveRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return ProjectInfo(**register_project(db, year, payload, x_user_id))


# プロジェクト管理画面：プロジェクトを更新して更新後のオブジェクトを返す。
@router.put("/{year}/{key}", response_model=ProjectInfo)
def edit_project(
    year: str,
    key: str,
    payload: ProjectSaveRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return ProjectInfo(**modify_project(db, year, key, payload, x_user_id))


# プロジェクト管理画面：プロジェクトを削除する。
@router.delete("/{year}/{key}", response_model=ProjectDeleteResult)
def remove_project_endpoint(year: str, key: str, db: Session = Depends(get_db)):
    return remove_project(db, year, key)
