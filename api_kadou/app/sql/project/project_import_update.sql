-- プロジェクト管理画面（一括取り込み）：既存プロジェクトの更新
-- 一意キー（顧客・案件・チーム・Subチーム）が既存データと一致した行は、
-- 新規追加ではなく「更新」として扱う。
-- NOTE: 所属部門が特定できなかった行は :department_id = NULL で渡し、
--       既存の所属部門を変更しない（COALESCE で既存値を維持する）。
--       有効稼働 / 教育かどうかは取込ファイルに列が無いため変更しない。
UPDATE jn_project_master
SET department_id = COALESCE(:department_id, department_id),
    project_id = :project_id,
    project_name = :project_name,
    update_datetime = :now_dt,
    update_user = :op_user
WHERE year_id = :year_id
  AND sys_project_id = :sys_project_id
