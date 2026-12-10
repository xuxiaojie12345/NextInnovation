/** 一括読み込みで受け取る1件分の休日情報 */
export interface HolidayImportRow {
  /** 日付（'YYYY-MM-DD'） */
  date: string;
}

/** 休日の区分 */
export type HolidayKind = "祝日" | "会社休日" | "振替休日" | "未指定";

/** 休日設定の1件 */
export interface Holiday {
  id: string | null;
  /** 'YYYY-MM-DD' */
  date: string;
  name: string;
  kind: HolidayKind | null;
}
