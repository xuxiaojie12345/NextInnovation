from typing import Optional

from pydantic import BaseModel


# 要員マスタ（employeeNo で 氏名・役割・退場予定 を解決する用）
class PersonnelDto(BaseModel):
    employeeNo: str
    name: str = ""
    departmentId: Optional[str] = None
    role: str = ""
    leavePlan: Optional[str] = None
