from typing import Optional
from pydantic import BaseModel

# 要員情報（GET /api/kadou/personnel/{employeeNo}/{year} のレスポンス）
class PersonnelInfo(BaseModel):
    id: Optional[str] = None
    employeeNo: str
    name: str
    department: Optional[str] = None
    role: Optional[str] = None
    leavePlan: Optional[str] = None

# 要員の保存リクエスト
class PersonnelSaveRequest(BaseModel):
    name: str
    # 所属は部門ID（部門マスタの departmentId）で受け取る
    departmentId: Optional[str] = None
    role: str = ""
    leavePlan: Optional[str] = None

# 部門（jn_department_master）
class Department(BaseModel):
    departmentId: str
    name: str
    # 部門別名（一括取入の E 列【所属部門】との照合に使う）
    alisa: Optional[str] = ""
    location: str
    kind: Optional[str] = "dept"

# 登録要員数（GET /api/kadou/personnel/count/{year} のレスポンス）
class PersonnelCount(BaseModel):
    year: str
    count: int

# 要員削除レスポンス（DELETE）
class PersonnelDeleteResult(BaseModel):
    code: int = 0
    # 実際に削除した週割当件数（要員マスタ削除時のカスケード削除）
    deletedWeeklyCount: int = 0

# 一括取り込みリクエスト
class PersonnelImportRequest(BaseModel):
    rows: list[PersonnelImportRow]
    # true = 検証のみ（DB へは書き込まない）
    dryRun: bool = False
    # true = 既存データの重複を上書きする（false なら重複があれば全体中止）
    overwrite: bool = False


# 一括取り込みの結果
class PersonnelImportResult(BaseModel):
    added: int = 0
    updated: int = 0
    skipped: int = 0
    # 既存データと重複した件数（新規追加・更新の対象外）
    duplicated: int = 0
    # 既存データと重複した社員番号の一覧（画面で「追加／上書き」を判定する用）
    duplicatedEmployeeNos: list[str] = []
    # 既存データと重複した行の「DB 上の所属部門名」（所属は更新しないため表示用）
    duplicatedDepartments: dict[str, str] = {}
    # 所属が未確定の社員番号（dryRun 時のみ。画面で所属を選択させる）
    pendingDepartmentNos: list[str] = []
    # ファイル内で重複した行番号（同じ社員番号が 2 行以上ある行。1 行目も含む）
    fileDuplicateLines: list[int] = []
    # ファイル内重複のグループ（行番号のまとまり。例: [[3, 7], [12, 15]]）
    fileDuplicateGroups: list[list[int]] = []
    # ファイル全体を中止したか（重複エラーなどの致命的な問題）
    aborted: bool = False
    # ファイル全体を中止した理由（aborted=true のときのみ）
    abortReason: Optional[str] = None
    warnings: list[str] = []

# 一括取り込みの1件分（社員番号 / 名前 / 役割 / 所属）
class PersonnelImportRow(BaseModel):
    employeeNo: str
    name: str
    role: str = ""
    department: str = ""
    # ファイル上の行番号（警告メッセージに含めるため。未指定可）
    line: Optional[int] = None

