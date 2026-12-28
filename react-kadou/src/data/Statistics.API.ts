import { httpRequest, SAVE_TIMEOUT_MS } from "../utils/http";
import type { Personnel } from "../WorkStatus/WorkStatusMode";

/** 済南稼働率：部门明细 */
export interface JinanWorkRateDepartmentStat {
  departmentId: string;
  departmentName: string;
  headcount: number;
  leavers: number;
  activeTotal: number;
  activeRate: number;
  nonContractActive: number;
  training: number;
  localActive: number;
  localRate: number;
  contractRate: number;
}

/** 済南稼働率：全社合计 */
export interface JinanWorkRateTotal {
  headcount: number;
  leavers: number;
  activeTotal: number;
  activeRate: number;
  nonContractActive: number;
  training: number;
  localActive: number;
  localRate: number;
  contractRate: number;
}

/** 済南稼働率：接口返回结构 */
export interface JinanWorkRateApiResult {
  year: string;
  location: string;
  weekStartDate?: string;
  departments: JinanWorkRateDepartmentStat[];
  total: JinanWorkRateTotal;
  leaveCustomer?: string;
  leaveCaseName?: string;
}

/**
 * 済南稼働率统计
 *
 * GET /api/kadou/{year}/stats/jinan
 *
 * @param year 年度，例如 2026
 * @param weekStartDate 周开始日期，格式 YYYY-MM-DD；不传则由后端取默认周
 */
export async function fetchJinanWorkRate(
  year: number,
  weekStartDate?: string,
): Promise<JinanWorkRateApiResult> {
  const query = weekStartDate
    ? `?weekStartDate=${encodeURIComponent(weekStartDate)}`
    : "";

  return httpRequest<JinanWorkRateApiResult>(
    `/api/kadou/${year}/stats/jinan${query}`,
    {
      method: "GET",
      timeoutMs: SAVE_TIMEOUT_MS,
      retry: true,
    },
  );
}

/**
 * 人员列表（旧接口，当前済南统计画面不使用）
 *
 * GET /api/kadou/personnel/{year}
 */
export async function fetchLatestPersonnel(year: number): Promise<Personnel[]> {
  const data = await httpRequest<
    Array<{
      employeeNo?: string;
      name?: string;
      departmentId?: string | null;
      role?: string;
      leavePlan?: string | null;
    }>
  >(`/api/kadou/personnel/${year}`, {
    method: "GET",
    retry: true,
  });

  return data.map((item) => ({
    employeeNo: item.employeeNo ?? "",
    name: item.name ?? "",
    departmentId: item.departmentId ?? "",
    role: item.role ?? "",
    leavePlan: item.leavePlan ?? undefined,
  })) as Personnel[];
}
