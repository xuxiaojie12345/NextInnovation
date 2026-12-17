from pydantic import BaseModel
from typing import Optional


class UserCreate(BaseModel):
    """创建用户 - 接收前端入参（字段与 jn_user_table 业务对齐，驼峰）"""
    userId: str
    name: str
    role: str
    roleLabel: Optional[str] = None
    departmentId: Optional[str] = None
    password: str


class UserOut(BaseModel):
    """返回给前端的数据（v1 路由仍在引用，保留）"""
    id: int
    name: str
    age: int

    class Config:
        orm_mode = True


class User(BaseModel):
    """ユーザー（jn_user_table）。role は役職区分コード（0=部長 / 1=管理者 / 2=事業部長）"""
    userId: str
    name: str
    role: str
    roleLabel: str
    departmentId: Optional[str] = None
    password: str


class UserUpdate(BaseModel):
    name: str | None = None
    role: str | None = None
    roleLabel: str | None = None
    departmentId: str | None = None
    password: str | None = None


class UserDeleteResult(BaseModel):
    code: int
