/**
 * 部門の参照チェック・採番・所属の正規化に関する純関数。
 *
 * 画面や保存処理から独立させ、単体テストできるようにする。
 */
import type { Department } from "../WorkStatus/WorkStatusMode";

/** 部門IDの採番結果 */
export interface DepartmentIdAllocation {
  departmentId: string;
  seq: number;
}

/** 部門を参照している件数 */
export interface DepartmentReferences {
  personnel: number;
  projects: number;
  workStatusRows: number;
}

/** 済南稼働統計の対象部門ID（拠点＝済南 かつ 協力会社以外） */
export const getJinanTargetDepartmentIds = (
  departments: Department[],
): string[] =>
  departments
    .filter((d) => d.location === "JN" && d.kind !== "partner")
    .map((d) => d.departmentId);
