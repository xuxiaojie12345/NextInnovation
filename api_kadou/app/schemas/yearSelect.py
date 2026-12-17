from pydantic import BaseModel, Field

class YearSummaryResponse(BaseModel):
    year: int
    hasData: bool
    departmentCount: int
    personnelCount: int
    projectCount: int
    holidayCount: int
    weekCount: int

class YearSummaryRequest(BaseModel):
    years: list[int] = Field(..., min_length=1)