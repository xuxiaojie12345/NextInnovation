-- :name: count_department
-- 部門情報マスタの件数を取得
SELECT COUNT(*) FROM jn_department_master WHERE year_id = :year_id;

-- :name: count_personnel
-- 要員情報マスタの件数を取得
SELECT COUNT(*) FROM jn_personnel_master WHERE year_id = :year_id;

-- :name: count_project
-- 项目情報マスタの件数を取得
SELECT COUNT(*) FROM jn_project_master WHERE year_id = :year_id;

-- :name: count_holiday
-- 休日情報マスタの件数を取得
SELECT COUNT(*) FROM jn_holiday_master WHERE year_id = :year_id;