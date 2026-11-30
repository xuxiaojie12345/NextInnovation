import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, Empty, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import type { TableColumnsType } from 'antd';
import dayjs from 'dayjs';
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
} from 'recharts';
import {
  JINAN_ALL_LABEL,
  JINAN_TARGET_RATE,
} from '../data/jinanStats';
import type { JinanDept, JinanWeeklyStat } from '../data/jinanStats';
import type {
  Department,
  Personnel,
  Project,
  WorkStatusRow,
} from '../WorkStatus/types';
import type { WorkStatusData } from '../data/yearStore';
import { httpRequest } from '../utils/http';
import { getWorkStatusJinanWeeklyStats } from '../data/jinanStatsFromWorkStatus';
import { getJinanTargetDepartmentIds } from '../data/departmentRules';
import { departmentLabelOf, departmentNameOf } from '../data/departmentUtils';
import { weekKeyOf } from '../data/yearWeeks';
import { fetchJinanWorkRate } from './jinanWorkRateApi';
import type { JinanWorkRateTotal } from './jinanWorkRateApi';
import { apiErrorMessage } from '../utils/errorMessage';
import { notifySystemError } from '../utils/systemError';
import { messageInfo } from '../constants/messages';
import './JinanWorkRateScreen.css';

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
      color: v >= JINAN_TARGET_RATE ? '#3f8600' : '#d48806',
      fontWeight: 600,
    }}
  >
    {v}%
  </span>
);

/** 指標値のセル表示（数値 + 単位） */
const cellText = (row: MetricRow, v: number) => `${v} ${row.unit}`;

/**
 * 最新の要員一覧を取得する（GET /api/kadou/personnel/{year}）。
 *
 * NOTE: 要員管理画面で追加・削除した要員を統計へ即時反映するために使う。
 *       App の store.workStatus.rows は「ログイン / 年度切替 / 保存」の
 *       タイミングでしか読み直されないため、要員管理で増減しても稼働表の行
 *       （＝統計の総人数の母数）が古いままになり、統計が更新されない。
 *       ここで要員マスタを取り直し、稼働表の行へ合成して母数を最新化する。
 */
const fetchLatestPersonnel = async (year: number): Promise<Personnel[]> => {
  const list = await httpRequest<
    {
      employeeNo: string;
      name?: string;
      departmentId?: string | null;
      role?: string;
      leavePlan?: string | null;
    }[]
  >(`/api/kadou/personnel/${year}`, { retry: true });
  return (list ?? []).map((p) => ({
    employeeNo: p.employeeNo,
    name: p.name ?? '',
    departmentId: p.departmentId == null ? '' : String(p.departmentId),
    role: p.role ?? '',
    leavePlan: p.leavePlan ?? undefined,
  }));
};

/**
 * 稼働表の行に「新規追加された要員」を反映した行一覧を作る。
 *
 *   - 要員マスタに居るが稼働表に行が無い人 → 年度全体が有効な行として追加する
 *     （異動が無い新人は 1 行で年度を通して在籍する）
 *   - 既存の行（異動で分割された行など）→ そのまま残す
 *
 * NOTE: 既存行の所属は「異動前後の期間」を持つため、要員マスタの現在所属で
 *       上書きしない（異動履歴を壊さないため）。
 *
 * NOTE: 要員の「削除」は App 側（handleDeletePersonnel）が workStatus.rows から
 *       も同時に取り除くため、ここでは扱わない。
 */
const mergePersonnelIntoRows = (
  rows: WorkStatusRow[],
  personnel: Personnel[],
): WorkStatusRow[] => {
  /** 稼働表の行に居る社員番号 */
  const rowNos = new Set(rows.map((r) => r.employeeNo));

  // 要員マスタに居るが稼働表に行が無い人を追加する（有効期間の指定なし = 年度全体）
  const added: WorkStatusRow[] = personnel
    .filter((p) => !rowNos.has(p.employeeNo))
    .map((p) => ({
      key: `personnel-${p.employeeNo}`,
      employeeNo: p.employeeNo,
      departmentId: p.departmentId,
      transferFlag: '0',
      leavePlan: p.leavePlan,
    }));

  return added.length === 0 ? rows : [...rows, ...added];
};

/** 指標の定義（週次テーブル・折れ線グラフで共用） */
interface MetricDef {
  key: string;
  label: string;
  unit: '名' | '%';
  isRate?: boolean;
  value: (s: JinanWeeklyStat) => number;
}

/** 表示する指標（天津出張人数は削除） */
const METRICS: MetricDef[] = [
  {
    key: 'headcount',
    label: '総人数',
    unit: '名',
    value: (s) => s.headcount,
  },
  {
    key: 'leavers',
    label: '離職人数',
    unit: '名',
    value: (s) => s.leavers,
  },
  {
    key: 'activeTotal',
    label: '総稼動人数',
    unit: '名',
    value: (s) => s.activeTotal,
  },
  {
    key: 'activeRate',
    label: '総稼動率',
    unit: '%',
    isRate: true,
    value: (s) => rate(s.activeTotal, s.headcount),
  },
  {
    key: 'nonContractActive',
    label: '非契約稼動人数',
    unit: '名',
    value: (s) => s.nonContractActive,
  },
  {
    key: 'training',
    label: '教育実施人数',
    unit: '名',
    value: (s) => s.training,
  },
  {
    key: 'localActive',
    label: '現地稼動人数（日本出張含）',
    unit: '名',
    value: (s) => s.localActive,
  },
  {
    key: 'localRate',
    label: '現地稼動率',
    unit: '%',
    isRate: true,
    value: (s) => rate(s.localActive, s.headcount),
  },
  {
    key: 'contractRate',
    label: '契約稼動率',
    unit: '%',
    isRate: true,
    value: (s) =>
      rate(Math.max(0, s.activeTotal - s.nonContractActive), s.headcount),
  },
];

/** 折れ線の色（済南全社は濃いグレー） */
const CHART_COLORS = [
  '#1677ff',
  '#52c41a',
  '#fa8c16',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
];

/** 系列（部門）の色を返す */
const chartColorOf = (department: string, index: number): string =>
  department === JINAN_ALL_LABEL
    ? '#595959'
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
  unit: '名' | '%';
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
  /**
   * この画面が表示中か。
   * 他の画面（要員稼動管理など）で保存された内容を反映するため、
   * 表示されたタイミングで統計を再取得する。
   */
  active?: boolean;
}

/**
 * 済南拠点 稼働率統計 画面（メニュー「済南稼働率統計」で切り替わる画面）
 * 週単位（月曜〜日曜）で 総人数 / 離職人数 / 稼動人数 / 稼動率 などを集計して表示する
 * ※部門（行）は年度の部門マスタに従う（2025 は 2 部門、2026 は 3 部門）
 * ※数値は保存済みの稼働表（行の所属＋有効期間＋割当＋BUFFER）と、
 *   プロジェクトの有効flg・教育flg から算出する
 * ※総稼動人数は有効flg = true の割当だけを数え、
 *   教育実施人数は教育flg = true の割当を数える（有効flg とは無関係）
 */
const JinanWorkRateScreen: React.FC<JinanWorkRateScreenProps> = ({
  year,
  departments: departmentMaster,
  workStatus,
  projects,
  active = false,
}) => {
  /**
   * 済南全社の集計（9 項目）はバックエンドの統計 API から取得する。
   * 統計は保存せず、年度が変わったときだけ再取得（再計算）する。
   */
  const [total, setTotal] = useState<JinanWorkRateTotal | null>(null);

  /**
   * 最新の要員一覧（要員管理画面での追加・削除を統計へ即時反映するため）。
   * null = 未取得（取得できるまでは props の稼働表だけで集計する）。
   */
  const [personnel, setPersonnel] = useState<Personnel[] | null>(null);

  /**
   * 稼働表（props）に最新の要員一覧を合成した集計用データ。
   *
   * NOTE: 要員管理画面で要員を追加・削除すると、DB と props の personnel は
   *       更新されるが props の workStatus.rows は読み直されないため、
   *       総人数の母数（稼働表の行）が古いままになる。
   *       最新の要員一覧で行を補正し、画面を開き直した時点で統計へ反映する。
   */
  const effectiveWorkStatus = useMemo<WorkStatusData>(
    () =>
      personnel === null
        ? workStatus
        : {
            ...workStatus,
            rows: mergePersonnelIntoRows(workStatus.rows ?? [], personnel),
          },
    [workStatus, personnel],
  );

  /**
   * 最新の要員一覧を取得する。
   * 取得できなかった場合（通信異常・システムエラー）は null に戻し、
   * props の稼働表だけで集計を続ける（画面は操作可能なまま）。
   */
  const reloadPersonnel = useCallback(async () => {
    try {
      const list = await fetchLatestPersonnel(year);
      setPersonnel(list);
    } catch (e) {
      // システムエラー（5xx / タイムアウト / ネットワーク断）は異常画面へ遷移させる
      if (notifySystemError(e)) return;
      setPersonnel(null);
    }
  }, [year]);

  /** この画面が表示されたとき・タブへ戻ってきたときに要員一覧を取り直す */
  useEffect(() => {
    if (!active) return;
    void reloadPersonnel();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reloadPersonnel();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, reloadPersonnel]);

  /**
   * 済南拠点の集計対象部門（部門マスタで 拠点＝済南 かつ 協力会社以外）
   * 拠点を天津に変更した部門・協力会社は集計対象から外れる。
   * 年度別の固定モック一覧は使わない（部門管理の追加・削除がそのまま反映される）。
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

  /**
   * 「今日」の状態。1 分ごとに更新する。
   * 週や年が変わっても画面を開いたまま集計対象の週（当週）が切り替わるようにするため、
   * 再レンダリングのトリガーとして保持する。
   */
  const [today, setToday] = useState(() => dayjs());
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = dayjs();
      // 週（月曜）または年が変わったときだけ state を更新する（不要な再描画を避ける）
      setToday((prev) =>
        weekKeyOf(prev) === weekKeyOf(now) && prev.year() === now.year()
          ? prev
          : now,
      );
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  /** 当年か（当年だけ「今週の集計」を出す） */
  const isCurrentYear = year === today.year();

  /** 年度末の週キー（12月31日を含む週の月曜 'YYYY-MM-DD'） */
  const yearEndWeekKey = useMemo(() => weekKeyOf(dayjs(`${year}-12-31`)), [year]);

  /**
   * 集計基準週（月曜 'YYYY-MM-DD'）。
   * 当年は今日を含む週、それ以外の年度は年度末の週。
   * NOTE: この基準週はバックエンド（/stats/jinan?weekStartDate=...）へ
   *       明示的に渡すため、先に確定させる（weeks に依存しない）。
   */
  const currentWeekKey = useMemo(
    () => (isCurrentYear ? weekKeyOf(today) : yearEndWeekKey),
    [isCurrentYear, today, yearEndWeekKey],
  );

  /** 済南全社（対象部門の合計）の週次統計（保存済みの稼働表から算出） */
  const allStats = useMemo(
    () =>
      getWorkStatusJinanWeeklyStats(
        JINAN_ALL_LABEL,
        year,
        departments,
        effectiveWorkStatus,
        projects,
      ),
    [departments, year, effectiveWorkStatus, projects],
  );

  /** 週列（当年分／月曜始まり） */
  const weeks: WeekCol[] = useMemo(
    () =>
      allStats.map((s) => {
        const monday = dayjs(s.weekKey);
        return { key: s.weekKey, monday, sunday: monday.add(6, 'day') };
      }),
    [allStats],
  );

  /**
   * 基準週（バックエンドへ渡す月曜 'YYYY-MM-DD'）。
   * currentWeekKey は当年 = 当週 / それ以外 = 年度末週で常に確定しているため、
   * そのまま使う。
   */
  const baseWeekKey = currentWeekKey;

  /**
   * 済南全社の集計（9 項目）はバックエンドの統計 API から取得する。
   * 統計は保存せず、年度・基準週が変わったときだけ再取得（再計算）する。
   */
  const reloadTotal = useCallback(async () => {
    try {
      // 基準週（月曜 'YYYY-MM-DD'）はバックエンドへ明示的に渡す
      const data = await fetchJinanWorkRate(year, baseWeekKey || undefined);
      setTotal(data.total);
    } catch (e) {
      // システムエラー（5xx / タイムアウト / ネットワーク断）は異常画面へ遷移させる
      if (notifySystemError(e)) return;
      message.error(apiErrorMessage(e, messageInfo('E_KADOU_020')));
      setTotal(null);
    }
  }, [year, baseWeekKey]);

  useEffect(() => {
    void reloadTotal();
  }, [reloadTotal]);

  /**
   * 画面が表示されたとき・タブへ戻ってきたときに統計を再取得する。
   * 他の画面（要員稼動管理など）で保存された内容や、
   * 他ユーザーが更新した内容をカードへ即時反映するため。
   */
  useEffect(() => {
    if (!active) return;
    void reloadTotal();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reloadTotal();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, reloadTotal]);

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
          // 年をまたぐ月（前年12月・翌年1月）は年を付けて表示する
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
   * 各指標ごとに 第一開発部 / 第二開発部 / 第三開発部 / 済南全社 の順に展開する
   */
  const metricRows: MetricRow[] = useMemo(() => {
    const deptRows: JinanDept[] = [...departments, JINAN_ALL_LABEL];
    const rows: MetricRow[] = [];
    METRICS.forEach((m) => {
      deptRows.forEach((departmentId, dIdx) => {
        /** 週キー → 値 */
        const values: Record<string, number> = {};
        getWorkStatusJinanWeeklyStats(
          departmentId,
          year,
          departments,
          effectiveWorkStatus,
          projects,
        ).forEach((s) => {
          values[s.weekKey] = m.value(s);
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
  }, [departments, departmentMaster, year, effectiveWorkStatus, projects]);

  /**
   * 今週の集計（当週 = 今日を含む週の実績値）
   * ラベルの週番号は、その月に日が含まれる週を 1 から数える
   * （例：2026/10/5（月）の週は、9/28 の週が 1 週目なので 10月2週目）
   */
  const week = useMemo(() => {
    const monday = dayjs(currentWeekKey);
    const current = allStats.find((s) => s.weekKey === currentWeekKey);
    const contract = (s: JinanWeeklyStat) =>
      Math.max(0, s.activeTotal - s.nonContractActive);

    // 当週が属する月に含まれる週（月曜が前月でも、月内の日を含めばその月の週として数える）
    const weekNo =
      weeks
        .filter(
          (w) =>
            w.monday.isSame(monday, 'month') ||
            w.sunday.isSame(monday, 'month'),
        )
        .findIndex((w) => w.key === currentWeekKey) + 1;

    return {
      /** 当週のモックデータがあるか */
      hasData: current !== undefined,
      /** 例：2026年10月2週目 */
      label: `${monday.format('YYYY年M月')}${weekNo > 0 ? `${weekNo}週目` : ''}`,
      /** 例：2026/10/5 〜 10/11 */
      period: `${monday.format('YYYY/M/D')} 〜 ${monday
        .add(6, 'day')
        .format('M/D')}`,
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

  /** 対象期間（週の開始日 = 月曜で表す） */
  const period = useMemo(
    () => ({
      weeks: weeks.length,
      first: weeks.length > 0 ? weeks[0].monday.format('YYYY/M/D') : '－',
      last:
        weeks.length > 0
          ? weeks[weeks.length - 1].monday.format('YYYY/M/D')
          : '－',
    }),
    [weeks],
  );

  /** データがあるか（データ未準備の年度は空表示） */
  const hasData = allStats.length > 0;

  /** 折れ線グラフの系列（部門＋済南全社） */
  const chartSeries: JinanDept[] = useMemo(
    () => [...departments, JINAN_ALL_LABEL],
    [departments],
  );

  /** 指標ごとのグラフデータ（週キー → 各系列の値） */
  const chartData = useMemo(
    () =>
      METRICS.map((m) => {
        const valuesByDept = new Map<string, Map<string, number>>();
        chartSeries.forEach((departmentId) => {
          const values = new Map<string, number>();
          getWorkStatusJinanWeeklyStats(
            departmentId,
            year,
            departments,
            effectiveWorkStatus,
            projects,
          ).forEach((s) => {
            values.set(s.weekKey, m.value(s));
          });
          valuesByDept.set(departmentId, values);
        });

        const data = weeks.map((w) => {
          const point: Record<string, string | number> = {
            weekKey: w.key,
            label: w.monday.format('M/D'),
          };
          chartSeries.forEach((departmentId) => {
            point[departmentId] =
              valuesByDept.get(departmentId)?.get(w.key) ?? 0;
          });
          return point;
        });

        return { metric: m, data };
      }),
    [chartSeries, departments, weeks, year, effectiveWorkStatus, projects],
  );

  /**
   * 済南全社の集計（9 項目）。
   *
   * 値は「保存済みの稼働表（workStatus）＋プロジェクト」から当週分を毎回算出する。
   * 要員稼動管理画面で割当・異動・退職を保存すると workStatus が差し替わり、
   * そのまま再計算されてカードの値がリアルタイムに変わる。
   *
   * ローカル（稼働表）に当週データが無い場合も、カードはバックエンドの
   * 統計 API の total を使う（データ未準備・再読込直後など）。
   * 集計口径は API と同一（対象部門の全員 − 当週の離職者 / 当週の割当）。
   */
  const cards: {
    label: string;
    value: number;
    suffix: string;
    isRate?: boolean;
  }[] = useMemo(() => {
    /** ローカル（稼働表）から算出した当週の値を使えるか */
    const useLocal = week.hasData;
    /**
     * ローカル値 / 無ければ API の total / どちらも無ければ null。
     *
     * 総人数・離職人数は「その週に有効な行数」で数えるため、
     * 稼働表を読み込めていれば 0 人でもローカル値を優先する
     * （再読込直後に API の古い値へ戻るのを防ぐ）。
     */
    const pick = (
      localValue: number,
      apiValue: number | undefined,
    ): number | null => {
      if (useLocal) return localValue;
      if (apiValue === undefined) return null;
      return apiValue;
    };

    const rows: {
      label: string;
      value: number | null;
      suffix: string;
      isRate?: boolean;
    }[] = [
      { label: '総人数', value: pick(week.headcount, total?.headcount), suffix: '名' },
      { label: '離職人数', value: pick(week.leavers, total?.leavers), suffix: '名' },
      {
        label: '総稼動人数',
        value: pick(week.activeTotal, total?.activeTotal),
        suffix: '名',
      },
      {
        label: '総稼動率',
        value: pick(week.activeRate, total?.activeRate),
        suffix: '%',
        isRate: true,
      },
      {
        label: '非契約稼動人数',
        value: pick(week.nonContractActive, total?.nonContractActive),
        suffix: '名',
      },
      { label: '教育実施人数', value: pick(week.training, total?.training), suffix: '名' },
      {
        label: '現地稼動人数（日本出張含）',
        value: pick(week.localActive, total?.localActive),
        suffix: '名',
      },
      {
        label: '現地稼動率',
        value: pick(week.localRate, total?.localRate),
        suffix: '%',
        isRate: true,
      },
      {
        label: '契約稼動率',
        value: pick(week.contractRate, total?.contractRate),
        suffix: '%',
        isRate: true,
      },
    ];

    // 値が取得できていない項目は表示しない（取得中・取得失敗）
    return rows.filter(
      (r): r is { label: string; value: number; suffix: string; isRate?: boolean } =>
        r.value !== null,
    );
  }, [week, total]);

  /** 週次統計テーブルの列（指標 × 週の横向き。要員稼動管理グリッドと同じ 2 段ヘッダー） */
  const columns: TableColumnsType<MetricRow> = useMemo(() => {
    const cols: TableColumnsType<MetricRow> = [
      {
        title: '指標',
        dataIndex: 'metric',
        key: 'metric',
        fixed: 'left',
        // 部門列と同じ幅。入りきらない指標名は折り返して表示する
        width: 110,
        // 同じ指標の 4 行（第一〜第三開発部・済南全社）はセルを縦に結合して表示する
        onCell: (row) => ({
          rowSpan: row.isFirstOfMetric ? departments.length + 1 : 0,
          className: row.isFirstOfMetric ? 'jinan-metric-cell' : '',
        }),
      },
      {
        title: '部門',
        dataIndex: 'department',
        key: 'department',
        fixed: 'left',
        width: 110,
        render: (v: string, row) =>
          row.isTotal ? <span className='jinan-dept-total'>{v}</span> : v,
      },
    ];

    // 月グループ（例: 1月）→ 配下に週列（週番号は表示せず期間のみ）
    monthGroups.forEach((g) => {
      cols.push({
        title: <div className='jinan-month-head'>{g.label}</div>,
        key: g.key,
        children: g.weeks.map((w) => ({
          title: (
            <div className='jinan-week-head'>
              <div>{w.monday.format('M/D')}</div>
              <div>〜 {w.sunday.format('M/D')}</div>
            </div>
          ),
          key: w.key,
          width: 96,
          align: 'center' as const,
          onCell: () => ({
            className: w.key === currentWeekKey ? 'jinan-current-col' : '',
          }),
          onHeaderCell: () => ({
            className: w.key === currentWeekKey ? 'jinan-current-head' : '',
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
  if (!hasData) {
    return (
      <div className='screen-page'>
        <div className='screen-header'>
          <div>
            <Title level={4} style={{ margin: 0 }}>
              {year}年度　済南稼働率統計（週単位）
            </Title>
            <Text type='secondary'>
              {year}年度のデータは未準備です。
            </Text>
          </div>
          <Space>
            <Tag color='blue'>拠点：済南</Tag>
          </Space>
        </div>
        <Card className='screen-card' style={{ marginTop: 12 }}>
          <Empty description={`${year}年度のデータは未準備です`} />
        </Card>
      </div>
    );
  }

  return (
    <div className='screen-page'>
      {/* 画面ヘッダー */}
      <div className='screen-header'>
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　済南稼働率統計（週単位）
          </Title>
          <Text type='secondary'>
            済南拠点の稼動状況（総人数・離職・稼動人数・各種稼動率）を部門別（{[...departmentLabels, JINAN_ALL_LABEL].join('・')}）に週単位（月曜〜日曜）で集計した統計画面です。指標ごとの折れ線グラフと週次テーブルで表示します。対象期間：{period.first} の週 〜 {period.last} の週（全{period.weeks}週）。無効プロジェクトの割当は稼動系指標に計上せず、教育flg は教育実施人数にだけ作用します。
          </Text>
        </div>
        <Space>
          <Tag color='blue'>拠点：済南</Tag>
        </Space>
      </div>

      {/* 集計（当年 = 今週 / 過年度 = 年度末週） */}
      <Card
        title={`${isCurrentYear ? '今週の集計' : '年度末週の集計'}（${JINAN_ALL_LABEL}／${week.label}）`}
        className='screen-card jinan-card-full'
        extra={<Text type='secondary'>目標稼働率 {JINAN_TARGET_RATE}%</Text>}
      >
        <div className='jinan-stat-grid'>
          {cards.map((c) => (
            <Card size='small' key={c.label} className='jinan-stat-card'>
              <Statistic
                title={c.label}
                value={c.value}
                precision={c.isRate ? 1 : 0}
                suffix={c.suffix}
                valueStyle={
                  c.isRate
                    ? {
                        color:
                          c.value >= JINAN_TARGET_RATE ? '#3f8600' : '#d48806',
                      }
                    : undefined
                }
              />
            </Card>
          ))}
        </div>
        <Text type='secondary' className='jinan-note'>
          ※ 当週（{week.period}）の実績値です。人数は当該週の人数、稼動率は「各分子 ÷ 総人数」で算出しています。
          要員稼動管理の保存内容を反映してリアルタイムに更新されます。
          {cards.length === 0 &&
            ' ※統計の取得中または取得できませんでした。'}
          <br />
          ※ 天津出張人数の指標削除に伴い、現地稼動人数・現地稼動率は総稼動人数・総稼動率と同じ値です。
        </Text>
      </Card>

      {/* 指標別 折れ線グラフ */}
      <Card
        title={`指標別 折れ線グラフ（${METRICS.length} 指標 × ${departments.length + 1} 系列 × ${period.weeks} 週）`}
        className='screen-card jinan-card-full'
        style={{ marginTop: 12 }}
        extra={<Text type='secondary'>各指標の週次推移（部門別）</Text>}
      >
        <div className='jinan-chart-grid'>
          {chartData.map(({ metric, data }) => (
            <div className='jinan-chart-item' key={metric.key}>
              <div className='jinan-chart-title'>
                {metric.label}（{metric.unit}）
              </div>
              <ResponsiveContainer width='100%' height={220}>
                <LineChart
                  data={data}
                  margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
                >
                  <CartesianGrid strokeDasharray='3 3' stroke='#e8e8e8' />
                  <XAxis
                    dataKey='label'
                    tick={{ fontSize: 11 }}
                    minTickGap={24}
                    tickMargin={6}
                  />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    width={44}
                    domain={metric.isRate ? [0, 100] : [0, 'auto']}
                    allowDecimals={Boolean(metric.isRate)}
                    unit={metric.unit === '%' ? '%' : undefined}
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
                      stroke='#ff4d4f'
                      strokeDasharray='4 4'
                      label={{
                        value: `目標 ${JINAN_TARGET_RATE}%`,
                        position: 'insideTopRight',
                        fontSize: 11,
                        fill: '#ff4d4f',
                      }}
                    />
                  )}
                  {chartSeries.map((departmentId, index) => (
                    <Line
                      key={departmentId}
                      type='monotone'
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
        <Text type='secondary' className='jinan-note'>
          ※ 各グラフは指標ごとに、{departmentLabels.join('・')} と {JINAN_ALL_LABEL}（合計）の週次推移を表示します。稼動率のグラフの赤破線は目標値 {JINAN_TARGET_RATE}% です。
        </Text>
      </Card>

      {/* 週次統計（指標 × 週の横向き） */}
      <Card
        title={`週次 稼動統計（${METRICS.length} 指標 × ${departments.length + 1} 部門 × ${period.weeks} 週）`}
        className='screen-card jinan-card-full'
        style={{ marginTop: 12 }}
        extra={
          <Text type='secondary'>
            列 = 1 週（月曜〜日曜）／今週の列をハイライト
          </Text>
        }
      >
        <Table<MetricRow>
          rowKey='key'
          size='small'
          columns={columns}
          dataSource={metricRows}
          pagination={false}
          scroll={{ x: 310 + weeks.length * 96 }}
          rowClassName={(r) => (r.isTotal ? 'jinan-total-row' : '')}
        />
        <Text type='secondary' className='jinan-note'>
          ※ 行 = 指標 × 部門（{[...departmentLabels, `${JINAN_ALL_LABEL} = ${departments.length} 部門の合計`].join('／')}）、列 = 週（月曜〜日曜）。「{isCurrentYear ? '今週' : '年度末週'}の列」（{currentWeekKey} の週）はハイライト表示。
        </Text>
      </Card>

      {/* 算出式（定義）: 仕様確認中のため一旦非表示
          ※再表示する場合は、このコメント（外側）を解除する
      <Card
        title='算出式（定義）'
        className='screen-card'
        style={{ marginTop: 12 }}
      >
        <ul className='jinan-formula-list'>
          <li>総人数 = その週の有効な部門行数 − 離職人数</li>
          <li>離職人数 = その週に「内・退職」の人数（退職後は毎週計上）</li>
          <li>総稼動人数 = 契約稼動人数 + 非契約稼動人数</li>
          <li>契約稼動人数 = 総稼動人数 − 非契約稼動人数</li>
          <li>総稼動率 = 総稼動人数 ÷ 総人数 × 100</li>
          <li>契約稼動率 = 契約稼動人数 ÷ 総人数 × 100</li>
          <li>
            現地稼動人数（日本出張含） = 総稼動人数
          </li>
          <li>現地稼動率 = 現地稼動人数 ÷ 総人数 × 100</li>
          <li>総稼動人数は、プロジェクトの有効flg = true の割当だけを数える（無効は計上しない）</li>
          <li>教育実施人数は、プロジェクトの教育flg = true の割当を数える（有効flg とは無関係）</li>
          <li>有効 + 教育のプロジェクトは、総稼動人数と教育実施人数の両方に計上する</li>
          <li>稼動率の目標値 = {JINAN_TARGET_RATE}%（目標以上を緑で表示）</li>
        </ul>
      </Card>
      */}
    </div>
  );
};

export default JinanWorkRateScreen;
