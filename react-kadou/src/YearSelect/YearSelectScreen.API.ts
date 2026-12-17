import { YearSummary } from "../data/yearStore";
import { httpRequest } from "../utils/http";

export interface YearSummaryDto {
  year: number;
  hasData: boolean;
  departmentCount: number;
  personnelCount: number;
  projectCount: number;
  holidayCount: number;
  weekCount: number;
}

function toYearSummary(dto: YearSummaryDto): YearSummary {
  return {
    year: dto.year,
    hasData: dto.hasData,
    departmentCount: dto.departmentCount,
    personnelCount: dto.personnelCount,
    projectCount: dto.projectCount,
    holidayCount: dto.holidayCount,
    weekCount: dto.weekCount,
  };
}

export async function getYearSummary(years: number[]): Promise<YearSummary[]> {
  const data = await httpRequest<YearSummaryDto[]>(`/api/kadou/years`, {
    method: "POST",
    body: { years },
  });
  return data.map(toYearSummary);
}

