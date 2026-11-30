-- :name: departments
-- 集計対象部門（拠点 = 'JN' かつ 協力会社以外）を部門マスタから動的生成する。
-- 部門の追加・削除がそのまま統計の部門列の増減に反映される。
SELECT
    d.department_id,
    d.department_name
FROM jn_department_master d
WHERE d.year_id = :year_id
  AND TRIM(d.location) = :location
  AND COALESCE(d.kind, 'dept') <> 'partner'
ORDER BY d.department_id

-- :name: count_sums
-- 部門別の件数合計（総人数 / 離職人数 / 総稼動人数 / 非契約稼動人数 / 教育実施人数）
SELECT
    d.department_id,
    d.department_name,
    (
        -- 総人数 = 対象部門の要員マスタ全員 − 当週の離職（内・退職）人数
        --  （負にならないよう 0 で下限を切る）
        GREATEST(
            0,
            (
                -- 対象部門に「当週時点で所属している」要員数。
                -- 異動があると要員マスタは 1 人 2 行（旧所属・新所属）になる。
                -- そのまま数えると同じ人が旧部門と新部門の両方で計上されるため、
                -- 当週（:week_start_date）時点で有効な「1 行だけ」を対象にする。
                --
                -- 当週時点の所属行の決め方（_pick_current_row と同じ考え方）:
                --   ・当週以前の異動行のうち、最も新しい異動日を持つ行
                --   ・当週以前の異動行が無ければ、異動日が空の行（異動していない）
                --   ※ 当週より後の異動行は「まだ起きていない」ので対象外
                SELECT COUNT(DISTINCT p.employee_no)
                FROM jn_personnel_master p
                WHERE p.year_id = :year_id
                  AND CAST(p.department_id AS UNSIGNED) = d.department_id
                  -- この行が「当週時点の所属行」であること
                  AND COALESCE(p.idoubi, '') = (
                      -- 当週以前で最も新しい異動日（無ければ '' を返す）
                      SELECT COALESCE(MAX(COALESCE(q.idoubi, '')), '')
                      FROM jn_personnel_master q
                      WHERE q.year_id = p.year_id
                        AND q.employee_no = p.employee_no
                        AND COALESCE(q.idoubi, '') <= :week_start_date
                  )
            )
            - (
                SELECT COUNT(DISTINCT p.employee_no)
                FROM jn_personnel_master p
                INNER JOIN jn_weekly_assignment_table a
                    ON a.year_id = p.year_id
                   AND a.employee_no = p.employee_no
                INNER JOIN jn_project_master pr
                    ON pr.year_id = a.year_id
                   AND pr.sys_project_id = CAST(a.sys_project_id AS SIGNED)
                WHERE p.year_id = :year_id
                  AND CAST(p.department_id AS UNSIGNED) = d.department_id
                  -- 当週に離職（内・退職）の割当がある要員だけを差し引く
                  AND a.week_start_date = :week_start_date
                  AND TRIM(pr.customer) = :leave_customer
                  AND TRIM(pr.case_name) = :leave_case_name
            )
        )
    ) AS headcount,
    (
        SELECT COUNT(DISTINCT p.employee_no)
        FROM jn_personnel_master p
        INNER JOIN jn_weekly_assignment_table a
            ON a.year_id = p.year_id
           AND a.employee_no = p.employee_no
        INNER JOIN jn_project_master pr
            ON pr.year_id = a.year_id
           AND pr.sys_project_id = CAST(a.sys_project_id AS SIGNED)
        WHERE p.year_id = :year_id
          AND CAST(p.department_id AS UNSIGNED) = d.department_id
          -- 当週の割当だけを対象にする
          AND a.week_start_date = :week_start_date
          -- 離職判定：顧客 = '内' かつ 案件名 = '退職'
          AND TRIM(pr.customer) = :leave_customer
          AND TRIM(pr.case_name) = :leave_case_name
    ) AS leavers,
    (
        SELECT COUNT(DISTINCT a.employee_no)
        FROM jn_personnel_master p
        INNER JOIN jn_weekly_assignment_table a
            ON a.year_id = p.year_id
           AND a.employee_no = p.employee_no
        INNER JOIN jn_project_master pr
            ON pr.year_id = a.year_id
           AND pr.sys_project_id = CAST(a.sys_project_id AS SIGNED)
        WHERE p.year_id = :year_id
          AND CAST(p.department_id AS UNSIGNED) = d.department_id
          -- 当週の割当だけを対象にする
          AND a.week_start_date = :week_start_date
          AND pr.valid_flg = '1'
          -- 同一週に「内・退職」の割当があれば離職者として除外する
          AND NOT EXISTS (
              SELECT 1
              FROM jn_weekly_assignment_table lv
              INNER JOIN jn_project_master lpr
                  ON lpr.year_id = lv.year_id
                 AND lpr.sys_project_id = CAST(lv.sys_project_id AS SIGNED)
              WHERE lv.year_id = a.year_id
                AND lv.employee_no = a.employee_no
                AND lv.week_start_date = a.week_start_date
                AND TRIM(lpr.customer) = :leave_customer
                AND TRIM(lpr.case_name) = :leave_case_name
          )
    ) AS active_total,
    (
        SELECT COUNT(DISTINCT a.employee_no)
        FROM jn_personnel_master p
        INNER JOIN jn_weekly_assignment_table a
            ON a.year_id = p.year_id
           AND a.employee_no = p.employee_no
        WHERE p.year_id = :year_id
          AND CAST(p.department_id AS UNSIGNED) = d.department_id
          -- 当週の割当だけを対象にする
          AND a.week_start_date = :week_start_date
          AND a.is_unpaid = '1'
          -- 同一週に「内・退職」の割当があれば離職者として除外する
          AND NOT EXISTS (
              SELECT 1
              FROM jn_weekly_assignment_table lv
              INNER JOIN jn_project_master lpr
                  ON lpr.year_id = lv.year_id
                 AND lpr.sys_project_id = CAST(lv.sys_project_id AS SIGNED)
              WHERE lv.year_id = a.year_id
                AND lv.employee_no = a.employee_no
                AND lv.week_start_date = a.week_start_date
                AND TRIM(lpr.customer) = :leave_customer
                AND TRIM(lpr.case_name) = :leave_case_name
          )
    ) AS non_contract,
    (
        SELECT COUNT(DISTINCT a.employee_no)
        FROM jn_personnel_master p
        INNER JOIN jn_weekly_assignment_table a
            ON a.year_id = p.year_id
           AND a.employee_no = p.employee_no
        INNER JOIN jn_project_master pr
            ON pr.year_id = a.year_id
           AND pr.sys_project_id = CAST(a.sys_project_id AS SIGNED)
        WHERE p.year_id = :year_id
          AND CAST(p.department_id AS UNSIGNED) = d.department_id
          -- 当週の割当だけを対象にする
          AND a.week_start_date = :week_start_date
          AND pr.education_flg = '1'
          -- 同一週に「内・退職」の割当があれば離職者として除外する
          AND NOT EXISTS (
              SELECT 1
              FROM jn_weekly_assignment_table lv
              INNER JOIN jn_project_master lpr
                  ON lpr.year_id = lv.year_id
                 AND lpr.sys_project_id = CAST(lv.sys_project_id AS SIGNED)
              WHERE lv.year_id = a.year_id
                AND lv.employee_no = a.employee_no
                AND lv.week_start_date = a.week_start_date
                AND TRIM(lpr.customer) = :leave_customer
                AND TRIM(lpr.case_name) = :leave_case_name
          )
    ) AS training
FROM jn_department_master d
WHERE d.year_id = :year_id
  AND TRIM(d.location) = :location
  AND COALESCE(d.kind, 'dept') <> 'partner'
ORDER BY d.department_id
