-- :name: department_resolve
-- プロジェクト管理画面（一括取り込み）：所属部門名 → 部門ID の解決
-- 取込ファイルの「所属部門」列は部門名称（または部門別名）で記述されるため、
-- jn_project_master.department_id へ登録する前に部門マスタから ID を引く。
-- NOTE: 同一名称が複数ある場合は呼び出し側で「特定できない」と判定するため、
--       ここでは候補をすべて返す（ORDER BY は安定した順序のため）。
SELECT
    d.department_id,
    d.department_name,
    d.department_alisa
FROM jn_department_master d
WHERE d.year_id = :year_id
ORDER BY d.department_id

-- :name: project_delete
-- プロジェクト管理画面：プロジェクトの削除（年度 + システム項目IDで特定）
DELETE FROM jn_project_master
WHERE year_id = :year_id
  AND sys_project_id = :sys_project_id

-- :name: project_duplicate_select
-- プロジェクト管理画面（一括取り込み）：重複判定用の既存プロジェクト一覧
-- 判定条件（一意制約）: (year_id, customer, case_name, team, sub_team)
--   ※ 所属部門 / 項目ID / Project名称 / フラグ類は判定に含めない
--   ※ 比較はアプリ側で「前後空白除去のみ」で行い、大文字/小文字は区別する
SELECT
    p.sys_project_id,
    p.customer,
    p.case_name,
    p.team,
    p.sub_team
FROM jn_project_master p
WHERE p.year_id = :year_id
ORDER BY p.sys_project_id

-- :name: project_exists
-- プロジェクト管理画面：システム項目ID の存在確認（年度指定）
SELECT 1
FROM jn_project_master
WHERE year_id = :year_id
  AND sys_project_id = :sys_project_id
LIMIT 1

-- :name: project_insert
-- プロジェクト管理画面：プロジェクトの新規追加
INSERT INTO jn_project_master
  (year_id, sys_project_id, customer, case_name, team, sub_team,
   department_id, project_id, project_name, valid_flg, education_flg,
   register_datetime, register_user, update_datetime, update_user)
VALUES
  (:year_id, :sys_project_id, :customer, :case_name, :team, :sub_team,
   :department_id, :project_id, :project_name, :valid_flg, :education_flg,
   :now_dt, :op_user, :now_dt, :op_user)

-- :name: project_max_id
-- プロジェクト管理画面：システム項目ID の最大値（年度指定）
SELECT MAX(sys_project_id)
FROM jn_project_master
WHERE year_id = :year_id

-- :name: project_select
-- プロジェクト管理画面：システム項目ID による1件取得（年度指定）
SELECT
    p.sys_project_id,
    p.project_id,
    p.customer,
    p.case_name,
    p.team,
    p.sub_team,
    p.department_id,
    d.department_name,
    p.project_name,
    p.valid_flg,
    p.education_flg
FROM jn_project_master p
LEFT JOIN jn_department_master d
    ON d.year_id = p.year_id
    AND d.department_id = p.department_id
WHERE p.year_id = :year_id
  AND p.sys_project_id = :sys_project_id
LIMIT 1

-- :name: project_update
-- プロジェクト管理画面：プロジェクトの更新（年度 + システム項目IDで特定）
UPDATE jn_project_master
SET customer = :customer,
    case_name = :case_name,
    team = :team,
    sub_team = :sub_team,
    department_id = :department_id,
    project_id = :project_id,
    project_name = :project_name,
    valid_flg = :valid_flg,
    education_flg = :education_flg,
    update_datetime = :now_dt,
    update_user = :op_user
WHERE year_id = :year_id
  AND sys_project_id = :sys_project_id

-- :name: projects_select
-- プロジェクト管理画面：指定年度のプロジェクト一覧（年度指定）
-- 所属部門名は同じ年度の部門マスタから取得する
SELECT
    p.sys_project_id,
    p.project_id,
    p.customer,
    p.case_name,
    p.team,
    p.sub_team,
    p.department_id,
    d.department_name,
    p.project_name,
    p.valid_flg,
    p.education_flg
FROM jn_project_master p
LEFT JOIN jn_department_master d
    ON d.year_id = p.year_id
    AND d.department_id = p.department_id
WHERE p.year_id = :year_id
ORDER BY p.sys_project_id

-- :name: project_import_update
-- プロジェクト管理画面（一括取り込み）：既存プロジェクトの更新
-- 一意キー（顧客・案件・チーム・Subチーム）が既存データと一致した行は、
-- 新規追加ではなく「更新」として扱う。
-- NOTE: 所属部門が特定できなかった行は :department_id = NULL で渡し、
--       既存の所属部門を変更しない（COALESCE で既存値を維持する）。
--       有効稼働 / 教育かどうかは取込ファイルに列が無いため変更しない。
-- NOTE: チーム / Subチーム は取り込みファイルの値で上書きする。
--       DB に "-"（未入力扱い）が入っていても、ファイルが空欄なら NULL に
--       更新する（"-" は画面表示用の代替値であり、実データではない）。
UPDATE jn_project_master
SET team = :team,
    sub_team = :sub_team,
    department_id = COALESCE(:department_id, department_id),
    project_id = :project_id,
    project_name = :project_name,
    update_datetime = :now_dt,
    update_user = :op_user
WHERE year_id = :year_id
  AND sys_project_id = :sys_project_id
