from typing import Optional

from pydantic import BaseModel


# 部門（jn_department_master）
class Department(BaseModel):
    departmentId: str
    name: str
    # 部門別名（一括取入の E 列【所属部門】との照合に使う）
    alisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門追加リクエスト
class DepartmentCreate(BaseModel):
    """部門追加リクエスト（POST /api/kadou/departments/{year}）"""

    name: str
    # 部門別名（任意入力。一括取入の「所属部門」列との照合に使う）
    alisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門更新リクエスト
class DepartmentUpdate(BaseModel):
    name: str
    # 部門別名（任意入力。一括取入の「所属部門」列との照合に使う）
    alisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"


# 部門削除レスポンス（DELETE）
class DepartmentDeleteResult(BaseModel):
    code: int = 0
