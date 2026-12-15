import type dayjs from "dayjs";
import type { Department, Project } from "../WorkStatus/WorkStatusMode";
import type { WorkStatusData } from "../WorkStatus/WorkStatusStore";

/** 稼働率の目標値（%） */
export const JINAN_TARGET_RATE = 50;

/** 済南全社（全部門の合計）を表すラベル */
export const JINAN_ALL_LABEL = "済南全社" as const;

export type JinanDept = string;

/** 済南拠点の週次稼動統計（1 週 = 月曜〜日曜 / 部門別） */
export interface JinanWeeklyStat {
  weekKey: string;
  start: string;
  end: string;
  departmentId: string;
  headcount: number;
  leavers: number;
  activeTotal: number;
  nonContractActive: number;
  training: number;
  localActive: number;
}

export interface MetricDef {
  key: string;
  label: string;
  unit: "名" | "%";
  isRate?: boolean;
  note?: string;
  value: (s: JinanWeeklyStat) => number;
  hidden?: boolean;
}

export interface WeekCol {
  key: string;
  monday: dayjs.Dayjs;
  sunday: dayjs.Dayjs;
}

export interface MonthGroup {
  key: string;
  label: string;
  weeks: WeekCol[];
}

export interface MetricRow {
  key: string;
  metric: string;
  department: string;
  departmentId: string;
  isTotal: boolean;
  isFirstOfMetric: boolean;
  unit: "名" | "%";
  values: Record<string, number>;
  isRate?: boolean;
}

export interface JinanWorkRateScreenProps {
  year: number;
  departments: Department[];
  workStatus: WorkStatusData;
  projects: Project[];
  active?: boolean;
}
