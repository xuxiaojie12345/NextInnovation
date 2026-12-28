import React, { useEffect, useMemo, useState } from "react";
import { Card, Empty, Space, Statistic, Table, Tag, Typography } from "antd";
import type { TableColumnsType } from "antd";
import dayjs from "dayjs";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { JINAN_ALL_LABEL, JINAN_TARGET_RATE } from "../data/jinanStats";
import type { JinanDept, JinanWeeklyStat } from "../data/jinanStats";
import type { Department, Project } from "../WorkStatus/types";
import type { WorkStatusData } from "../data/yearStore";
import { getJinanTargetDepartmentIds } from "../data/departmentRules";
import { departmentLabelOf, departmentNameOf } from "../data/departmentUtils";
import { weekKeyOf } from "../data/yearWeeks";
import {
  fetchJinanWorkRate,
  type JinanWorkRateApiResult,
  type JinanWorkRateDepartmentStat,
} from "./Statistics.API";
import "./JinanWorkRateScreen.css";

const { Title, Text } = Typography;

/** % を小数第 1 位で丸める */
const round1 = (n: number) => Math.round(n * 10) / 10;

/** 率（%）= 分子 ÷ 分母 × 100 */
const rate = (num: number, den: number) =>
  den <= 0 ? 0 : round1((num / den) * 100);

/** 稼動率のセル表示（目標値以上は緑） */
const rateCell = (v: number) => (
  <span
    style={{
      color: v >= JINAN_TARGET_RATE ? "#3f8600" : "#d48806",
      fontWeight: 600,
    }}
  >
    {v}%
  </span>
);

/** 指標値のセル表示（数値 + 単位） */
const cellText = (row: MetricRow, v: number) => `${v} ${row.unit}`;

/** 指標の定義（週次テーブル・折れ線グラフで共用） */
interface MetricDef {
  key: string;
  label: string;
  unit: "名" | "%";
  isRate?: boolean;
  value: (s: JinanWeeklyStat) => number;
}

/** 表示する指標（天津出張人数は削除） */
const METRICS: MetricDef[] = [
  {
    key: "headcount",
    label: "総人数",
    unit: "名",
    value: (s) => s.headcount,
  },
  {
    key: "leavers",
    label: "離職人数",
    unit: "名",
    value: (s) => s.leavers,
  },
  {
    key: "activeTotal",
    label: "総稼動人数",
    unit: "名",
    value: (s) => s.activeTotal,
  },
  {
    key: "activeRate",
    label: "総稼動率",
    unit: "%",
    isRate: true,
    value: (s) => rate(s.activeTotal, s.headcount),
  },
  {
    key: "nonContractActive",
    label: "非契約稼動人数",
    unit: "名",
    value: (s) => s.nonContractActive,
  },
  {
    key: "training",
    label: "教育実施人数",
    unit: "名",
    value: (s) => s.training,
  },
  {
    key: "localActive",
    label: "現地稼動人数（日本出張含）",
    unit: "名",
    value: (s) => s.localActive,
  },
  {
    key: "localRate",
    label: "現地稼動率",
    unit: "%",
    isRate: true,
    value: (s) => rate(s.localActive, s.headcount),
  },
  {
    key: "contractRate",
    label: "契約稼動率",
    unit: "%",
    isRate: true,
    value: (s) =>
      rate(Math.max(0, s.activeTotal - s.nonContractActive), s.headcount),
  },
];

/** 折れ線の色（済南全社は濃いグレー） */
const CHART_COLORS = [
  "#1677ff",
  "#52c41a",
  "#fa8c16",
  "#722ed1",
  "#13c2c2",
  "#eb2f96",
];

/** 系列（部門）の色を返す */
const chartColorOf = (department: string, index: number): string =>
  department === JINAN_ALL_LABEL
    ? "#595959"
    : CHART_COLORS[index % CHART_COLORS.length];

/** 1 週（月曜〜日曜）の列情報 */
interface WeekCol {
  /** 週キー（月曜日 'YYYY-MM-DD'） */
  key: string;
  monday: dayjs.Dayjs;
  sunday: dayjs.Dayjs;
}

/** 月ごとの週グループ（ヘッダー 2 段組み用） */
interface MonthGroup {
  key: string;
  label: string;
  weeks: WeekCol[];
}

/** テーブル 1 行分（指標 × 部門 × 週の横向き表示） */
interface MetricRow {
  /** 行キー（指標キー|部門） */
  key: string;
  /** 指標名 */
  metric: string;
  /** 部門（済南全社 を含む） */
  department: string;
  /** 部門ID（済南全社 は特別値） */
  departmentId: string;
  /** 済南全社（3 部門の合計行）か */
  isTotal: boolean;
  /** 同じ指標の先頭行（第一開発部）か（指標列のセル結合に使う） */
  isFirstOfMetric: boolean;
  /** 単位（名 / %） */
  unit: "名" | "%";
  /** 週キー → 値 */
  values: Record<string, number>;
  /** 稼動率（目標値で色分けする）か */
  isRate?: boolean;
}

interface JinanWorkRateScreenProps {
  /** 表示する年度 */
  year: number;
  /** 部門マスタ（拠点が済南の部門だけを集計対象にする） */
  departments: Department[];
  /** 保存済みの稼働表（行の所属・有効期間・割当・BUFFER） */
  workStatus: WorkStatusData;
  /**
   * プロジェクト一覧
   * （「内・退職」の判定と、有効flg・教育flg による集計に使う）
   */
  projects: Project[];
}

/** 后端 YYYYMMDD 转 YYYY-MM-DD */
function compactToIso(value?: string | null): string {
  if (!value) return "";
  const text = String(value).trim();
  if (/^\d{8}$/.test(text)) {
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  }
  return text;
}

/** 取指定日期所在周的周一 */
function mondayOf(date: dayjs.Dayjs): string {
  const day = date.day();
  const diff = day === 0 ? -6 : 1 - day;
  return date.add(diff, "day").format("YYYY-MM-DD");
}

/** 生成年度内周一列表，和原页面周列结构保持一致 */
function buildYearMondays(year: number): string[] {
  const first = dayjs(`${year}-01-01`);
  const start = first.subtract((first.day() + 6) % 7, "day");
  const end = dayjs(`${year}-12-31`);
  const result: string[] = [];

  let cursor = start;
  while (cursor.isBefore(end) || cursor.isSame(end, "day")) {
    result.push(cursor.format("YYYY-MM-DD"));
    cursor = cursor.add(7, "day");
  }

  return result;
}

/** 后端部门统计转成原页面使用的 JinanWeeklyStat */
function departmentStatToWeeklyStat(
  stat: JinanWorkRateDepartmentStat,
  weekKey: string,
): JinanWeeklyStat {
  const monday = dayjs(weekKey);
  const sunday = monday.add(6, "day");

  return {
    weekKey,
    departmentId: stat.departmentId,
    departmentName: stat.departmentName,
    headcount: Number(stat.headcount ?? 0),
    leavers: Number(stat.leavers ?? 0),
    activeTotal: Number(stat.activeTotal ?? 0),
    activeRate: Number(stat.activeRate ?? 0),
    nonContractActive: Number(stat.nonContractActive ?? 0),
    training: Number(stat.training ?? 0),
    localActive: Number(stat.localActive ?? 0),
    localRate: Number(stat.localRate ?? 0),
    contractRate: Number(stat.contractRate ?? 0),

    // 原 JinanWeeklyStat 类型要求的字段
    start: monday.format("YYYY-MM-DD"),
    end: sunday.format("YYYY-MM-DD"),
    ts: monday.valueOf(),
  } as JinanWeeklyStat;
}

/**
 * 済南拠点 稼働率統計 画面（メニュー「済南稼働率統計」で切り替わる画面）
 * 週単位（月曜〜日曜）で 総人数 / 離職人数 / 稼動人数 / 稼動率 などを集計して表示する
 */
const JinanWorkRateScreen: React.FC<JinanWorkRateScreenProps> = ({
  year,
  departments: departmentMaster,
  workStatus,
  projects,
}) => {
  /** 后台按周返回的数据：weekKey -> departmentId -> JinanWeeklyStat */
  const [remoteWeekMap, setRemoteWeekMap] = useState<
    Record<string, Record<string, JinanWeeklyStat>>
  >({});
  const [loading, setLoading] = useState(false);
  const [remoteError, setRemoteError] = useState("");

  /**
   * 済南拠点の集計対象部門
   * 原逻辑保留：前端仍按部门主数据过滤展示部门名称。
   */
  const departments = useMemo(
    () => getJinanTargetDepartmentIds(departmentMaster),
    [departmentMaster],
  );

  /** 画面表示用の部門ラベル */
  const departmentLabels = useMemo(
    () =>
      departments.map((departmentId) =>
        departmentLabelOf(departmentMaster, departmentId),
      ),
    [departments, departmentMaster],
  );

  /** グラフ系列の表示名 */
  const seriesLabelOf = (departmentId: string): string =>
    departmentId === JINAN_ALL_LABEL
      ? JINAN_ALL_LABEL
      : departmentLabelOf(departmentMaster, departmentId);

  /** 当年か（当年だけ「今週の集計」を出す） */
  const isCurrentYear = year === dayjs().year();

  /** 年度内全部周一，用于保持原全年表格/图表结构 */
  const yearMondays = useMemo(() => buildYearMondays(year), [year]);

  /** 调用后台：按周循环获取单周统计，组装成原页面需要的结构 */
  useEffect(() => {
    let cancelled = false;

    const loadAllWeeks = async () => {
      setLoading(true);
      setRemoteError("");

      try {
        const entries = await Promise.all(
          yearMondays.map(async (weekKey) => {
            const result: JinanWorkRateApiResult = await fetchJinanWorkRate(
              year,
              weekKey,
            );

            const actualWeek = compactToIso(result.weekStartDate) || weekKey;
            const mapByDept: Record<string, JinanWeeklyStat> = {};

            result.departments.forEach((dept: JinanWorkRateDepartmentStat) => {
              mapByDept[dept.departmentId] = departmentStatToWeeklyStat(
                dept,
                actualWeek,
              );
            });

            if (result.total) {
              mapByDept[JINAN_ALL_LABEL] = departmentStatToWeeklyStat(
                {
                  departmentId: JINAN_ALL_LABEL,
                  departmentName: JINAN_ALL_LABEL,
                  ...result.total,
                },
                actualWeek,
              );
            }

            return [actualWeek, mapByDept] as const;
          }),
        );

        if (cancelled) return;

        const nextMap: Record<string, Record<string, JinanWeeklyStat>> = {};
        entries.forEach(([weekKey, mapByDept]) => {
          nextMap[weekKey] = mapByDept;
        });
        setRemoteWeekMap(nextMap);
      } catch (err) {
        if (cancelled) return;
        setRemoteWeekMap({});
        setRemoteError(
          err instanceof Error && err.message
            ? err.message
            : "統計データの取得に失敗しました。",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadAllWeeks();

    return () => {
      cancelled = true;
    };
  }, [year, yearMondays]);

  /** 済南全社（対象部門の合計）の週次統計（后台数据） */
  const allStats = useMemo<JinanWeeklyStat[]>(() => {
    return yearMondays
      .map((weekKey) => remoteWeekMap[weekKey]?.[JINAN_ALL_LABEL])
      .filter((s): s is JinanWeeklyStat => Boolean(s));
  }, [yearMondays, remoteWeekMap]);

  /** 週列（当年分／月曜始まり） */
  const weeks: WeekCol[] = useMemo(
    () =>
      allStats.map((s) => {
        const monday = dayjs(s.weekKey);
        return { key: s.weekKey, monday, sunday: monday.add(6, "day") };
      }),
    [allStats],
  );

  /** 当年は今日を含む週、それ以外の年度は年度末の週 */
  const currentWeekKey = useMemo(() => {
    if (isCurrentYear) return weekKeyOf(dayjs());
    return weeks.length > 0 ? weeks[weeks.length - 1].key : "";
  }, [weeks, isCurrentYear]);

  /** 月ごとの週グループ（ヘッダー 2 段組み） */
  const monthGroups: MonthGroup[] = useMemo(() => {
    const map = new Map<
      string,
      { key: string; order: number; label: string; weeks: WeekCol[] }
    >();
    weeks.forEach((w) => {
      const ym = { year: w.monday.year(), month: w.monday.month() };
      const key = `${ym.year}-${ym.month}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          order: ym.year * 12 + ym.month,
          label:
            ym.year === year
              ? `${ym.month + 1}月`
              : `${ym.year}年${ym.month + 1}月`,
          weeks: [],
        });
      }
      map.get(key)!.weeks.push(w);
    });
    return Array.from(map.values())
      .sort((a, b) => a.order - b.order)
      .map(({ key, label, weeks: groupWeeks }) => ({
        key,
        label,
        weeks: groupWeeks,
      }));
  }, [weeks, year]);

  /**
   * 指標行（9 指標 × 部門 + 済南全社）
   * 原结构保留，只是数据源从 mock 函数改为 remoteWeekMap。
   */
  const metricRows: MetricRow[] = useMemo(() => {
    const deptRows: JinanDept[] = [...departments, JINAN_ALL_LABEL];
    const rows: MetricRow[] = [];

    METRICS.forEach((m) => {
      deptRows.forEach((departmentId, dIdx) => {
        const values: Record<string, number> = {};

        yearMondays.forEach((weekKey) => {
          const stat = remoteWeekMap[weekKey]?.[departmentId];
          if (stat) {
            values[weekKey] = m.value(stat);
          }
        });

        rows.push({
          key: `${m.key}|${departmentId}`,
          metric: m.label,
          department:
            departmentId === JINAN_ALL_LABEL
              ? JINAN_ALL_LABEL
              : departmentNameOf(departmentMaster, departmentId),
          departmentId,
          isTotal: departmentId === JINAN_ALL_LABEL,
          isFirstOfMetric: dIdx === 0,
          unit: m.unit,
          isRate: m.isRate,
          values,
        });
      });
    });

    return rows;
  }, [departments, departmentMaster, yearMondays, remoteWeekMap]);

  /**
   * 今週の集計
   */
  const week = useMemo(() => {
    const monday = dayjs(currentWeekKey);
    const current = allStats.find((s) => s.weekKey === currentWeekKey);
    const contract = (s: JinanWeeklyStat) =>
      Math.max(0, s.activeTotal - s.nonContractActive);

    const weekNo =
      weeks
        .filter(
          (w) =>
            w.monday.isSame(monday, "month") ||
            w.sunday.isSame(monday, "month"),
        )
        .findIndex((w) => w.key === currentWeekKey) + 1;

    return {
      hasData: current !== undefined,
      label: `${monday.format("YYYY年M月")}${weekNo > 0 ? `${weekNo}週目` : ""}`,
      period: `${monday.format("YYYY/M/D")} 〜 ${monday
        .add(6, "day")
        .format("M/D")}`,
      headcount: current?.headcount ?? 0,
      leavers: current?.leavers ?? 0,
      activeTotal: current?.activeTotal ?? 0,
      activeRate: current ? rate(current.activeTotal, current.headcount) : 0,
      nonContractActive: current?.nonContractActive ?? 0,
      training: current?.training ?? 0,
      localActive: current?.localActive ?? 0,
      localRate: current ? rate(current.localActive, current.headcount) : 0,
      contractRate: current ? rate(contract(current), current.headcount) : 0,
    };
  }, [allStats, currentWeekKey, weeks]);

  /** 対象期間 */
  const period = useMemo(
    () => ({
      weeks: weeks.length,
      first: weeks.length > 0 ? weeks[0].monday.format("YYYY/M/D") : "－",
      last:
        weeks.length > 0
          ? weeks[weeks.length - 1].monday.format("YYYY/M/D")
          : "－",
    }),
    [weeks],
  );

  /** データがあるか */
  const hasData = allStats.length > 0;

  /** 折れ線グラフの系列 */
  const chartSeries: JinanDept[] = useMemo(
    () => [...departments, JINAN_ALL_LABEL],
    [departments],
  );

  /** 指標ごとのグラフデータ */
  const chartData = useMemo(
    () =>
      METRICS.map((m) => {
        const valuesByDept = new Map<string, Map<string, number>>();

        chartSeries.forEach((departmentId) => {
          const values = new Map<string, number>();
          yearMondays.forEach((weekKey) => {
            const stat = remoteWeekMap[weekKey]?.[departmentId];
            if (stat) values.set(weekKey, m.value(stat));
          });
          valuesByDept.set(departmentId, values);
        });

        const data = weeks.map((w) => {
          const point: Record<string, string | number> = {
            weekKey: w.key,
            label: w.monday.format("M/D"),
          };
          chartSeries.forEach((departmentId) => {
            point[departmentId] =
              valuesByDept.get(departmentId)?.get(w.key) ?? 0;
          });
          return point;
        });

        return { metric: m, data };
      }),
    [chartSeries, weeks, yearMondays, remoteWeekMap],
  );

  /** 今週のサマリ（9 項目） */
  const cards: {
    label: string;
    value: number;
    suffix: string;
    isRate?: boolean;
  }[] = [
    { label: "総人数", value: week.headcount, suffix: "名" },
    { label: "離職人数", value: week.leavers, suffix: "名" },
    { label: "総稼動人数", value: week.activeTotal, suffix: "名" },
    { label: "総稼動率", value: week.activeRate, suffix: "%", isRate: true },
    { label: "非契約稼動人数", value: week.nonContractActive, suffix: "名" },
    { label: "教育実施人数", value: week.training, suffix: "名" },
    {
      label: "現地稼動人数（日本出張含）",
      value: week.localActive,
      suffix: "名",
    },
    { label: "現地稼動率", value: week.localRate, suffix: "%", isRate: true },
    {
      label: "契約稼動率",
      value: week.contractRate,
      suffix: "%",
      isRate: true,
    },
  ];

  /** 週次統計テーブルの列 */
  const columns: TableColumnsType<MetricRow> = useMemo(() => {
    const cols: TableColumnsType<MetricRow> = [
      {
        title: "指標",
        dataIndex: "metric",
        key: "metric",
        fixed: "left",
        width: 110,
        onCell: (row) => ({
          rowSpan: row.isFirstOfMetric ? departments.length + 1 : 0,
          className: row.isFirstOfMetric ? "jinan-metric-cell" : "",
        }),
      },
      {
        title: "部門",
        dataIndex: "department",
        key: "department",
        fixed: "left",
        width: 110,
        render: (v: string, row) =>
          row.isTotal ? <span className="jinan-dept-total">{v}</span> : v,
      },
    ];

    monthGroups.forEach((g) => {
      cols.push({
        title: <div className="jinan-month-head">{g.label}</div>,
        key: g.key,
        children: g.weeks.map((w) => ({
          title: (
            <div className="jinan-week-head">
              <div>{w.monday.format("M/D")}</div>
              <div>〜 {w.sunday.format("M/D")}</div>
            </div>
          ),
          key: w.key,
          width: 96,
          align: "center" as const,
          onCell: () => ({
            className: w.key === currentWeekKey ? "jinan-current-col" : "",
          }),
          onHeaderCell: () => ({
            className: w.key === currentWeekKey ? "jinan-current-head" : "",
          }),
          render: (_: unknown, row: MetricRow) =>
            row.isRate
              ? rateCell(row.values[w.key] ?? 0)
              : cellText(row, row.values[w.key] ?? 0),
        })),
      });
    });

    return cols;
  }, [monthGroups, currentWeekKey, departments]);

  // データ未準備の年度は空表示にする
  if (!hasData && !loading) {
    return (
      <div className="screen-page">
        <div className="screen-header">
          <div>
            <Title level={4} style={{ margin: 0 }}>
              {year}年度　済南稼働率統計（週単位）
            </Title>
            <Text type="secondary">
              {remoteError || `${year}年度のデータは未準備です。`}
            </Text>
          </div>
          <Space>
            <Tag color="blue">拠点：済南</Tag>
          </Space>
        </div>
        <Card className="screen-card" style={{ marginTop: 12 }}>
          <Empty
            description={remoteError || `${year}年度のデータは未準備です`}
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="screen-page">
      {/* 画面ヘッダー */}
      <div className="screen-header">
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　済南稼働率統計（週単位）
          </Title>
          <Text type="secondary">
            済南拠点の稼動状況（総人数・離職・稼動人数・各種稼動率）を部門別（
            {[...departmentLabels, JINAN_ALL_LABEL].join("・")}
            ）に週単位（月曜〜日曜）で集計した統計画面です。指標ごとの折れ線グラフと週次テーブルで表示します。対象期間：
            {period.first} の週 〜 {period.last} の週（全{period.weeks}
            週）。無効プロジェクトの割当は稼動系指標に計上せず、教育flg
            は教育実施人数にだけ作用します。
          </Text>
        </div>
        <Space>
          <Tag color="blue">拠点：済南</Tag>
          <Tag color="green">バックエンド接続</Tag>
        </Space>
      </div>

      {/* 今週の集計（9 項目） */}
      <Card
        title={`${isCurrentYear ? "今週" : "年度末週"}の集計（${JINAN_ALL_LABEL}／${week.label}）`}
        className="screen-card jinan-card-full"
        extra={<Text type="secondary">目標稼働率 {JINAN_TARGET_RATE}%</Text>}
        loading={loading}
      >
        <div className="jinan-stat-grid">
          {cards.map((c) => (
            <Card size="small" key={c.label} className="jinan-stat-card">
              <Statistic
                title={c.label}
                value={c.value}
                precision={c.isRate ? 1 : 0}
                suffix={c.suffix}
                valueStyle={
                  c.isRate
                    ? {
                        color:
                          c.value >= JINAN_TARGET_RATE ? "#3f8600" : "#d48806",
                      }
                    : undefined
                }
              />
            </Card>
          ))}
        </div>
        <Text type="secondary" className="jinan-note">
          ※ {isCurrentYear ? "当週" : "年度末週"}（{week.period}
          ）の実績値です。人数は当該週の人数、稼動率は「各分子 ÷
          総人数」で算出しています。
          {!week.hasData && " ※対象週のデータが無いため 0 で表示しています。"}
          <br />※
          天津出張人数の指標削除に伴い、現地稼動人数・現地稼動率は総稼動人数・総稼動率と同じ値です。
        </Text>
      </Card>

      {/* 指標別 折れ線グラフ */}
      <Card
        title={`指標別 折れ線グラフ（${METRICS.length} 指標 × ${departments.length + 1} 系列 × ${period.weeks} 週）`}
        className="screen-card jinan-card-full"
        style={{ marginTop: 12 }}
        extra={<Text type="secondary">各指標の週次推移（部門別）</Text>}
      >
        <div className="jinan-chart-grid">
          {chartData.map(({ metric, data }) => (
            <div className="jinan-chart-item" key={metric.key}>
              <div className="jinan-chart-title">
                {metric.label}（{metric.unit}）
              </div>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart
                  data={data}
                  margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e8e8e8" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11 }}
                    minTickGap={24}
                    tickMargin={6}
                  />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    width={44}
                    domain={metric.isRate ? [0, 100] : [0, "auto"]}
                    allowDecimals={Boolean(metric.isRate)}
                    unit={metric.unit === "%" ? "%" : undefined}
                  />
                  <Tooltip
                    labelFormatter={(label) => `${label} の週`}
                    formatter={(value, name) => [
                      `${value} ${metric.unit}`,
                      name,
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {metric.isRate && (
                    <ReferenceLine
                      y={JINAN_TARGET_RATE}
                      stroke="#ff4d4f"
                      strokeDasharray="4 4"
                      label={{
                        value: `目標 ${JINAN_TARGET_RATE}%`,
                        position: "insideTopRight",
                        fontSize: 11,
                        fill: "#ff4d4f",
                      }}
                    />
                  )}
                  {chartSeries.map((departmentId, index) => (
                    <Line
                      key={departmentId}
                      type="monotone"
                      dataKey={departmentId}
                      name={seriesLabelOf(departmentId)}
                      stroke={chartColorOf(departmentId, index)}
                      strokeWidth={departmentId === JINAN_ALL_LABEL ? 2.5 : 2}
                      dot={false}
                      activeDot={{ r: 4 }}
                      connectNulls
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          ))}
        </div>
        <Text type="secondary" className="jinan-note">
          ※ 各グラフは指標ごとに、{departmentLabels.join("・")} と{" "}
          {JINAN_ALL_LABEL}
          （合計）の週次推移を表示します。稼動率のグラフの赤破線は目標値{" "}
          {JINAN_TARGET_RATE}% です。
        </Text>
      </Card>

      {/* 週次統計（指標 × 週の横向き） */}
      <Card
        title={`週次 稼動統計（${METRICS.length} 指標 × ${departments.length + 1} 部門 × ${period.weeks} 週）`}
        className="screen-card jinan-card-full"
        style={{ marginTop: 12 }}
        extra={
          <Text type="secondary">
            列 = 1 週（月曜〜日曜）／今週の列をハイライト
          </Text>
        }
      >
        <Table<MetricRow>
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={metricRows}
          pagination={false}
          scroll={{ x: 310 + weeks.length * 96 }}
          rowClassName={(r) => (r.isTotal ? "jinan-total-row" : "")}
          loading={loading}
        />
        <Text type="secondary" className="jinan-note">
          ※ 行 = 指標 × 部門（
          {[
            ...departmentLabels,
            `${JINAN_ALL_LABEL} = ${departments.length} 部門の合計`,
          ].join("／")}
          ）、列 = 週（月曜〜日曜）。「{isCurrentYear ? "今週" : "年度末週"}
          の列」（{currentWeekKey} の週）はハイライト表示。
        </Text>
      </Card>

      {/* 算出式（定義）: 仕様確認中のため一旦非表示 */}
    </div>
  );
};

export default JinanWorkRateScreen;
