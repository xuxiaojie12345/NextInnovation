from app.db.session import get_db
from app.schemas.personnel import (
    PersonnelCount,
    PersonnelDeleteResult,
    PersonnelImportRequest,
    PersonnelImportResult,
    PersonnelInfo,
    PersonnelSaveRequest,
    PersonnelWeeklyCount,
)
from app.schemas.workStatus import PersonnelDto
from app.services.personnel import (
    fetch_personnel_info,
    fetch_weekly_count,
    import_personnel_or_raise,
    list_personnel,
    register_personnel,
    remove_personnel,
)
from app.services.workStatus import count_personnel
from fastapi import APIRouter, Depends, Header
from sqlalchemy.orm import Session

router = APIRouter(prefix="/api/kadou/personnel", tags=["personnel"])


# 指定年度の要員一覧
@router.get("/{year}", response_model=list[PersonnelDto])
def get_personnel_list(year: str, db: Session = Depends(get_db)):
    return list_personnel(db, int(year))


# 現在の登録要員数（jn_personnel_master の件数）を返す。
@router.get("/count/{year}", response_model=PersonnelCount)
def get_personnel_count(year: str, db: Session = Depends(get_db)):
    return PersonnelCount(year=year, count=count_personnel(db, year))


# 社員情報の一括取り込み。
@router.post("/import/{year}", response_model=PersonnelImportResult)
def post_personnel_import(
    year: str,
    payload: PersonnelImportRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    return import_personnel_or_raise(db, year, payload, x_user_id)


# 要員情報画面：社員番号で要員情報を1件取得する。
@router.get("/{employeeNo}/{year}", response_model=PersonnelInfo)
def get_personnel_info(employeeNo: str, year: str, db: Session = Depends(get_db)):
    return PersonnelInfo(**fetch_personnel_info(db, year, employeeNo))


# 要員情報画面：要員を保存する（存在すれば更新・なければ追加）。
@router.put("/{employeeNo}/{year}", response_model=PersonnelInfo)
def put_personnel(
    employeeNo: str,
    year: str,
    payload: PersonnelSaveRequest,
    db: Session = Depends(get_db),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
):
    saved = register_personnel(db, year, employeeNo, payload, x_user_id)
    return PersonnelInfo(**saved)


# 要員情報画面：指定年度 + 社員番号の週割当件数を返す（削除確認用）。
@router.get("/{employeeNo}/{year}/weekly-count", response_model=PersonnelWeeklyCount)
def get_weekly_count(employeeNo: str, year: str, db: Session = Depends(get_db)):
    return PersonnelWeeklyCount(
        year=year,
        employeeNo=employeeNo.strip(),
        count=fetch_weekly_count(db, year, employeeNo),
    )


# 要員情報画面：要員を削除する。
@router.delete("/{employeeNo}/{year}", response_model=PersonnelDeleteResult)
def remove_personnel_endpoint(
    employeeNo: str,
    year: str,
    db: Session = Depends(get_db),
):
    _, deleted_weekly_count = remove_personnel(db, year, employeeNo)
    return PersonnelDeleteResult(
        code=0,
        deletedWeeklyCount=deleted_weekly_count,
    )
