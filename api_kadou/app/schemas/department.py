from typing import Optional

from pydantic import BaseModel


# 部門（jn_department_master）
class DepartmentGet(BaseModel):
    departmentId: str
    name: str
    departmentAlisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門追加リクエスト
class DepartmentCreate(BaseModel):
    name: str
    departmentAlisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門更新リクエスト
class DepartmentUpdate(BaseModel):
    name: str
    departmentAlisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門削除レスポンス（DELETE）
class DepartmentDeleteResult(BaseModel):
    code: int = 0

