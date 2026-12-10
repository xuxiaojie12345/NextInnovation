-- :name: department_by_name
-- 一括取り込み：部門名から部門IDを引く（年度指定）
SELECT department_id
FROM jn_department_master
WHERE year_id = :year_id
  AND department_name = :department_name
ORDER BY department_id
LIMIT 1

-- :name: personnel_count
-- 要員情報画面：指定年度の登録要員数
select
  count(case when jn_department.kind in ('dept', 'partner') then 1 end) as total_dept_all,
  count(case when jn_department.kind = 'dept' and jn_department.location = 'TJ' then 1 end) as total_dept_tj,
  count(case when jn_department.kind = 'partner' then 1 end) as total_partner
from (
  -- 異動で同じ employee_no が 2 行ある場合は idou_flag = 1（最新）の 1 行だけを使う
  select employee_no, department_id, year_id
  from (
    select
      employee_no,
      department_id,
      year_id,
      row_number() over (
        partition by employee_no
        order by idou_flag desc, (idoubi is null) asc, idoubi desc, department_id
      ) as rn
    from kadou_t4.jn_personnel_master
    where year_id = :year_id
  ) t
  where t.rn = 1
) as emp
inner join kadou_t4.jn_department_master as jn_department
        on emp.department_id = jn_department.department_id
       and emp.year_id       = jn_department.year_id
where jn_department.year_id = :year_id

-- :name: personnel_delete
-- 要員情報画面：要員の削除（年度 + 社員番号）
DELETE FROM jn_personnel_master
WHERE year_id = :year_id
  AND employee_no = :employee_no

-- :name: personnel_exists
-- 一括取り込み：年度 + 社員番号で既存データの有無を判定する
SELECT employee_no
FROM jn_personnel_master
WHERE year_id = :year_id
  AND employee_no = :employee_no
LIMIT 1

-- :name: personnel_insert
-- 要員の新規追加（要員情報画面 / 一括取り込み 共通）
--
-- 登録日時・登録者 にはリクエスト時のシステム日時と操作者IDをセットする。
-- 新規登録時は 更新日時・更新者 も 登録日時・登録者 と同じ値にする
-- （同一リクエストで同じ :now_dt / :op_user を渡しているため必ず一致する）。
-- 異動フラグには初期値 :idou_flag=0 をセットする。
INSERT INTO jn_personnel_master
  (year_id, employee_no, department_id, idou_flag, idoubi,
   person_name, role, leave_plan,
   register_datetime, register_user, update_datetime, update_user)
VALUES
  (:year_id, :employee_no, :department_id, :idou_flag, :idoubi,
   :person_name, :role, :leave_plan,
   :now_dt, :op_user, :now_dt, :op_user)

-- :name: personnel_save_update
-- 要員情報画面：要員の更新（年度 + 社員番号で特定）
--
-- 更新日時・更新者 のみ書き換える（登録日時・登録者・異動フラグは変更しない）。
-- NOTE: 所属（department_id）は更新時に変更できない（画面の「所属は変更不可」仕様に合わせる）。
UPDATE jn_personnel_master
SET person_name = :person_name,
    role = :role,
    leave_plan = :leave_plan,
    update_datetime = :now_dt,
    update_user = :op_user
WHERE year_id = :year_id
  AND employee_no = :employee_no


-- :name: personnel_select
-- 要員情報画面：社員番号による1件取得（年度指定）
-- 所属部門名は同じ年度の部門マスタから取得する
-- 異動で複数行ある場合は、異動日の最も新しい行（＝現在の所属）を返す
SELECT
    p.employee_no,
    p.person_name,
    p.department_id,
    d.department_name,
    p.role,
    p.leave_plan
FROM jn_personnel_master p
LEFT JOIN jn_department_master d
    ON d.year_id = p.year_id
    AND d.department_id = p.department_id
WHERE p.year_id = :year_id
  AND p.employee_no = :employee_no
ORDER BY (p.idoubi IS NULL), p.idoubi DESC, p.department_id
LIMIT 1

-- :name: personnel_update
-- 一括取り込み：要員の更新（年度 + 社員番号で特定）
--
-- 更新日時・更新者 のみ書き換える（登録日時・登録者・異動フラグは変更しない）。
-- NOTE: 所属（department_id）は更新時に変更できない（画面の「所属は変更不可」仕様に合わせる）。
UPDATE jn_personnel_master
SET person_name = :person_name,
    role = :role,
    update_datetime = :now_dt,
    update_user = :op_user
WHERE year_id = :year_id
  AND employee_no = :employee_no

-- :name: weekly_assignment_count
-- 要員情報画面：削除前チェック用
-- 指定年度 + 社員番号の週割当件数を返す（jn_weekly_assignment_table）
SELECT COUNT(*) AS cnt
FROM jn_weekly_assignment_table
WHERE year_id = :year_id
  AND employee_no = :employee_no

-- :name: weekly_assignment_delete
-- 要員情報画面：週割当の削除
-- 年度 + 社員番号を検索条件として、当該要員の週割当を全件削除する
DELETE FROM jn_weekly_assignment_table
WHERE year_id = :year_id
  AND employee_no = :employee_no
