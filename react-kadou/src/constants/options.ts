/**
 * 画面共通の選択リスト定数と、その表示名ヘルパーを集約する。
 *
 * 各画面で定義していた options / label helper をここへ集約し、
 * 「値」はデータ、それ以外の選択肢情報はここで一元管理する。
 * ※派生値（YEAR_OPTIONS 等）や列名別名マップ（HEADER_ALIASES 等）は対象外。
 */
import type { UserRole } from "../types/user";

/**
 * 役職区分（jn_user_table）→ ロール・表示名の変換。
 * 個別のロール判定（部長／事業部長／管理者）はこのマップで行う。
 * ※jn_user_table の区分値：部長=0 / 管理者=1 / 事業部長=2 に合わせる。
 */
export const YAKUSHOKU_ROLE_MAP: Record<
  string,
  { role: UserRole; roleLabel: string }
> = {
  "0": { role: "bucho", roleLabel: "部長" },
  "1": { role: "admin", roleLabel: "管理者" },
  "2": { role: "jigyo-bucho", roleLabel: "事業部長" },
};

/** 役職区分が未知の場合の回退ロール */
export const DEFAULT_ROLE = { role: "bucho", roleLabel: "部長" };

/**
 * ロール（UserRole）→ 役職区分コード（jn_user_table.yakushoku_kubun）の変換。
 * YAKUSHOKU_ROLE_MAP の逆変換で、ユーザー管理画面のリクエスト送信時に使う。
 */
export const ROLE_TO_KUBUN: Record<UserRole, string> = {
  bucho: "0",
  admin: "1",
  "jigyo-bucho": "2",
};
