import type React from 'react';
import type { Holiday } from '../Holiday/HolidaySettingMode';
import type { WeekCol } from '../utils/yearWeeks';
import { JinanWeeklyStat } from '../Statistics/StatisticsMode';

/**
 * 要員の稼働（週別 プロジェクト割当）管理 で利用する型定義
 */

/** 要員（要員マスタ）。同一性・主キーは employeeNo */
export interface Personnel {
  /** 社員番号（業務上の同一性キー） */
  employeeNo: string;
  /** 氏名 */
  name: string;
  /** 所属部門ID（部門マスタの departmentId） */
  departmentId: string;
  /** 役割コード（例: T11E03 / T09E01 / T08E02） */
  role: string;
  /**
   * 退場予定（自由入力）
   * ※社員所属≠案件所属の場合に入力が必要
   */
  leavePlan?: string;
}

/**
 * 稼働表の1行。
 * 年途中で部門異動した場合は、旧所属の行と新所属の行の2行になる
 * （有効期間は重ならない）。
 */
export interface WorkStatusRow {
  /** 行キー（画面・保存で使用する識別子） */
  key: string;
  /** 社員番号（業務上の同一性キー） */
  employeeNo: string;
  /** この行の所属部門ID（要員マスタの現在所属とは独立） */
  departmentId: string;
  /** 有効開始週（月曜 'YYYY-MM-DD'）。未指定 = 年度初め */
  activeFrom?: string;
  /** 有効終了週（月曜 'YYYY-MM-DD'）。未指定 = 年度末 */
  activeTo?: string;
  /** 異動で分割された行のマーカー（社員番号は 2 行まとめて変更する） */
  employeeNoLocked?: boolean;
  /** この行を分割して作られた元の行キー（異動取消時の復元用） */
  splitFromKey?: string;
  /**
   * 異動フラグ（'0' = 異動前 / '1' = 異動後の行）。
   * 明細部の並び順（社員番号 → 異動フラグ）に使う。
   */
  transferFlag?: string;
  /**
   * この行（要員マスタの 1 行）の備考（退場予定）。
   * 異動がある場合は 異動前・異動後 で別々の値になる。
   */
  leavePlan?: string;
}

/** 稼働表に表示する行（＝要員マスタの employeeNo の並び） */
export type WorkStatusRows = WorkStatusRow[];

/** 部門の種別（部門 / 協力会社） */
export type DepartmentKind = 'dept' | 'partner';

/** 拠点（部門の所在地。固定 2 択：JN=済南 / TJ=天津） */
export type DepartmentLocation = 'JN' | 'TJ';

/** 部門（部門マスタ）。協力会社も同じマスタで部門と平級に管理する */
export interface Department {
  /** 部門ID（主キー。画面には表示しない） */
  departmentId: string;
  /** 部門名（協力会社は会社名） */
  name: string;
  /** 部門別名（一括取入の「所属部門」列との照合に使う） */
  alisa?: string;
  /** 拠点（必須。天津 / 済南） */
  location: DepartmentLocation;
  /**
   * 種別（未設定 = 部門）
   * 'partner' = 協力会社。要員の所属・プロジェクトの所属部門としては選択できるが、
   * 済南稼働率統計（稼働率）の集計対象には含めない。
   */
  kind?: DepartmentKind;
}

/** プロジェクト（固定リスト / マスタ） */
export interface Project {
  /**
   * システム項目ID（主キー。画面には一覧の最右に表示する）
   * システムが自動採番するため編集不可。セルの割当値としても利用する。
   */
  projectId: string;
  /** 項目ID（任意入力・空欄可。主キーではないので重複も許容する） */
  projectCode: string;
  /** 顧客（必須） */
  customer: string;
  /** 案件（必須） */
  caseName: string;
  /** チーム（任意） */
  team: string;
  /** Subチーム（任意） */
  subTeam: string;
  /**
   * 略称（自動生成・編集不可）
   * 「顧客の1番目の文字」＋「・」＋「案件」＋「・」＋「チーム」＋「・」＋「Subチーム」
   * ※未入力の項目は連結しない
   */
  abbr: string;
  /** 所属部門ID（部門マスタの departmentId） */
  departmentId: string;
  /** Project名称（任意） */
  name: string;
  /**
   * 有効稼働（true = 有効）
   * DB: jn_project_master.valid_flg（'1' = 有効 / '0' = 無効）
   */
  validFlg: boolean;
  /**
   * 教育かどうか（true = 教育）
   * DB: jn_project_master.education_flg（'1' = 教育 / '0' = 非教育）
   */
  educationFlg: boolean;
}

/**
 * 割当（プロジェクト）の保持構造
 * 要員ID -> (週キー: 週の月曜日 'YYYY-MM-DD' -> プロジェクトID または null)
 */
export type AssignmentMap = Record<string, Record<string, string | null>>;

/** 無償支援（BUFFER）: 要員ID -> (週キー -> true) */
export type UnpaidMap = Record<string, Record<string, boolean>>;

/** 楽観ロック用の版: 要員ID -> (週キー -> version) */
export type VersionMap = Record<string, Record<string, number>>;

/** 要員稼動管理グリッドの保存済みデータ */
export interface WorkStatusData {
  rows: WorkStatusRows;
  assignment: AssignmentMap;
  unpaid: UnpaidMap;
  versions?: VersionMap;
}

/** 1 年度分のデータセット */
export interface YearStore {
  year: number;
  departments: Department[];
  personnel: Personnel[];
  projects: Project[];
  holidays: Holiday[];
  jinan: JinanWeeklyStat[];
  workStatus: WorkStatusData;
}

/** 年度データの概要 */
export interface YearSummary {
  year: number;
  hasData: boolean;
  departmentCount: number;
  personnelCount: number;
  projectCount: number;
  holidayCount: number;
  weekCount: number;
}

/** 保存時に送る変更セル */
export interface WorkStatusChangedCell {
  employeeNo: string;
  weekKey: string;
  projectId?: string | null;
  isUnpaid?: boolean;
  version?: number | null;
}

/** 異動で変更した要員の現在所属 */
export interface WorkStatusDepartmentUpdate {
  employeeNo: string;
  departmentId: string;
}

/** 要員稼動管理の保存ペイロード */
export interface WorkStatusPayload {
  rows: WorkStatusRows;
  assignment: AssignmentMap;
  unpaid: UnpaidMap;
  deletedEmployeeNos?: string[];
  deletedBaselines?: {
    employeeNo: string;
    rows: { departmentId: string; idouFlag: string; idoubi: string }[];
  }[];
  changedCells?: WorkStatusChangedCell[];
  departmentUpdates?: WorkStatusDepartmentUpdate[];
  renumbers?: { from: string; to: string }[];
  leavePlans?: {
    employeeNo: string;
    departmentId: string;
    leavePlan: string;
  }[];
}

/** 年度のマスタ系データの保存パッチ */
export type YearMasterPatch = Partial<
  Pick<YearStore, 'departments' | 'personnel' | 'projects' | 'holidays'>
>;

/** 月ごとの週グループ（ヘッダー2段組み用） */
export interface MonthGroup {
  key: string;
  label: string;
  weeks: WeekCol[];
}

/** 表示行を要員マスタと結合したもの */
export interface PersonRow extends WorkStatusRow {
  name: string;
  role: string;
  leavePlan?: string;
}

/** テーブル行（要員） */
export interface Row {
  key: string;
  no: number;
  leavePlan?: string;
  role: string;
  employeeNo: string;
  name: string;
  departmentId: string;
  departmentName: string;
  activeFrom?: string;
  activeTo?: string;
  employeeNoLocked?: boolean;
}

/** WorkStatus の props */
export interface WorkStatusProps {
  year: number;
  projects: Project[];
  departments: Department[];
  defaultDepartments?: string[];
  employeeMaster: Map<string, Personnel>;
  initialWorkStatus: WorkStatusData;
  onSave: (payload: WorkStatusPayload) => void;
  onDirtyChange: (dirty: boolean) => void;
  registerSaveHandler: (fn: (() => void) | null) => void;
}

/** 社員番号入力欄の props */
export interface EmployeeNoInputProps {
  value: string;
  onCommit: (next: string) => boolean | Promise<boolean>;
}

/** 週セルの props */
export interface WeekCellProps {
  personId: string;
  weekKey: string;
  value?: string;
  isUnpaid: boolean;
  options: { value: string; label: string }[];
  onChangeProject: (personId: string, weekKey: string, projectId?: string) => void;
  onOpenMenu: (personId: string, weekKey: string, e: React.MouseEvent) => void;
}

/** 部門（部門マスタ）。協力会社も同じマスタで部門と平級に管理する */
export interface Department {
  /** 部門ID（主キー。画面には表示しない） */
  departmentId: string;
  /** 部門名（協力会社は会社名） */
  name: string;
  /** 部門別名（一括取入の「所属部門」列との照合に使う） */
  alisa?: string;
  /** 拠点（必須。天津 / 済南） */
  location: DepartmentLocation;
  /**
   * 種別（未設定 = 部門）
   * 'partner' = 協力会社。要員の所属・プロジェクトの所属部門としては選択できるが、
   * 済南稼働率統計（稼働率）の集計対象には含めない。
   */
  kind?: DepartmentKind;
}

/** 部門（部門マスタ）。協力会社も同じマスタで部門と平級に管理する */
export interface Department {
  /** 部門ID（主キー。画面には表示しない） */
  departmentId: string;
  /** 部門名（協力会社は会社名） */
  name: string;
  /** 部門別名（一括取入の「所属部門」列との照合に使う） */
  alisa?: string;
  /** 拠点（必須。天津 / 済南） */
  location: DepartmentLocation;
  /**
   * 種別（未設定 = 部門）
   * 'partner' = 協力会社。要員の所属・プロジェクトの所属部門としては選択できるが、
   * 済南稼働率統計（稼働率）の集計対象には含めない。
   */
  kind?: DepartmentKind;
}
