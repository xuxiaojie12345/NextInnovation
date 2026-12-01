from pydantic import BaseModel


# 休日情報レスポンス
class HolidaysResponse(BaseModel):
    id: int
    year: str
    kind: str | None
    data: str
    name: str | None


# 休日追加リクエスト
class HolidayRequest(BaseModel):
    kind: str
    data: str
    name: str | None


class HolidayImportRequest(BaseModel):
    data: list[str]


# 休日一括読み込みの結果
class HolidayImportResponse(BaseModel):
    # 新規追加した件数
    added: int = 0
    # 既に登録済みで更新した件数
    updated: int = 0
    # 取り込み後の休日一覧
    holidays: list[HolidaysResponse] = []
