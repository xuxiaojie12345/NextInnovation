/** 部門の種別（部門 / 協力会社） */
export type DepartmentKind = "dept" | "partner";

/** 拠点（部門の所在地。固定 2 択：JN=済南 / TJ=天津） */
export type DepartmentLocation = "JN" | "TJ";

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
