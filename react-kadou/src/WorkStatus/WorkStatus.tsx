import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dayjs, { Dayjs } from "dayjs";
import {
  Button,
  Checkbox,
  DatePicker,
  Input,
  Menu,
  message,
  Modal,
  Popconfirm,
  Popover,
  Select,
  Space,
  Table,
  Tag,
  theme,
  Tooltip,
  Typography,
} from "antd";
import type { TableColumnsType } from "antd";
import {
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  FilterOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SelectOutlined,
  SwapOutlined,
} from "@ant-design/icons";
import "./WorkStatus.css";
import { messageInfo } from "../constants/messages";
import {
  CLEAR_OPTION_LABEL,
  CLEAR_VALUE,
  LEAVE_CASE_NAME,
  LEAVE_CUSTOMER,
  LEAVE_PROJECT_LABEL,
  UNASSIGN,
} from "../constants/options";
import {
  AssignmentMap,
  EmployeeNoInputProps,
  MonthGroup,
  PersonRow,
  Personnel,
  Row,
  WeekCellProps,
  WorkStatusProps,
  WorkStatusRow,
} from "./WorkStatusMode";
import {
  departmentLabelOf,
  departmentNameOf,
} from "../Department/departmentUtils";
import {
  WEEK_COL_WIDTH,
  FIXED_LEFT_WIDTH,
  WeekCol,
  buildYearWeeks,
  mondayOf,
} from "../utils/yearWeeks";
import type { UnpaidMap, VersionMap, WorkStatusData } from "./WorkStatusStore";
import {
  currentWeekKey,
  hasPastActualsForEmployee,
  hasPastActualsForRow,
  hasWorkData,
  isPastWeek,
} from "./pastActuals";
import type { SavedBaseline } from "./pastActuals";
import {
  PersonnelNotFoundError,
  fetchPersonnelInfo,
} from "../Personnel/Personnel.API";
import { notifySystemError } from "../utils/systemError";

const { Title, Text } = Typography;

/** 複数セル選択時に使うセルキーの区切り */
const KEY_SEP = "|";

/** 週セルのプロジェクト選択リストの最大幅（長い略称でも画面を覆わないようにする） */
const WEEK_CELL_DROPDOWN_MAX_WIDTH = 280;

/**
 * 複数選択のドラッグ中、マウスがグリッドの端からこの距離（px）以内に入ったら
 * 自動スクロールを開始する（Excel のドラッグ選択と同じ挙動）。
 * この距離より外側ではスクロールしない。
 */
const AUTO_SCROLL_EDGE_PX = 40;

/**
 * 自動スクロールの速度（px / フレーム）。
 * 端から 80px 以内では距離によらず常にこの速度でスクロールする（約 60fps で 1920px/秒）。
 */
const AUTO_SCROLL_STEP = 32;

/**
 * 列ヘッダーフィルタ（Excel 式）の特殊値。
 *  - BLANK_FILTER : 「空白」を選んだことを表す（そのセルが空の行だけ表示）
 *  - NONE_FILTER  : 「全選を外した（1 つも選ばない）」ことを表す（0 行を表示）
 * どちらも通常の値（部門ID / プロジェクトID）とは重ならず、
 * filteredValue が空配列（= 絞り込みなし）と区別するために使う。
 */
const BLANK_FILTER = "__BLANK__";
const NONE_FILTER = "__NONE__";

/**
 * 1 ページに表示する行数。
 *
 * 要員 × 週（例: 200 名 × 53 週 = 10,600 セル）を一度に描画すると、
 * DOM が数万要素になり初期表示が数十秒かかる。
 * 1 ページ 15 行に区切ることで描画対象を 1/10 以下に抑える。
 */
const PAGE_SIZE = 15;

/** セルキー（行キー|週キー）を組み立てる */
const cellKey = (rowKey: string, weekKey: string) =>
  `${rowKey}${KEY_SEP}${weekKey}`;

/** セルキー（行キー|週キー）を 行キー と 週キー に分解する */
const parseCellKey = (key: string): { rowKey: string; weekKey: string } => {
  const i = key.indexOf(KEY_SEP);
  return { rowKey: key.slice(0, i), weekKey: key.slice(i + 1) };
};

/** その週が行の有効期間内か（未指定 = 年度全体） */
const isWeekActive = (
  row: { activeFrom?: string; activeTo?: string },
  weekKey: string,
): boolean =>
  (!row.activeFrom || weekKey >= row.activeFrom) &&
  (!row.activeTo || weekKey <= row.activeTo);

/** 2つの行の有効期間が重なるか（未指定 = 年度全体） */
const periodsOverlap = (
  a: { activeFrom?: string; activeTo?: string },
  b: { activeFrom?: string; activeTo?: string },
): boolean => {
  const aFrom = a.activeFrom ?? "";
  const aTo = a.activeTo ?? "9999-12-31";
  const bFrom = b.activeFrom ?? "";
  const bTo = b.activeTo ?? "9999-12-31";
  return aFrom <= bTo && bFrom <= aTo;
};

/** 週キー（月曜 'YYYY-MM-DD'）の配列を 開始週〜終了週 で生成する */
const buildWeekKeys = (fromMonday: Dayjs, toMonday: Dayjs): string[] => {
  const keys: string[] = [];
  let cur = fromMonday.startOf("day");
  let guard = 0;
  while (!cur.isAfter(toMonday, "day") && guard < 200) {
    keys.push(cur.format("YYYY-MM-DD"));
    cur = cur.add(7, "day");
    guard += 1;
  }
  return keys;
};

/**
 * 表示中の年度の「12月31日を含む週」の月曜日（＝年度最終週の週キー）を返す。
 *
 * ※「内・退職」は選択した週から年末までを一括設定するが、その年末は
 *   **表示中の年度**で決める必要がある。週は年をまたぐため、週の月曜日の
 *   日暦年で年末を計算すると誤る（例: 2031 年度の第 1 週は 2030-12-30(月)〜
 *   2031-01-05(日) で、月曜の年 2030 の年末 = 2030-12-31 → 同じ週 1 週だけになる）。
 */
const yearEndMondayOf = (year: number): Dayjs =>
  mondayOf(dayjs(`${year}-12-31`));

/**
 * 「社員番号」セルの入力欄
 * 入力確定（フォーカスアウト / Enter）時に重複チェックを行い、
 * 処理中止（戻り値 false）の場合は表示を元の値に戻す。
 */
const EmployeeNoInput: React.FC<EmployeeNoInputProps> = ({
  value,
  onCommit,
}) => {
  // 入力中の文字列（この入力欄のみ再描画される）
  const [text, setText] = useState(value);
  // 最後に確定した値（Enter→Blur の二重確定を防止し、中止時の戻し先にする）
  const committedRef = useRef(value);
  // 要員マスタ検索中か（Enter→Blur で二重に検索しない）
  const committingRef = useRef(false);

  // 行の値が変わったら表示を同期する
  useEffect(() => {
    committedRef.current = value;
    setText(value);
  }, [value]);

  /** 入力確定（要員マスタ検索があるため非同期） */
  const commit = async () => {
    if (committingRef.current) return;
    if (text === committedRef.current) return;
    committingRef.current = true;
    try {
      const accepted = await onCommit(text);
      if (accepted) {
        committedRef.current = text;
      } else {
        // 処理中止 → 入力前の値に戻す
        setText(committedRef.current);
      }
    } finally {
      committingRef.current = false;
    }
  };

  return (
    <Input
      size="small"
      value={text}
      // 社員番号は 5 桁の半角数字のみ（全角数字・記号は入力させない）
      maxLength={5}
      placeholder="例：10001"
      inputMode="numeric"
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={() => void commit()}
      onPressEnter={() => void commit()}
    />
  );
};

/** 週セルのドロップダウン矢印（antd Select と同一の SVG をそのまま出力する） */
const WEEK_CELL_ARROW_PATH =
  "M884 256h-75c-5.1 0-9.9 2.5-12.9 6.6L512 654.2 227.9 262.6c-3-4.1-7.8-6.6-12.9-6.6h-75c-6.5 0-10.3 7.4-6.5 12.7l352.6 486.1c12.8 17.6 39 17.6 51.7 0l352.6-486.1c3.9-5.3.1-12.7-6.4-12.7z";

/** セルごとにオブジェクトを作らないよう、固定スタイルはモジュール定数にする */
const WEEK_CELL_SELECT_STYLE: React.CSSProperties = { width: "100%" };
const WEEK_CELL_ARROW_STYLE: React.CSSProperties = { userSelect: "none" };

/**
 * 週セル（プロジェクトの選択）
 *
 * 全体で 1 万セル以上（要員 × 53 週）になるため、**通常は antd の Select をマウントしない**。
 * クリックされるまでは antd Select と同じ class / 構造の静的マークアップだけを描画し、
 * クリックされたセルだけ本物の Select をマウントして編集する（見た目は従来と同一）。
 */
const WeekCell = React.memo(
  ({
    personId,
    weekKey,
    value,
    label,
    isUnpaid,
    options,
    hashId,
    onChangeProject,
    onOpenMenu,
  }: WeekCellProps) => {
    // このセルを編集中か（= 本物の Select をマウントしているか）
    const [editing, setEditing] = useState(false);
    // ドロップダウンの開閉（編集を開始したら開いた状態で始める）
    const [open, setOpen] = useState(true);

    /** セルの外側（表・他セル）を触ったら編集を終える */
    const endEdit = useCallback(() => {
      setEditing(false);
      setOpen(false);
    }, []);

    const cellClassName = `ws-week-cell${isUnpaid ? " ws-week-cell-unpaid" : ""}`;
    const cellTitle = isUnpaid ? "BUFFER（契約外・非計費）" : undefined;

    // ---- 編集中: 本物の Select（従来と同じ挙動） ----
    if (editing) {
      return (
        <div
          className={cellClassName}
          title={cellTitle}
          onMouseDownCapture={(e) => {
            if (e.button !== 0) e.stopPropagation();
          }}
          onContextMenu={(e) => onOpenMenu(personId, weekKey, e)}
        >
          <Select
            size="small"
            autoFocus
            open={open}
            allowClear
            placeholder=""
            value={value ?? undefined}
            options={options}
            onChange={(v?: string) => {
              onChangeProject(personId, weekKey, v);
              endEdit();
            }}
            onOpenChange={(next) => {
              setOpen(next);
              // ドロップダウンが閉じたら編集終了（外側クリック / Esc / 選択後）
              if (!next) setEditing(false);
            }}
            onBlur={endEdit}
            style={WEEK_CELL_SELECT_STYLE}
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={false}
            // 長い略称でもリストが画面幅いっぱいに広がらないよう最大幅を制限する
            styles={{
              popup: { root: { maxWidth: WEEK_CELL_DROPDOWN_MAX_WIDTH } },
            }}
            // 無償支援のセルは矢印アイコンの位置に「BUFFER」バッジを表示する
            suffixIcon={
              isUnpaid ? (
                <span className="ws-unpaid-badge">BUFFER</span>
              ) : undefined
            }
          />
        </div>
      );
    }

    // ---- 通常時: antd Select と同じ見た目の静的マークアップ（クリックで編集開始） ----
    return (
      <div
        className={cellClassName}
        title={cellTitle}
        // 右クリックはコンテキストメニューのみ（項目の選択リストを開かない）
        onMouseDownCapture={(e) => {
          if (e.button !== 0) e.stopPropagation();
        }}
        onContextMenu={(e) => onOpenMenu(personId, weekKey, e)}
      >
        <div
          className={`ant-select ant-select-sm ant-select-outlined ${hashId} ant-select-single ant-select-allow-clear ant-select-show-arrow ant-select-show-search`}
          style={WEEK_CELL_SELECT_STYLE}
          onClick={() => {
            setOpen(true);
            setEditing(true);
          }}
        >
          <div className="ant-select-selector">
            <span className="ant-select-selection-wrap">
              {label ? (
                <span className="ant-select-selection-item" title={label}>
                  {label}
                </span>
              ) : (
                <span className="ant-select-selection-placeholder" />
              )}
            </span>
          </div>
          <span
            className="ant-select-arrow"
            aria-hidden="true"
            style={WEEK_CELL_ARROW_STYLE}
          >
            {isUnpaid ? (
              <span className="ws-unpaid-badge">BUFFER</span>
            ) : (
              <span
                role="img"
                aria-label="down"
                className="anticon anticon-down ant-select-suffix"
              >
                <svg
                  viewBox="64 64 896 896"
                  focusable="false"
                  data-icon="down"
                  width="1em"
                  height="1em"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d={WEEK_CELL_ARROW_PATH} />
                </svg>
              </span>
            )}
          </span>
        </div>
      </div>
    );
  },
);

/**
 * Excel 式の列ヘッダーフィルタ（カスタム filterDropdown の中身）。
 *
 * ・上部に検索ボックス（値を絞り込む）
 * ・「(全選)」で全選択 / 全解除
 * ・通常の値はツリー風にぶら下げて表示
 * ・最下部に「空白」（その列が空の行を表示）
 * ・下部に「確定 / 取消」ボタン（全解除時は確定を無効化）
 *
 * 選択状態は内部的に「選ばれた値の配列」で持ち、確定時に親へ返す。
 *  - 空配列で確定 = 何も選ばない（= 0 行表示。親側で NONE_FILTER を渡す）
 *  - 全て選んで確定 = 絞り込みなし（親側で空 filteredValue を渡す）
 */
type ExcelFilterDropdownProps = {
  /** 選択肢（値 → 表示名） */
  options: { text: string; value: string }[];
  /** 現在の選択値（未指定 = 全選択扱い） */
  selected: string[] | null;
  /** 確定時に呼ぶ（選ばれた値の配列） */
  onConfirm: (values: string[]) => void;
  /** 取消（何も変更しない） */
  onCancel: () => void;
  /** 検索ボックスのプレースホルダ */
  searchPlaceholder?: string;
  /** 漏斗を開いた回数。開くたびに検索をクリアするためのキー */
  openKey?: number;
  /** 列名（「xx」からフィルターをクリア の表示に使う） */
  columnTitle?: string;
  /** この列の絞り込みが適用されているか（クリア行の活性に使う） */
  filterActive?: boolean;
  /** この列の絞り込みを解除する（呼ぶと漏斗は閉じる） */
  onClearFilter?: () => void;
};

const ExcelFilterDropdown: React.FC<ExcelFilterDropdownProps> = ({
  options,
  selected,
  onConfirm,
  onCancel,
  searchPlaceholder = "検索",
  openKey = 0,
  columnTitle,
  filterActive = false,
  onClearFilter,
}) => {
  // 未指定（null）は全選択扱い。空白も既定でチェックする
  const initial = useMemo(
    () =>
      selected === null
        ? [...options.map((o) => o.value), BLANK_FILTER]
        : selected.filter((v) => v !== NONE_FILTER),
    [selected, options],
  );
  const [checked, setChecked] = useState<Set<string>>(() => new Set(initial));
  const [keyword, setKeyword] = useState("");

  // 親の選択値が変わったら内部状態を同期（漏斗は閉じてもアンマウントされないため）
  const initialKey = initial.join("|");
  const syncedKeyRef = useRef(initialKey);
  useEffect(() => {
    if (syncedKeyRef.current === initialKey) return;
    syncedKeyRef.current = initialKey;
    setChecked(new Set(initialKey ? initialKey.split("|") : []));
    setKeyword("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  // 開くたびに検索をクリアする（検索は今回の操作だけ有効）
  useEffect(() => {
    setKeyword("");
  }, [openKey]);

  // 検索キーワードで候補を絞る（大文字小文字を無視）
  const filteredOptions = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    if (!k) return options;
    return options.filter((o) => o.text.toLowerCase().includes(k));
  }, [options, keyword]);

  /** 検索中か（キーワードで候補を絞り込んでいるか） */
  const searching = keyword.trim().length > 0;

  /** 検索結果の値一覧 */
  const searchedValues = filteredOptions.map((o) => o.value);
  /** 検索結果の値集合（判定を高速化） */
  const searchedSet = useMemo(() => new Set(searchedValues), [searchedValues]);
  /** 「空白」を候補に含めるか（未検索 or キーワードが「空白」に一致） */
  const blankVisible = !searching || "空白".includes(keyword.trim());
  /** 全選/確定の対象範囲（検索中は検索結果のみ、検索中は空白を含めない） */
  const targetValues =
    blankVisible && !searching
      ? [...searchedValues, BLANK_FILTER]
      : searchedValues;

  /** 検索中の既定チェックを個別に外した値 */
  const [uncheckedInSearch, setUncheckedInSearch] = useState<Set<string>>(
    () => new Set(),
  );
  // キーワードが変わったら個別解除をリセット
  useEffect(() => {
    setUncheckedInSearch((prev) => (prev.size === 0 ? prev : new Set()));
  }, [keyword]);

  /** その値がチェック済みか（検索中のヒット項目は既定でチェック済み） */
  const isValueChecked = useCallback(
    (v: string) =>
      (searching && searchedSet.has(v) && !uncheckedInSearch.has(v)) ||
      checked.has(v),
    [searching, searchedSet, uncheckedInSearch, checked],
  );

  /** 実際に確定する値（検索中は検索結果のうちチェック状態のものだけ） */
  const effectiveValues = useMemo(() => {
    if (!searching) return Array.from(checked);
    return searchedValues.filter((v) => isValueChecked(v));
  }, [checked, searching, searchedValues, isValueChecked]);

  /** 「(全選)」の状態（現在の候補がすべて選択済みか） */
  const allChecked =
    targetValues.length > 0 && targetValues.every((v) => isValueChecked(v));

  /** 「(全選)」の切替 */
  const toggleAll = (next: boolean) => {
    if (searching) {
      // 検索中は検索結果の既定チェックだけを ON/OFF（checked は汚さない）
      setUncheckedInSearch((prev) => {
        const set = new Set(prev);
        searchedValues.forEach((v) => {
          if (next) set.delete(v);
          else set.add(v);
        });
        return set;
      });
      return;
    }
    setChecked((prev) => {
      const set = new Set(prev);
      targetValues.forEach((v) => {
        if (next) set.add(v);
        else set.delete(v);
      });
      return set;
    });
  };

  /** 個別値の切替 */
  const toggleOne = (value: string, next: boolean) => {
    if (searching && searchedSet.has(value)) {
      // 検索中は既定チェックの打ち消しフラグだけを更新
      setUncheckedInSearch((prev) => {
        const set = new Set(prev);
        if (next) {
          set.delete(value);
          setChecked((c) => {
            if (c.has(value)) return c;
            const n = new Set(c);
            n.add(value);
            return n;
          });
        } else {
          set.add(value);
          setChecked((c) => {
            if (!c.has(value)) return c;
            const n = new Set(c);
            n.delete(value);
            return n;
          });
        }
        return set;
      });
      return;
    }
    setChecked((prev) => {
      const set = new Set(prev);
      if (next) set.add(value);
      else set.delete(value);
      return set;
    });
  };

  const isBlankChecked = isValueChecked(BLANK_FILTER);
  // 確定可能: 実際に確定される値が 1 つ以上ある
  const canConfirm = effectiveValues.length > 0;

  return (
    <div className="ws-excel-filter">
      {/* 「xx」からフィルターをクリア（絞り込みなしのときはグレーで無効） */}
      <button
        type="button"
        className="ws-excel-filter-clear"
        disabled={!filterActive}
        onClick={() => {
          if (!filterActive) return;
          onClearFilter?.();
        }}
      >
        <span className="ws-excel-filter-clear-icon">
          <FilterOutlined />
          <CloseOutlined className="ws-excel-filter-clear-x" />
        </span>
        「{columnTitle ?? ""}」からフィルターをクリア
      </button>
      <div className="ws-excel-filter-search">
        <Input
          allowClear
          size="small"
          placeholder={searchPlaceholder}
          prefix={<span className="ws-excel-filter-search-icon">🔍</span>}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>
      <div className="ws-excel-filter-list">
        {/* 検索中は「(全選)」を表示しない（検索結果の全項目が既定でチェック済みのため） */}
        {searching ? null : (
          <div className="ws-excel-filter-row">
            <Checkbox
              checked={allChecked}
              onChange={(e) => toggleAll(e.target.checked)}
            >
              すべて選択
            </Checkbox>
          </div>
        )}
        {filteredOptions.map((o) => (
          <div
            key={o.value}
            className="ws-excel-filter-row ws-excel-filter-child"
          >
            <Checkbox
              checked={isValueChecked(o.value)}
              onChange={(e) => toggleOne(o.value, e.target.checked)}
            >
              {o.text}
            </Checkbox>
          </div>
        ))}
        {/* 空白は最下部（検索中は一致したときだけ表示する） */}
        {blankVisible ? (
          <div className="ws-excel-filter-row ws-excel-filter-child">
            <Checkbox
              checked={isBlankChecked}
              onChange={(e) => {
                const on = e.target.checked;
                setChecked((prev) => {
                  const set = new Set(prev);
                  if (on) set.add(BLANK_FILTER);
                  else set.delete(BLANK_FILTER);
                  return set;
                });
                setUncheckedInSearch((prev) => {
                  if (!prev.has(BLANK_FILTER)) return prev;
                  const set = new Set(prev);
                  set.delete(BLANK_FILTER);
                  return set;
                });
              }}
            >
              空白
            </Checkbox>
          </div>
        ) : null}
      </div>
      <div className="ws-excel-filter-actions">
        <Button
          type="primary"
          size="small"
          disabled={!canConfirm}
          onClick={() => onConfirm(effectiveValues)}
        >
          確定
        </Button>
        <Button size="small" onClick={onCancel}>
          キャンセル
        </Button>
      </div>
    </div>
  );
};

/**
 * 要員 × 週 のプロジェクト割当グリッド（週単位・当年 1月〜12月 の 1年度分）
 */
const WorkStatus: React.FC<WorkStatusProps> = ({
  year,
  projects,
  departments,
  defaultDepartments,
  employeeMaster,
  initialWorkStatus,
  loading = false,
  onSave,
  onDirtyChange,
  registerSaveHandler,
}) => {
  // antd のスタイルスコープ（セルの静的マークアップを Select と同じ見た目にするため）
  const { hashId } = theme.useToken();

  // ---- 下書き（保存するまで確定しない編集内容）------------------------
  // 未保存の変更があるか
  // ※初期値は false（＝非活性）。初期表示は「保存済みデータそのもの」なので
  //   未保存の変更は無く、初回描画から「保存」ボタンを活性にしない。
  const [dirty, setDirty] = useState(false);
  // 保存中か（「保存」ボタンに読み込み中の表示を出す）
  const [saving, setSaving] = useState(false);

  // ---- 表示行（要員マスタとは別。行追加・行削除はこの並びだけを変える）----
  // employeeNo が空の行は「社員番号未入力」の空行。
  // 行は所属と有効期間を持ち、年途中の部門異動は 2 行に分けて表現する。
  const [draftRows, setDraftRows] = useState<WorkStatusRow[]>(() =>
    (initialWorkStatus.rows ?? []).map((row, i) => ({
      ...row,
      key: row.key || `r-${i + 1}`,
      departmentId:
        row.departmentId ||
        employeeMaster.get(row.employeeNo)?.departmentId ||
        "",
    })),
  );
  // 行キーの連番（既存キーの最大値から再開する）
  const rowIdRef = useRef(
    (initialWorkStatus.rows ?? []).reduce((max, row) => {
      const n = Number((row.key ?? "").replace(/^r-/, ""));
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 0),
  );

  // 社員番号の入力確定時に取得した要員マスタ（表示用の上書き。社員番号 → 要員）
  // 画面を開いた後に他画面で追加された要員も、その場で氏名・役割を表示できるようにする
  const [fetchedPersonnel, setFetchedPersonnel] = useState<
    Map<string, Personnel>
  >(() => new Map());

  // 未保存の備考（退場予定）。行キー → 入力値（保存時にまとめて要員マスタへ送る）
  // ※備考は要員マスタの行ごとの値のため、異動がある場合は「行」単位で保持する
  const [leavePlanEdits, setLeavePlanEdits] = useState<Record<string, string>>(
    {},
  );

  /** 下書きの行を要員マスタ（氏名・役割・退場予定）と結合した表示用の行 */
  const draftPersonnel: PersonRow[] = useMemo(
    () =>
      draftRows.map((row) => {
        const master = row.employeeNo
          ? (fetchedPersonnel.get(row.employeeNo) ??
            employeeMaster.get(row.employeeNo))
          : undefined;
        // 備考は行（要員マスタの 1 行）ごとの値。
        // 行の値が空（DB 未設定）の場合は空欄として扱い、
        // 異動前後のもう一方の行（要員マスタ）の値へはフォールバックしない。
        // マスタ参照は行に備考の値自体が無い場合（画面で追加した行など）のみ。
        const rowLeavePlan =
          row.leavePlan !== undefined
            ? (row.leavePlan ?? "")
            : (master?.leavePlan ?? "");
        return {
          ...row,
          name: master?.name ?? "",
          role: master?.role ?? "",
          leavePlan: leavePlanEdits[row.key] ?? rowLeavePlan,
        };
      }),
    [draftRows, employeeMaster, fetchedPersonnel, leavePlanEdits],
  );

  // この画面で「行追加」した行のキー。
  // 追加した行はフィルタ条件に一致しなくても、次にフィルタを適用するまで表示する
  // （Excel のオートフィルタと同じく、行の追加・編集では再判定しない）
  const [addedRowKeys, setAddedRowKeys] = useState<Set<string>>(
    () => new Set(),
  );

  // 割当: 要員ID -> (週キー 'YYYY-MM-DD' -> プロジェクトID or null)
  const [assignment, setAssignment] = useState<AssignmentMap>(() => ({
    ...initialWorkStatus.assignment,
  }));

  // ---- 検索条件（部署で表示要員を絞り込む） ----
  // 選択した部署（空 = 全部署）。初期値はログインユーザーの所属部門
  // （「全表示」で全部門に戻せる）
  // ※所属列の列ヘッダーフィルタと連動する
  const [deptFilter, setDeptFilter] = useState<string[]>(
    () => defaultDepartments ?? [],
  );

  // 部署マスタの取得（非同期）完了後に、初期表示の絞り込み（ログインユーザーの所属）を
  // 1 回だけ適用する。マウント時点ではマスタが空のため defaultDepartments が [] になり、
  // 何もしないと全部門が表示されてしまうのを防ぐ。
  const appliedDefaultDeptRef = useRef(false);
  useEffect(() => {
    if (appliedDefaultDeptRef.current) return;
    if (!defaultDepartments || defaultDepartments.length === 0) return;
    appliedDefaultDeptRef.current = true;
    setDeptFilter(defaultDepartments);
  }, [defaultDepartments]);

  // 週列（キー = 週キー 'YYYY-MM-DD'）ごとの「プロジェクト」列フィルタ（空 = 絞り込みなし）
  // ※所属列と同様、Excel のオートフィルタと同じ位置付け（列ごとの条件は AND）
  const [weekProjectFilter, setWeekProjectFilter] = useState<
    Record<string, string[]>
  >({});

  // ---- 複数セル選択 & プロジェクト名のコピー/貼り付け ----
  // 複数セル選択モード（ON の間はクリックでセルを選択できる）
  const [selectMode, setSelectMode] = useState(false);
  // 選択中のセル: セルキー（要員ID|週キー）の集合
  const [selectedCells, setSelectedCells] = useState<Set<string>>(new Set());
  // 矩形選択の基準セル（シフトクリック用）
  const [anchorCell, setAnchorCell] = useState<string | null>(null);
  // コピーしたプロジェクトID（貼り付け元: undefined=未設定 / null=未割当クリア）
  const [clipboard, setClipboard] = useState<string | null | undefined>(
    undefined,
  );
  // 貼り付け時に無償支援を付けるか（コピー元セル / 右クリックの「コピー」に合わせる）
  const [pasteUnpaid, setPasteUnpaid] = useState(false);

  // ---- Ctrl+C / Ctrl+V 用のブロックコピー（既存のボタン貼り付けとは別系統） ----
  // コピー順に並べたセル内容（projectId: null = 未割当 / unpaid: BUFFER か）
  const [blockClipboard, setBlockClipboard] = useState<
    { projectId: string | null; unpaid: boolean }[] | null
  >(null);
  // コピー時の方向（貼り付け方向もこれに従う）
  const blockCopyDirRef = useRef<"horizontal" | "vertical">("horizontal");
  // コピー元の矩形サイズ（矩形コピー時の貼り付けに使う）
  const blockCopyShapeRef = useRef<{ rows: number; cols: number }>({
    rows: 1,
    cols: 1,
  });
  /**
   * 直近のコピー操作の種別。
   *  - "cells": 複数セル選択を Ctrl+C してブロックコピーした
   *  - "text" : 画面上の文字を選択してコピーした（外部からのコピーも含む）
   * 貼り付け時、これが "cells" のときだけブロック貼り付けを行い、
   * テキストのコピー（"text"）はセル貼り付けとして扱わない（何もしない）。
   */
  const clipboardKindRef = useRef<"cells" | "text">("text");

  // ---- 無償支援（契約外・非計費）: 要員ID -> (週キー -> true) ----
  const [unpaid, setUnpaid] = useState<UnpaidMap>(() => ({
    ...initialWorkStatus.unpaid,
  }));

  // 行削除で業務データ（割当・BUFFER）を削除した要員。
  // 保存時にバックエンドへ渡し、DB 側でも当該年度の業務データを削除する
  const [deletedEmployeeNos, setDeletedEmployeeNos] = useState<string[]>([]);

  // 社員番号変更（旧番号 → 新番号）。
  // 保存時にバックエンドへ渡し、旧番号の週次データを UNASSIGN に戻す
  const [renumberedEmployees, setRenumberedEmployees] = useState<
    { from: string; to: string }[]
  >([]);

  // この画面で変更したセル（社員番号|週キー）。
  // 保存時はこのセルのレコードだけを更新する（全年度の一括更新はしない）
  const [changedCells, setChangedCells] = useState<Set<string>>(new Set());
  const markCellChanged = useCallback((employeeNo: string, weekKey: string) => {
    if (!employeeNo) return;
    setChangedCells((prev) => {
      const key = cellKey(employeeNo, weekKey);
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  // 週次割当の版（変更セルの楽観ロックに使う。サーバー取得時に更新する）
  const versionsRef = useRef<VersionMap>(initialWorkStatus.versions ?? {});

  // 保存済みデータ（過去実績の判定基準）。保存後に再取得した initialWorkStatus で更新する
  // ※判定は未保存の下書きではなく保存済みデータで行う（設計 7.4）
  const [savedBaseline, setSavedBaseline] = useState<SavedBaseline>(() => ({
    assignment: initialWorkStatus.assignment,
    unpaid: initialWorkStatus.unpaid,
  }));

  // バックエンドの取得（loadYear）完了後に initialWorkStatus が差し替えられるため、
  // 未編集（!dirty）の間に限って初期値を下書きへ取り込む。
  // ※年度切替時は本コンポーネント自体が作り直されるため、ここは同一画面の初回取得を想定。
  // ※取り込みは、下の「未保存有無（dirty）の再計算」と同じ effect 内で行う
  //   （別々の effect にすると、取り込み直後の再計算が「古い下書き × 新しい保存データ」を
  //     比較してしまい、一瞬だけ未保存ありになるため）。
  const workStatusRef = useRef<WorkStatusData>(initialWorkStatus);

  /**
   * 下書きが保存済みデータ（initialWorkStatus）と同一か。
   *
   * 「保存」ボタンの活性（dirty）は編集操作のフラグではなく、この比較結果から決める。
   *  - 行を追加してそのまま削除した → 元のデータに戻るので未保存なし
   *  - 異動を保存した直後 → 保存内容と保存済みデータが一致するので未保存なし
   * といったケースで、フラグが残って保存ボタンが活性のままになるのを防ぐ。
   */
  const isDraftEqualToSaved = useCallback(
    (
      rows: Pick<
        WorkStatusRow,
        "employeeNo" | "departmentId" | "activeFrom" | "activeTo"
      >[],
      asg: AssignmentMap,
      up: UnpaidMap,
    ): boolean => {
      const savedRows = initialWorkStatus.rows ?? [];
      if (rows.length !== savedRows.length) return false;
      for (let i = 0; i < rows.length; i += 1) {
        const a = rows[i];
        const b = savedRows[i];
        if ((a.employeeNo || "") !== (b.employeeNo || "")) return false;
        // 所属は行の値 → 要員マスタ → 空 の優先順で比較する（初期表示の補完と同じ）
        const aDept =
          a.departmentId ||
          employeeMaster.get(a.employeeNo)?.departmentId ||
          "";
        const bDept =
          b.departmentId ||
          employeeMaster.get(b.employeeNo)?.departmentId ||
          "";
        if (aDept !== bDept) return false;
        if ((a.activeFrom || "") !== (b.activeFrom || "")) return false;
        if ((a.activeTo || "") !== (b.activeTo || "")) return false;
      }
      const normProject = (v?: string | null) => (v && v !== UNASSIGN ? v : "");
      const savedAsg = initialWorkStatus.assignment ?? {};
      for (const emp of new Set([
        ...Object.keys(asg),
        ...Object.keys(savedAsg),
      ])) {
        const a = asg[emp] ?? {};
        const b = savedAsg[emp] ?? {};
        for (const weekKey of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (normProject(a[weekKey]) !== normProject(b[weekKey])) return false;
        }
      }
      const savedUp = initialWorkStatus.unpaid ?? {};
      for (const emp of new Set([
        ...Object.keys(up),
        ...Object.keys(savedUp),
      ])) {
        const a = up[emp] ?? {};
        const b = savedUp[emp] ?? {};
        for (const weekKey of new Set([...Object.keys(a), ...Object.keys(b)])) {
          if (!!a[weekKey] !== !!b[weekKey]) return false;
        }
      }
      return true;
    },
    [initialWorkStatus, employeeMaster],
  );

  /**
   * 保存データ（initialWorkStatus）の下書きへの取り込みと、未保存有無（dirty）の再計算。
   *
   * 「保存」ボタンの活性はこの dirty で決まる。初期表示では
   * ①マウント（保存データ未取得）→ ②バックエンド取得完了（保存データ差し替え）
   * の 2 段階で下書きが作り直されるため、**この 2 つを 1 つの effect にまとめている**。
   *
   * 理由: 取り込みと再計算を別々の effect にすると、取り込みを行ったコミットでは
   *       state の更新がまだ反映されておらず、再計算側は
   *       「古い下書き（0 行）× 新しい保存データ（例: 200 行）」を比較してしまい、
   *       行数不一致 → 一瞬だけ dirty = true（＝保存ボタンが活性）になる。
   *       そのため取り込みを行ったコミットでは再計算をスキップする
   *       （次の render で下書き＝保存データとなり、dirty = false のまま確定する）。
   */
  useEffect(() => {
    // ---- 保存データ → 下書きへ取り込み（未編集のときだけ）----
    if (initialWorkStatus !== workStatusRef.current) {
      workStatusRef.current = initialWorkStatus;
      if (!dirty) {
        setDraftRows(
          (initialWorkStatus.rows ?? []).map((row, i) => ({
            ...row,
            key: row.key || `r-${i + 1}`,
            departmentId:
              row.departmentId ||
              employeeMaster.get(row.employeeNo)?.departmentId ||
              "",
          })),
        );
        setAssignment({ ...initialWorkStatus.assignment });
        setUnpaid({ ...initialWorkStatus.unpaid });
        versionsRef.current = initialWorkStatus.versions ?? {};
        setChangedCells((prev) => (prev.size === 0 ? prev : new Set()));
        setRenumberedEmployees((prev) => (prev.length === 0 ? prev : []));
        setSavedBaseline({
          assignment: initialWorkStatus.assignment,
          unpaid: initialWorkStatus.unpaid,
        });
        // このコミットの下書きはまだ古い値なので、dirty は再計算しない
        // （下書きが更新された次の render で「下書き = 保存データ」として計算される）
        return;
      }
    }

    // ---- 下書きと保存済みデータの差分から未保存有無を更新する ----
    // （備考は行・割当とは別に保持しているため、変更があれば未保存とする）
    const next =
      !isDraftEqualToSaved(draftRows, assignment, unpaid) ||
      Object.keys(leavePlanEdits).length > 0;
    setDirty((prev) => (prev === next ? prev : next));
  }, [
    initialWorkStatus,
    dirty,
    employeeMaster,
    draftRows,
    assignment,
    unpaid,
    leavePlanEdits,
    isDraftEqualToSaved,
  ]);

  // 今週の月曜（過去週の判定基準）。
  const [currentMonday, setCurrentMonday] = useState<string>(() =>
    currentWeekKey(),
  );
  // 現在の年（過年度判定用）。週の切り替えと同じタイマーで更新する
  const [currentYear, setCurrentYear] = useState<number>(() => dayjs().year());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentMonday((prev) => {
        const next = currentWeekKey();
        return next === prev ? prev : next;
      });
      setCurrentYear((prev) => {
        const next = dayjs().year();
        return next === prev ? prev : next;
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // 過年度（現在年より前）は参照のみ
  const pastYear = year < currentYear;

  // ---- セルの右クリックメニュー ----
  // 対象セルと表示位置（画面座標）
  const [cellMenu, setCellMenu] = useState<{
    personId: string;
    weekKey: string;
    x: number;
    y: number;
  } | null>(null);

  // ---- 表示期間（From / To とも任意） ----
  const [rangeFrom, setRangeFrom] = useState<Dayjs | null>(null);
  const [rangeTo, setRangeTo] = useState<Dayjs | null>(null);

  // ---- 所属変更（異動）ダイアログ ----
  // 対象行・新しい所属・適用開始週（月曜キー）
  const [transferRowKey, setTransferRowKey] = useState<string | null>(null);
  const [transferDeptId, setTransferDeptId] = useState<string | undefined>();
  const [transferWeekKey, setTransferWeekKey] = useState<string | undefined>();

  // ---- グリッドの初期表示位置（当月の列を左端に表示する） ----
  // テーブル全体のラッパー（中の横スクロール要素を探して水平スクロールする）
  const tableWrapRef = useRef<HTMLDivElement>(null);
  // 初期スクロールを 1 度だけ実行するためのフラグ
  const didInitScrollRef = useRef(false);

  /**
   * グリッドの横スクロール要素を返す。
   * ※scroll.y を指定しない場合、rc-table は `.ant-table-body` ではなく
   *   `.ant-table-content` を唯一のスクロール領域として描画する。
   *   （scroll.y の有無で構造が変わるため、両方を受け付ける）
   */
  const getScrollEl = useCallback((): HTMLElement | null => {
    const wrap = tableWrapRef.current;
    if (!wrap) return null;
    return wrap.querySelector<HTMLElement>(
      ".ant-table-body, .ant-table-content",
    );
  }, []);

  // ---- ページング（1 ページ PAGE_SIZE 行） ----
  // ※scroll.y を指定しないため、縦方向はページ送りで代替する
  const [tablePage, setTablePage] = useState(1);
  // 行追加後に最終ページ（追加した行）へ移動するためのフラグ
  const gotoLastPageRef = useRef(false);
  // ドラッグ選択中に自動スクロールする方向（px/フレーム。0 = スクロールしない）
  const autoScrollRef = useRef({ dx: 0, dy: 0 });
  // 自動スクロール用の requestAnimationFrame ハンドル（0 = 停止中）
  const autoScrollRafRef = useRef(0);
  // ドラッグ中の最新マウス位置（自動スクロールの各フレームで選択を伸ばすのに使う）
  const pointerRef = useRef({ x: 0, y: 0 });

  // ---- 下書き（表示行・割当・BUFFER）の操作 -------------------------

  /** 新しい行キーを発行する（画面だけの識別子） */
  const nextRowKey = useCallback(() => {
    rowIdRef.current += 1;
    return `r-${rowIdRef.current}`;
  }, []);

  /** 未保存かどうかを親（年度切替・ログアウトの確認）へ通知する */
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  /**
   * 社員番号から要員マスタを検索する（入力確定のたびにマスタを参照する）。
   * 未登録は null を返す。システムエラーは呼び出し側で通知する。
   */
  const lookupPersonnel = useCallback(
    async (employeeNo: string): Promise<Personnel | null> => {
      const res = await fetchPersonnelInfo(employeeNo, year);
      const person: Personnel = {
        employeeNo: res.employeeNo,
        name: res.name ?? "",
        role: res.role ?? "",
        // 応答は部門「名」のため、部門マスタから ID を引く（引けなければ空）
        departmentId:
          departments.find((d) => d.name === res.department)?.departmentId ??
          "",
        leavePlan: res.leavePlan ?? undefined,
      };
      setFetchedPersonnel((prev) => {
        const next = new Map(prev);
        next.set(employeeNo, person);
        return next;
      });
      return person;
    },
    [year, departments],
  );

  /**
   * 社員番号の確定（表示行の employeeNo を差し替える。要員マスタは変更しない）
   * 戻り値: true = 採用 / false = 処理中止
   * （過去実績・重複・マスタ未登録・データありのクリア・異動中のクリア）
   */
  const commitEmployeeNo = useCallback(
    async (rowKey: string, employeeNo: string): Promise<boolean> => {
      const no = employeeNo.trim();
      const current = draftRows.find((r) => r.key === rowKey);
      if (!current) return false;
      // 過年度は参照のみ
      if (pastYear) return false;
      const currentNo = current.employeeNo;

      // 変更なし
      if (no === currentNo) return true;

      // 過去実績・操作日（今週の月曜）より前の割当/BUFFER の有無は DB を参照する
      // チェックのため、保存時にバックエンドで判定する（画面側では重複判定しない）。
      // ※過去実績のある社員は社員番号欄を無効化している（UI 上のガードのみ）。

      // 同じ社員の行（異動の 2 行）はまとめて変更する
      const myRows = currentNo
        ? draftRows.filter((r) => r.employeeNo === currentNo)
        : [current];

      // 社員番号を空にする場合は空行に戻す
      if (no === "") {
        // 異動中の 2 行は空にできない（行削除で対応）
        if (myRows.length > 1) {
          message.error(messageInfo("E_KADOU_108"));
          return false;
        }
        // 業務データ（割当・BUFFER）がある場合は空にできない
        // （下書き・保存済みのどちらかにデータがあれば不可）
        if (
          hasWorkData(currentNo, assignment, unpaid) ||
          hasWorkData(currentNo, savedBaseline.assignment, savedBaseline.unpaid)
        ) {
          message.error(messageInfo("E_KADOU_109"));
          return false;
        }
        setDraftRows((prev) =>
          prev.map((r) =>
            r.key === rowKey
              ? {
                  ...r,
                  employeeNo: "",
                  departmentId: "",
                  employeeNoLocked: undefined,
                  splitFromKey: undefined,
                }
              : r,
          ),
        );
        setDirty(true);
        return true;
      }

      // 要員マスタに存在する社員番号のみ表示できる（マスタは作成・更新しない）
      // 入力確定のたびに要員マスタを検索する（画面を開いた後に他画面で登録された要員も扱える）
      let master: Personnel | null = null;
      try {
        master = await lookupPersonnel(no);
      } catch (e) {
        if (e instanceof PersonnelNotFoundError) {
          master = null;
        } else {
          // DB 異常などのシステムエラーは異常画面へ遷移させる
          if (!notifySystemError(e)) {
            message.error(messageInfo("E_KADOU_110"));
          }
          return false;
        }
      }
      if (!master) {
        message.warning(messageInfo("W_KADOU_046", [no]));
        return false;
      }

      // 重複チェック：同じ社員番号は「有効期間が重ならない場合のみ」許可する
      // （異動の 2 行も含めて、変更後の行すべてで判定する）
      const targetRows = draftRows.filter(
        (r) => r.employeeNo === no && !myRows.some((my) => my.key === r.key),
      );
      const conflict = targetRows.some((target) =>
        myRows.some((my) => periodsOverlap(my, target)),
      );
      if (conflict) {
        message.error(messageInfo("E_KADOU_111", [no]));
        return false;
      }
      // 同一社員の行は 1 年度につき最大 2 行（異動 1 回）
      if (targetRows.length + myRows.length > 2) {
        message.error(messageInfo("E_KADOU_112", [no]));
        return false;
      }

      // 割当・BUFFER を新しい社員番号へ引き継ぐ
      // （新番号の週次データは保存時に全件削除して、旧番号の内容で作り直す）
      setAssignment((prev) => {
        if (!currentNo || !prev[currentNo]) return prev;
        const next = { ...prev };
        next[no] = { ...prev[currentNo] };
        delete next[currentNo];
        return next;
      });
      setUnpaid((prev) => {
        if (!currentNo || !prev[currentNo]) return prev;
        const next = { ...prev };
        next[no] = { ...prev[currentNo] };
        delete next[currentNo];
        return next;
      });
      // 旧番号の当年度データは削除せず、保存時に UNASSIGN へ戻す
      if (currentNo) {
        setRenumberedEmployees((prev) => [
          ...prev.filter((r) => r.from !== currentNo && r.to !== no),
          { from: currentNo, to: no },
        ]);
      }
      // 新番号の週次データは保存時に削除 → 旧番号の内容で再登録する
      setDeletedEmployeeNos((prev) => {
        const next = prev.filter((n) => n !== currentNo);
        return next.includes(no) ? next : [...next, no];
      });
      // 異動で分割されている場合は 2 行まとめて同じ社員番号に変更する
      setDraftRows((prev) =>
        prev.map((r) =>
          myRows.some((my) => my.key === r.key)
            ? {
                ...r,
                employeeNo: no,
                // 社員番号の変更に合わせて所属も要員マスタの内容へ切り替える
                // （氏名・役割・備考は draftPersonnel が新番号のマスタから表示する）
                departmentId: master?.departmentId || r.departmentId || "",
              }
            : r,
        ),
      );
      setDirty(true);
      return true;
    },
    [assignment, unpaid, draftRows, lookupPersonnel, savedBaseline, pastYear],
  );

  /** 退場予定（備考）の変更。保存ボタンで要員マスタへ確定する（行ごとの値） */
  const commitLeavePlan = useCallback(
    (rowKey: string, leavePlan: string) => {
      // 過年度は参照のみ
      if (pastYear) return;
      const row = draftRows.find((r) => r.key === rowKey);
      if (!row?.employeeNo) return;
      const master =
        fetchedPersonnel.get(row.employeeNo) ??
        employeeMaster.get(row.employeeNo);
      // 変更が無ければ未保存状態にしない
      // ※備考は行ごとの値。行の値が空（DB 未設定）の場合は空欄と比較し、
      //   もう一方の行（要員マスタ）の値とは比較しない。
      const currentLeavePlan =
        row.leavePlan !== undefined
          ? (row.leavePlan ?? "")
          : (master?.leavePlan ?? "");
      if (currentLeavePlan === leavePlan) return;
      // 表示用に行単位で保持する（異動前・異動後は別々の備考）
      setLeavePlanEdits((prev) => ({ ...prev, [row.key]: leavePlan }));
    },
    [draftRows, employeeMaster, fetchedPersonnel, pastYear],
  );

  /** 行追加（社員番号未入力の行を表示行に追加する。要員マスタは変更しない） */
  const handleAddRow = useCallback(() => {
    // 過年度は参照のみ
    if (pastYear) return;
    const key = nextRowKey();
    setDraftRows((prev) => [
      ...prev,
      { key, employeeNo: "", departmentId: "" },
    ]);
    // 追加した行は次にフィルタを適用するまでフィルタ条件外でも表示する
    setAddedRowKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    // 追加した行（最終ページの末尾）が見えるよう、最終ページへ移動する
    gotoLastPageRef.current = true;
    setDirty(true);
    message.success(messageInfo("I_KADOU_024"));
  }, [nextRowKey, pastYear]);

  /**
   * 行削除（要員マスタは削除せず、その行の業務データだけを削除する）
   * ・過去実績（保存済みデータ）がある行は削除できない
   * ・異動で分割された行はどちらでも削除でき、残った行が期間を吸収する
   *   （保存済みの異動でも削除でき、保存時に要員マスタの異動を取り消す）
   * ・最後の行を削除した場合は当年度の業務データを全件削除する
   */
  const handleDeleteRow = useCallback(
    (rowKey: string) => {
      const target = draftRows.find((r) => r.key === rowKey);
      if (!target) return;
      // 過年度は参照のみ
      if (pastYear) return;
      // 過去実績（保存済みデータ）がある行は削除できない（削除ボタンを無効化済み）。
      // 要員マスタの存在チェックは保存時にバックエンドで行う（異動と同じ）。
      const employeeNo = target.employeeNo;
      // その社員の最後の行を削除するか（＝再追加時に全週「未割当」で表示する）
      const isLastRowOfEmployee =
        employeeNo !== "" &&
        !draftRows.some((r) => r.key !== rowKey && r.employeeNo === employeeNo);
      // 業務データ（割当・BUFFER）を削除する。要員マスタは削除しない
      // ・異動で分割された行は、有効期間外の週（別の行の期間）の実績を残す
      // ・最後の行を削除した場合は、再追加しても過去の割当が戻らないよう全件削除する
      if (isLastRowOfEmployee) {
        setAssignment((prev) => {
          if (!prev[employeeNo]) return prev;
          const next = { ...prev };
          delete next[employeeNo];
          return next;
        });
        setUnpaid((prev) => {
          if (!prev[employeeNo]) return prev;
          const next = { ...prev };
          delete next[employeeNo];
          return next;
        });
      } else if (employeeNo) {
        // 削除した行の期間にあるセルだけを取り除く
        // （保存時は「当年度の週次データを全件削除 → payload で残りの行を再構築」する）
        setAssignment((prev) => {
          const weeksOfEmployee = prev[employeeNo];
          if (!weeksOfEmployee) return prev;
          const remain: Record<string, string | null> = {};
          Object.keys(weeksOfEmployee).forEach((weekKey) => {
            if (!isWeekActive(target, weekKey)) {
              remain[weekKey] = weeksOfEmployee[weekKey];
            }
          });
          if (
            Object.keys(remain).length === Object.keys(weeksOfEmployee).length
          ) {
            return prev;
          }
          const next = { ...prev };
          if (Object.keys(remain).length === 0) {
            delete next[employeeNo];
          } else {
            next[employeeNo] = remain;
          }
          return next;
        });
        setUnpaid((prev) => {
          const weeksOfEmployee = prev[employeeNo];
          if (!weeksOfEmployee) return prev;
          const remain: Record<string, boolean> = {};
          Object.keys(weeksOfEmployee).forEach((weekKey) => {
            if (!isWeekActive(target, weekKey)) {
              remain[weekKey] = weeksOfEmployee[weekKey];
            }
          });
          if (
            Object.keys(remain).length === Object.keys(weeksOfEmployee).length
          ) {
            return prev;
          }
          const next = { ...prev };
          if (Object.keys(remain).length === 0) {
            delete next[employeeNo];
          } else {
            next[employeeNo] = remain;
          }
          return next;
        });
      }
      // 行削除した社員は「業務データ削除」として保存時に伝える
      // （残りの行がある場合も含める。API は削除 → payload 反映の順で処理する）
      if (employeeNo) {
        setDeletedEmployeeNos((prev) =>
          prev.includes(employeeNo) ? prev : [...prev, employeeNo],
        );
      }
      setDraftRows((prev) => {
        const deleted = prev.find((r) => r.key === rowKey);
        if (!deleted) return prev;
        const next = prev.filter((r) => r.key !== rowKey);
        if (!deleted.employeeNo) return next;
        if (deleted.splitFromKey) {
          // 異動先（分割後の行）を削除 → 異動元が期間を吸収し、異動を取り消す（1行に戻す）
          return next.map((r) =>
            r.key === deleted.splitFromKey
              ? {
                  ...r,
                  activeTo: deleted.activeTo,
                  splitFromKey: undefined,
                  employeeNoLocked: undefined,
                }
              : r,
          );
        }
        const child = next.find((r) => r.splitFromKey === deleted.key);
        if (!child) return next;
        // 異動元（分割前の行）を削除 → 異動先が期間を吸収し、異動を取り消す（1行に戻す）
        return next.map((r) =>
          r.key === child.key
            ? {
                ...r,
                activeFrom: deleted.activeFrom,
                splitFromKey: undefined,
                employeeNoLocked: undefined,
              }
            : r,
        );
      });
      // 追加行の表示継続対象からも外す
      setAddedRowKeys((prev) => {
        if (!prev.has(rowKey)) return prev;
        const next = new Set(prev);
        next.delete(rowKey);
        return next;
      });
      setDirty(true);
      message.success(
        messageInfo(isLastRowOfEmployee ? "I_KADOU_025" : "I_KADOU_026"),
      );
    },
    [draftRows, pastYear],
  );

  /** 保存（下書きを確定して親へ渡す。要員マスタは含めない） */
  const handleSave = useCallback(() => {
    // 過年度は参照のみ
    if (pastYear) {
      message.error(messageInfo("E_KADOU_113"));
      return;
    }
    // 社員番号が空の行があると保存できない（マスタ未登録の行は表示できない）
    if (draftRows.some((r) => r.employeeNo === "")) {
      message.error(messageInfo("E_KADOU_114"));
      return;
    }

    // 画面で変更したセルだけを更新対象にする（全年度の一括更新はしない）
    const changed = Array.from(changedCells).flatMap((key) => {
      const { rowKey: employeeNo, weekKey } = parseCellKey(key);
      // 全行削除した社員は週次データごと削除するため、セル更新は送らない
      if (!employeeNo || deletedEmployeeNos.includes(employeeNo)) return [];
      return [
        {
          employeeNo,
          weekKey,
          projectId: assignment[employeeNo]?.[weekKey] ?? null,
          isUnpaid: unpaid[employeeNo]?.[weekKey] === true,
          // 更新前の版（新規セルは null = バージョン確認なし）
          version: versionsRef.current[employeeNo]?.[weekKey] ?? null,
        },
      ];
    });
    // 異動で変更した要員の現在所属（保存成功時に要員マスタへ反映する）
    // 2 行に分かれている社員の、新しい所属（後段の行）を送る
    // （未保存の異動では現在所属を変更しないため、保存時にだけ送る）
    const departmentUpdates: { employeeNo: string; departmentId: string }[] =
      [];
    const rowsByEmployee = new Map<string, WorkStatusRow[]>();
    draftRows.forEach((r) => {
      if (!r.employeeNo) return;
      const list = rowsByEmployee.get(r.employeeNo) ?? [];
      list.push(r);
      rowsByEmployee.set(r.employeeNo, list);
    });
    rowsByEmployee.forEach((rows, employeeNo) => {
      if (rows.length < 2) return;
      const latest = [...rows].sort((a, b) =>
        (a.activeFrom ?? "").localeCompare(b.activeFrom ?? ""),
      )[rows.length - 1];
      const masterDepartment = employeeMaster.get(employeeNo)?.departmentId;
      if (latest.departmentId && latest.departmentId !== masterDepartment) {
        departmentUpdates.push({
          employeeNo,
          departmentId: latest.departmentId,
        });
      }
    });

    // 行削除した社員について、画面を開いた時点の要員マスタ行
    // （年度 + 社員番号 + 所属 + 異動フラグ + 異動日）を送る。
    // 保存時に DB と突き合わせ、1 行でも欠けていれば削除失敗にする（異動と同じ扱い）
    const deletedBaselines = deletedEmployeeNos
      .map((employeeNo) => {
        const seen = new Set<string>();
        const rows = (initialWorkStatus.rows ?? [])
          .filter(
            (r) =>
              r.employeeNo === employeeNo &&
              (r.transferFlag === "0" || r.transferFlag === "1"),
          )
          .map((r) => ({
            departmentId: r.departmentId ?? "",
            idouFlag: r.transferFlag ?? "0",
            idoubi:
              r.transferFlag === "1" && r.activeFrom
                ? r.activeFrom.replace(/-/g, "")
                : "",
          }))
          .filter((b) => {
            const k = `${b.departmentId}|${b.idouFlag}|${b.idoubi}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        return { employeeNo, rows };
      })
      .filter((b) => b.rows.length > 0);

    const saveResult = onSave({
      // 行は「社員番号・所属・有効期間」を持つ（年途中の部門異動は2行）
      rows: draftRows.map((r) => ({
        ...r,
        departmentId:
          r.departmentId ||
          employeeMaster.get(r.employeeNo)?.departmentId ||
          "",
        // 未保存の備考があれば行の値として持たせる（保存後の再描画用）
        leavePlan: leavePlanEdits[r.key] ?? r.leavePlan,
      })),
      assignment,
      unpaid,
      // 行削除で業務データを消した要員（DB 側でも当該年度の分を削除する）
      deletedEmployeeNos,
      // 画面を開いた時点の要員マスタ行（保存時に DB と突き合わせる）
      deletedBaselines,
      // 画面で変更したセルだけを version + 1 で更新する
      changedCells: changed,
      // 異動で変更した要員の現在所属（保存成功時に要員マスタへ反映する）
      departmentUpdates,
      // 社員番号変更（旧番号の週次データを UNASSIGN に戻す）
      renumbers: renumberedEmployees,
      // 備考（退場予定）の変更（要員マスタの行へ反映する）
      leavePlans: Object.entries(leavePlanEdits)
        .map(([rowKey, leavePlan]) => {
          const row = draftRows.find((r) => r.key === rowKey);
          if (!row?.employeeNo) return null;
          return {
            employeeNo: row.employeeNo,
            departmentId:
              row.departmentId ||
              employeeMaster.get(row.employeeNo)?.departmentId ||
              "",
            leavePlan,
          };
        })
        .filter((lp): lp is NonNullable<typeof lp> => lp !== null),
    });
    // 保存中は「保存」ボタンに読み込み中の表示を出す（親が Promise を返した場合）
    if (saveResult instanceof Promise) {
      setSaving(true);
      saveResult
        // エラー時のメッセージ表示は親が行う
        .catch(() => undefined)
        .finally(() => setSaving(false));
    }
    // 保存したセルの版を +1 しておく（再取得が完了するまでの楽観ロック用）
    if (changed.length > 0) {
      const nextVersions: VersionMap = { ...versionsRef.current };
      changed.forEach((c) => {
        nextVersions[c.employeeNo] = {
          ...(nextVersions[c.employeeNo] ?? {}),
          // 版なし（新規セル）は INSERT(1) → UPDATE(2) の 2 になる
          [c.weekKey]:
            c.version === null || c.version === undefined ? 2 : c.version + 1,
        };
      });
      versionsRef.current = nextVersions;
    }
    // 過去実績の判定基準はここでは更新しない。
    // 保存後に親が最新データを再取得し、その initialWorkStatus（＝保存済みデータ）で
    // 判定基準を更新する（保存失敗時は旧データのまま戻る）。
    // 保存済みの削除情報・変更セルはクリアする（次回の保存で再送しない）
    setDeletedEmployeeNos((prev) => (prev.length === 0 ? prev : []));
    setRenumberedEmployees((prev) => (prev.length === 0 ? prev : []));
    setChangedCells((prev) => (prev.size === 0 ? prev : new Set()));
    // 保存済みの備考はクリアする（次回の保存で再送しない）
    setLeavePlanEdits((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    // ※保存では追加行の表示を解除しない（次にフィルタを適用したときに解除する）
    setDirty(false);
  }, [
    draftRows,
    assignment,
    unpaid,
    deletedEmployeeNos,
    renumberedEmployees,
    changedCells,
    leavePlanEdits,
    onSave,
    employeeMaster,
    pastYear,
    initialWorkStatus.rows,
  ]);

  /** 未保存確認ダイアログから呼べるように「保存」処理を登録する */
  useEffect(() => {
    registerSaveHandler(handleSave);
    return () => registerSaveHandler(null);
  }, [registerSaveHandler, handleSave]);

  /**
   * フィルタの「OK」を押した時点で、追加行の表示継続を解除する。
   *
   * antd の Table は「フィルタ条件が変わらない OK」では onChange を発火しない
   * （FilterDropdown の internalTriggerFilter が同一条件をスキップするため）。
   * Excel と同じく「OK = フィルタの再適用」としたいので、OK ボタンのクリックを直接検知する。
   * ※列フィルタ付きのテーブルはこの画面だけなので、document 全体で監視しても誤検知しない。
   */
  useEffect(() => {
    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.closest(".ant-table-filter-dropdown-btns .ant-btn-primary")) {
        return;
      }
      setAddedRowKeys((prev) => (prev.size === 0 ? prev : new Set()));
    };
    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, []);

  // プロジェクトの選択肢と参照マップ（メニューの「プロジェクト管理」で増える）
  // ※セルには「略称」を表示する（省略された場合はホバーで完全な略称を表示する）
  const projectOptions = useMemo(
    () =>
      projects.map((p) => ({
        value: p.projectId,
        label: p.abbr || p.name,
        title: p.abbr || p.name,
      })),
    [projects],
  );
  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.projectId, p])),
    [projects],
  );

  /** 「内・退職」プロジェクトのID（顧客 = 内 かつ 案件名 = 退職） */
  const leaveProjectKey = useMemo(
    () =>
      projects.find(
        (p) =>
          (p.customer ?? "").trim() === LEAVE_CUSTOMER &&
          (p.caseName ?? "").trim() === LEAVE_CASE_NAME,
      )?.projectId,
    [projects],
  );

  // 所属列の列ヘッダーフィルタ項目は filterOptions.dept で「実際に存在する部門」のみを生成する

  // 対象年度（1月1日を含む週 〜 12月31日を含む週）の全週列
  const allWeeks: WeekCol[] = useMemo(() => buildYearWeeks(year), [year]);

  /** 所属変更（異動）ダイアログを開く */
  const openTransfer = useCallback(
    (rowKey: string) => {
      // 過年度は参照のみ
      if (pastYear) return;
      const row = draftRows.find((r) => r.key === rowKey);
      if (!row?.employeeNo) {
        message.warning(messageInfo("W_KADOU_047"));
        return;
      }
      // 同一社員は 1 年度につき 1 回まで（すでに 2 行なら異動できない）
      if (
        draftRows.filter((r) => r.employeeNo === row.employeeNo).length >= 2
      ) {
        message.error(messageInfo("E_KADOU_115"));
        return;
      }
      const firstWeek = row.activeFrom ?? allWeeks[0]?.key ?? "";
      // 開始週の候補 = 行の有効期間内かつ「行の初週より後」かつ「今週以降」
      const candidates = allWeeks.filter(
        (w) =>
          isWeekActive(row, w.key) &&
          w.key > firstWeek &&
          w.key >= currentMonday,
      );
      if (candidates.length === 0) {
        message.warning(messageInfo("W_KADOU_048"));
        return;
      }
      const initial =
        candidates.find((w) => w.key === currentMonday) ??
        candidates[candidates.length - 1];
      setTransferRowKey(rowKey);
      setTransferDeptId(undefined);
      setTransferWeekKey(initial.key);
    },
    [draftRows, allWeeks, currentMonday, pastYear],
  );

  /** 所属変更（異動）を確定する（画面だけ反映し、保存時に要員マスタへ反映する） */
  const handleTransfer = useCallback(() => {
    if (!transferRowKey) return;
    const row = draftRows.find((r) => r.key === transferRowKey);
    if (!row) return;
    // 同一社員は 1 年度につき 1 回まで
    if (draftRows.filter((r) => r.employeeNo === row.employeeNo).length >= 2) {
      message.error(messageInfo("E_KADOU_115"));
      return;
    }
    if (!transferDeptId) {
      message.error(messageInfo("E_KADOU_116"));
      return;
    }
    if (!transferWeekKey) {
      message.error(messageInfo("E_KADOU_117"));
      return;
    }
    const firstWeek = row.activeFrom ?? allWeeks[0]?.key ?? "";
    if (transferWeekKey <= firstWeek) {
      message.error(messageInfo("E_KADOU_118"));
      return;
    }
    if (row.activeTo && transferWeekKey > row.activeTo) {
      message.error(messageInfo("E_KADOU_119"));
      return;
    }
    // 適用開始週は今週の月曜以降のみ（過去週には異動できない）
    if (transferWeekKey < currentMonday) {
      message.error(messageInfo("E_KADOU_120"));
      return;
    }
    const prevWeekKey = dayjs(transferWeekKey)
      .subtract(7, "day")
      .format("YYYY-MM-DD");
    const newKey = nextRowKey();
    const deptName = departmentLabelOf(departments, transferDeptId);
    setDraftRows((prev) => {
      const index = prev.findIndex((r) => r.key === transferRowKey);
      if (index < 0) return prev;
      const oldRow = prev[index];
      const next = [...prev];
      // 旧所属の行は開始週の前週まで（異動フラグ 0 = 異動前）
      next[index] = {
        ...oldRow,
        activeTo: prevWeekKey,
        employeeNoLocked: true,
        transferFlag: "0",
      };
      // 新所属の行を旧行の直後に追加（開始週から。異動フラグ 1 = 異動後）
      next.splice(index + 1, 0, {
        key: newKey,
        employeeNo: oldRow.employeeNo,
        departmentId: transferDeptId,
        activeFrom: transferWeekKey,
        activeTo: oldRow.activeTo,
        employeeNoLocked: true,
        splitFromKey: oldRow.key,
        transferFlag: "1",
      });
      return next;
    });
    setTransferRowKey(null);
    setDirty(true);
    message.success(
      messageInfo("I_KADOU_027", [
        row.employeeNo,
        deptName,
        dayjs(transferWeekKey).format("YYYY/M/D"),
      ]),
    );
  }, [
    transferRowKey,
    transferDeptId,
    transferWeekKey,
    draftRows,
    allWeeks,
    nextRowKey,
    departments,
    currentMonday,
  ]);

  /** 所属変更ダイアログの対象行 */
  const transferRow = transferRowKey
    ? draftRows.find((r) => r.key === transferRowKey)
    : undefined;

  /** 所属変更の開始週候補 */
  const transferWeekOptions = useMemo(() => {
    if (!transferRow) return [];
    const firstWeek = transferRow.activeFrom ?? allWeeks[0]?.key ?? "";
    return allWeeks
      .filter(
        (w) =>
          isWeekActive(transferRow, w.key) &&
          w.key > firstWeek &&
          w.key >= currentMonday,
      )
      .map((w) => ({
        value: w.key,
        label: `${w.monday.format("YYYY/M/D")} 〜 ${w.sunday.format("M/D")}`,
      }));
  }, [transferRow, allWeeks, currentMonday]);

  // 表示期間（From / To）で絞り込んだ週列（From / To とも未指定なら全週）
  const weeks: WeekCol[] = useMemo(() => {
    if (!rangeFrom && !rangeTo) return allWeeks;
    return allWeeks.filter((w) => {
      // 週（月〜日）が指定期間と重なるものだけを表示する
      if (rangeFrom && w.sunday.isBefore(rangeFrom, "day")) return false;
      if (rangeTo && w.monday.isAfter(rangeTo, "day")) return false;
      return true;
    });
  }, [allWeeks, rangeFrom, rangeTo]);

  // 週列を月ごとにグループ化（ヘッダー2段組み / 当年 1月 〜 12月）
  const monthGroups: MonthGroup[] = useMemo(() => {
    const map = new Map<
      string,
      { key: string; order: number; label: string; weeks: WeekCol[] }
    >();
    weeks.forEach((w) => {
      // 週列は「開始日（月曜日）」の属する月へ分類する
      const monday = w.monday;
      const ym = { year: monday.year(), month: monday.month() };
      const key = `${ym.year}-${ym.month}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          order: ym.year * 12 + ym.month,
          // 年をまたぐ月（前年12月・翌年1月）は「YYYY年M月」と表示して日付の誤解を防ぐ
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
   * 列ヘッダーフィルタの候補（Excel のオートフィルタと同じ级联）。
   * 他の列の条件は適用し、本列自身の条件は除外して候補を作る。
   */
  const filterOptions = useMemo(() => {
    const visibleWeekKeys = new Set(weeks.map((w) => w.key));
    const activeWeekFilters = Object.entries(weekProjectFilter).filter(
      ([k, v]) => v.length > 0 && visibleWeekKeys.has(k),
    );
    /** 指定の週列だけを除外して、他の列の条件を満たす要員を返す */
    const rowsExcept = (exceptWeekKey: string | null, withDept: boolean) =>
      draftPersonnel.filter((p) => {
        if (withDept && deptFilter.length > 0) {
          const wantBlank = deptFilter.includes(BLANK_FILTER);
          const wantValues = deptFilter.filter(
            (v) => v !== BLANK_FILTER && v !== NONE_FILTER,
          );
          if (deptFilter.includes(NONE_FILTER)) return false;
          const ok = p.departmentId
            ? wantValues.includes(p.departmentId)
            : wantBlank;
          if (!ok) return false;
        }
        const cell = assignment[p.employeeNo] ?? {};
        return activeWeekFilters.every(([k, wanted]) => {
          if (k === exceptWeekKey) return true;
          if (wanted.includes(NONE_FILTER)) return false;
          const pid = cell[k];
          if (!pid) return wanted.includes(BLANK_FILTER);
          return wanted.includes(pid);
        });
      });

    /** その週に実在するプロジェクトを候補にする */
    const weekOptions = (weekKey: string, rows: PersonRow[]) => {
      const used = new Set<string>();
      rows.forEach((p) => {
        const pid = assignment[p.employeeNo]?.[weekKey];
        if (pid) used.add(pid);
      });
      return projects
        .filter((p) => used.has(p.projectId))
        .map((p) => ({ text: p.abbr || p.name, value: p.projectId }));
    };

    // 週列: 所属条件と他の週条件を反映（自分の週条件は除外）
    const week: Record<string, { text: string; value: string }[]> = {};
    weeks.forEach((w) => {
      week[w.key] = weekOptions(w.key, rowsExcept(w.key, true));
    });

    // 所属列: 週条件のみ反映（所属自身の条件は除外）
    const deptUsed = new Set(
      rowsExcept(null, false).map((p) => p.departmentId),
    );
    const dept = departments
      .filter((d) => deptUsed.has(d.departmentId))
      .map((d) => ({
        text: departmentLabelOf(departments, d.departmentId),
        value: d.departmentId,
      }));

    return { dept, week };
  }, [
    weeks,
    draftPersonnel,
    departments,
    projects,
    assignment,
    deptFilter,
    weekProjectFilter,
  ]);

  /**
   * 実際に表へ表示する要員。
   *  - 所属列の列ヘッダーフィルタ（部署）で絞り込み（未選択 = 全部署）
   *  - 週列の列ヘッダーフィルタ（プロジェクト名）で絞り込み
   *  - 空行（社員番号未入力）と「行追加」した行は、次にフィルタを適用するまで
   *    絞り込みの対象外（Excel のオートフィルタと同じ）
   *  ※Excel のオートフィルタと同じく、列ごとの条件は AND で結合する（1 列内は OR）
   */
  const visiblePersonnel = useMemo(() => {
    /** フィルタ条件に関係なく表示する行か（空行 / この画面で行追加した行） */
    const isAlwaysVisible = (p: PersonRow) =>
      p.employeeNo === "" || addedRowKeys.has(p.key);

    /**
     * 明細部の並び順: 社員番号 → 異動フラグ（0 = 異動前 → 1 = 異動後）。
     * 異動で 2 行ある社員は社員番号でまとまり、その中で異動前の行が先に並ぶ。
     * 社員番号が未入力の行（空行）は末尾に置く。
     */
    const sortRows = (list: PersonRow[]) =>
      [...list].sort((a, b) => {
        if (a.employeeNo !== b.employeeNo) {
          if (!a.employeeNo) return 1;
          if (!b.employeeNo) return -1;
          return a.employeeNo.localeCompare(b.employeeNo, "ja", {
            numeric: true,
          });
        }
        const aFlag = a.transferFlag ?? "0";
        const bFlag = b.transferFlag ?? "0";
        if (aFlag !== bFlag) return aFlag.localeCompare(bFlag);
        // 同じ異動フラグ内は有効開始週（未指定 = 年度初め）→ 所属の順
        const aFrom = a.activeFrom ?? "";
        const bFrom = b.activeFrom ?? "";
        if (aFrom !== bFrom) return aFrom.localeCompare(bFrom);
        return a.departmentId.localeCompare(b.departmentId, "ja", {
          numeric: true,
        });
      });

    /** 部署条件（BLANK=空の部署 / NONE=1 つも選ばない） */
    const hasDeptFilter = deptFilter.length > 0;
    const deptNone = deptFilter.includes(NONE_FILTER);
    const deptBlank = deptFilter.includes(BLANK_FILTER);
    const deptValues = deptFilter.filter(
      (v) => v !== BLANK_FILTER && v !== NONE_FILTER,
    );
    const matchDept = (p: PersonRow): boolean => {
      if (!hasDeptFilter) return true;
      if (deptNone) return false; // 全解除 = 0 行
      if (!p.departmentId && deptBlank) return true; // 空の部署
      return !!p.departmentId && deptValues.includes(p.departmentId);
    };

    const rows = hasDeptFilter
      ? draftPersonnel.filter((p) => isAlwaysVisible(p) || matchDept(p))
      : draftPersonnel;

    // プロジェクトが選択されている週列（表示中の週のみを対象にする）
    const activeWeeks = weeks.filter(
      (w) => (weekProjectFilter[w.key]?.length ?? 0) > 0,
    );
    if (activeWeeks.length === 0) return sortRows(rows);

    return sortRows(
      rows.filter((p) => {
        if (isAlwaysVisible(p)) return true;
        const cell = assignment[p.employeeNo] ?? {};
        // すべての週列の条件を満たす行だけを表示する（AND）
        return activeWeeks.every((w) => {
          const wanted = weekProjectFilter[w.key] ?? [];
          // 全解除（NONE）= この条件を満たす行は無い
          if (wanted.includes(NONE_FILTER)) return false;
          const wantBlank = wanted.includes(BLANK_FILTER);
          const wantValues = wanted.filter(
            (v) => v !== BLANK_FILTER && v !== NONE_FILTER,
          );
          const pid = cell[w.key];
          // 空白（未割当）を選んでいて、その列が空なら一致
          if (!pid && wantBlank) return true;
          // その週が行の有効期間外なら、その行は条件を満たさない
          if (!isWeekActive(p, w.key)) return false;
          return !!pid && wantValues.includes(pid);
        });
      }),
    );
  }, [
    deptFilter,
    draftPersonnel,
    weeks,
    weekProjectFilter,
    assignment,
    addedRowKeys,
  ]);

  /**
   * 初期表示: 左固定列のすぐ右に「当年は当月、それ以外の年度は第 1 週」が並ぶ位置まで
   * 水平スクロールする。
   * ※マウント直後の 1 回だけ実行する（以降の操作では位置を保持する）。
   */
  useEffect(() => {
    if (didInitScrollRef.current) return;
    if (monthGroups.length === 0) return;
    // 当年だけ「当月」を左端にする（それ以外の年度は第 1 週のまま）
    let weeksBefore = 0;
    if (year === dayjs().year()) {
      const currentMonthKey = `${year}-${dayjs().month()}`;
      for (const g of monthGroups) {
        if (g.key === currentMonthKey) break;
        weeksBefore += g.weeks.length;
      }
    }
    didInitScrollRef.current = true;
    // レイアウト確定後にスクロールする（フレームを 2 回待つ）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const body = getScrollEl();
        if (!body) return;
        const target = weeksBefore * WEEK_COL_WIDTH;
        const max = Math.max(0, body.scrollWidth - body.clientWidth);
        body.scrollLeft = Math.min(target, max);
      });
    });
  }, [monthGroups, year, getScrollEl]);

  /** 1セルの「無償支援（契約外・非計費）」フラグを解除する */
  const clearUnpaidAt = useCallback(
    (personId: string, weekKey: string) => {
      if (!personId) return;
      markCellChanged(personId, weekKey);
      setUnpaid((prev) => {
        if (!prev[personId]?.[weekKey]) return prev;
        const cell = { ...prev[personId] };
        delete cell[weekKey];
        return { ...prev, [personId]: cell };
      });
      setDirty(true);
    },
    [markCellChanged],
  );

  /** 1セルの「無償支援（契約外・非計費）」フラグを設定/解除する */
  const setUnpaidAt = useCallback(
    (personId: string, weekKey: string, on: boolean) => {
      if (!personId) return;
      markCellChanged(personId, weekKey);
      setUnpaid((prev) => {
        const cell = { ...(prev[personId] ?? {}) };
        if (on) cell[weekKey] = true;
        else delete cell[weekKey];
        return { ...prev, [personId]: cell };
      });
      setDirty(true);
    },
    [markCellChanged],
  );

  /** セルが「無償支援（契約外・非計費）」か */
  const isUnpaidAt = useCallback(
    (personId: string, weekKey: string) =>
      !!personId && !!unpaid[personId]?.[weekKey],
    [unpaid],
  );

  /** 1セル（要員×週）の割当を更新（クリア時は削除）
   *  ※プロジェクトを変更したため「無償支援」は自動解除する */
  const setAssignmentAt = useCallback(
    (personId: string, weekKey: string, projectId: string | null) => {
      if (!personId) return;
      setAssignment((prev) => {
        const cell = { ...(prev[personId] ?? {}) };
        if (projectId === null) {
          delete cell[weekKey];
        } else {
          cell[weekKey] = projectId;
        }
        return { ...prev, [personId]: cell };
      });
      clearUnpaidAt(personId, weekKey);
      setDirty(true);
    },
    [clearUnpaidAt],
  );

  /**
   * 週セルのプロジェクト変更。
   * 「内・退職」を選んだ場合は、その週から 12月31日（年末）を含む週まで
   * まとめて「内・退職」に設定する（表示範囲外の週も保持する）
   */
  const handleChangeCellProject = useCallback(
    (personId: string, weekKey: string, projectId?: string) => {
      if (!personId) return;
      // 過去週は変更できない（念のためのガード）
      if (isPastWeek(weekKey, currentMonday)) {
        message.warning(messageInfo("W_KADOU_049"));
        return;
      }
      const from = weeks.findIndex((w) => w.key === weekKey);
      if (projectId && projectId === leaveProjectKey && from >= 0) {
        // 選択した週 〜 年度の 12月31日を含む週 までを一括設定
        // ※年末は「表示中の年度」で決める（週の月曜の日暦年だと跨ぎ週で誤る）
        const startMonday = weeks[from].monday;
        const yearEndMonday = yearEndMondayOf(year);
        const keys = buildWeekKeys(startMonday, yearEndMonday);
        setAssignment((prev) => {
          const cell = { ...(prev[personId] ?? {}) };
          keys.forEach((k) => {
            cell[k] = projectId;
          });
          return { ...prev, [personId]: cell };
        });
        // プロジェクトを変更したため、対象週の「無償支援」は自動解除する
        keys.forEach((k) => clearUnpaidAt(personId, k));
        setDirty(true);
        return;
      }
      setAssignmentAt(personId, weekKey, projectId ?? null);
    },
    [
      leaveProjectKey,
      setAssignmentAt,
      weeks,
      clearUnpaidAt,
      currentMonday,
      year,
    ],
  );

  /** 「内・退職」が設定されている行（該当行をグレー表示する） */
  const leaveRowKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!leaveProjectKey) return keys;
    // 異動で 2 行に分かれている社員は、どちらかの行に「内・退職」が入っていれば
    // 2 行ともグレー表示する（社員単位で判定する）
    const leaveEmployees = new Set<string>();
    draftPersonnel.forEach((p) => {
      if (!p.employeeNo) return;
      const cells = assignment[p.employeeNo];
      if (!cells) return;
      if (allWeeks.some((w) => cells[w.key] === leaveProjectKey)) {
        leaveEmployees.add(p.employeeNo);
      }
    });
    draftPersonnel.forEach((p) => {
      if (p.employeeNo && leaveEmployees.has(p.employeeNo)) keys.add(p.key);
    });
    return keys;
  }, [assignment, allWeeks, draftPersonnel, leaveProjectKey]);

  /** 週ごとの割当人数（表示中要員のみ） */
  const weeklyAssignedCounts: number[] = useMemo(
    () =>
      weeks.map((w) =>
        visiblePersonnel.reduce(
          (c, p) =>
            c +
            (isWeekActive(p, w.key) && assignment[p.employeeNo]?.[w.key]
              ? 1
              : 0),
          0,
        ),
      ),
    [weeks, visiblePersonnel, assignment],
  );

  /** 表示範囲（前月・当月・翌月）の割当延べ（人週） */
  const rangeTotalAssignments = useMemo(
    () => weeklyAssignedCounts.reduce((a, b) => a + b, 0),
    [weeklyAssignedCounts],
  );

  /** コピー/貼り付け 用のプロジェクト選択肢（未割当クリア付き） */
  const clipboardOptions = useMemo(
    () => [
      ...projects.map((p) => ({ value: p.projectId, label: p.abbr || p.name })),
      { value: CLEAR_VALUE, label: CLEAR_OPTION_LABEL },
    ],
    [projects],
  );

  /** 行キー → 表示順 / 週キー → 列順（Shift+クリック矩形選択用） */
  const rowIndexByKey = useMemo(
    () => new Map(visiblePersonnel.map((p, i) => [p.key, i])),
    [visiblePersonnel],
  );
  // 行キー → 社員番号（選択セルの割当更新用）
  const employeeNoByRowKey = useMemo(
    () => new Map(draftPersonnel.map((p) => [p.key, p.employeeNo])),
    [draftPersonnel],
  );
  const weekIndexByKey = useMemo(
    () => new Map(weeks.map((w, i) => [w.key, i])),
    [weeks],
  );

  /** 2つのセル間を矩形範囲として含めて選択する（from 〜 to を含む） */
  const buildRange = useCallback(
    (fromKey: string, toKey: string): Set<string> | null => {
      const a = parseCellKey(fromKey);
      const b = parseCellKey(toKey);
      const r0 = rowIndexByKey.get(a.rowKey);
      const c0 = weekIndexByKey.get(a.weekKey);
      const r1 = rowIndexByKey.get(b.rowKey);
      const c1 = weekIndexByKey.get(b.weekKey);
      if (
        r0 === undefined ||
        c0 === undefined ||
        r1 === undefined ||
        c1 === undefined
      ) {
        return null;
      }
      const next = new Set<string>();
      for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r += 1) {
        const row = visiblePersonnel[r];
        if (!row.employeeNo) continue;
        for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c += 1) {
          const weekKey = weeks[c].key;
          // 行の有効期間外・過去週のセルは選択しない
          if (!isWeekActive(row, weekKey)) continue;
          if (isPastWeek(weekKey, currentMonday)) continue;
          next.add(cellKey(row.key, weekKey));
        }
      }
      return next;
    },
    [rowIndexByKey, weekIndexByKey, visiblePersonnel, weeks, currentMonday],
  );

  // ---- ドラッグで矩形選択（mousedown → 他セルへ mouseenter） ----
  // 押下したセル（ドラッグ/クリックの起点）
  const dragStartRef = useRef<string | null>(null);
  // 押下中に別セルへ移動したか（移動しなければ「クリック=1セルON/OFF」）
  const dragMovedRef = useRef(false);
  /**
   * ドラッグ開始時点の選択（Ctrl+ドラッグ時の「追加矩形」の合算元）。
   * 空なら通常ドラッグ（矩形に置き換え）。Ctrl 押下でドラッグした場合のみ中身が入る。
   */
  const selectionSnapshotRef = useRef<Set<string>>(new Set());
  /**
   * ドラッグ矩形の固定起点。
   * - 通常 / Ctrl ドラッグ: 押下したセル
   * - Shift ドラッグ: 直前のアンカー（最後にクリックしたセル）
   * dragEnter は「この起点 → 現在セル」の矩形を作る。
   */
  const dragAnchorRef = useRef<string | null>(null);
  /**
   * Shift 選択のベース（Ctrl で追加選択した「散選セル」の集合）。
   * Excel と同じく、Shift+クリック / Shift+ドラッグは
   *   「このベース ∪ 矩形(アンカー → 現在セル)」を毎回作り直す（累積しない）。
   *
   * 重要: 通常の矩形選択（拖選）で作られた矩形は Base に含めない。
   *   Shift は「アンカー → 現在セル」の矩形に完全に置き換える（Excel と同じ）。
   *   前回の矩形が残ってしまうと、あたかも結束セルがアンカーになったように見える。
   */
  const shiftBaseRef = useRef<Set<string> | null>(null);
  /**
   * Ctrl で追加選択した散選セル。「矩形選択ではない」セルのみを保持する。
   * Shift 操作時はこの集合 ∪ 矩形(アンカー→現在) を選択とする。
   */
  const ctrlExtraRef = useRef<Set<string>>(new Set());
  /**
   * Shift 操作時に「追加される元の選択」。Ctrl+クリック時点の全選択（矩形含む）を保存する。
   * Excel と同じく「元の矩形」＋「アンカー→現在の矩形」の合算にするために必要。
   */
  const shiftPrevSelectionRef = useRef<Set<string>>(new Set());
  /** 現在の選択集合の同期コピー（useCallback の閉包問題とドラッグ中の最新値参照用） */
  const selectedCellsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    selectedCellsRef.current = selectedCells;
  }, [selectedCells]);

  /**
   * 複数セル選択モード中のマウスダウン。
   * - 通常: クリック = このセルだけに置き換え（1 セル選択）。ドラッグすると矩形選択
   * - Ctrl/Cmd: 既存の選択に追加（単一セル toggle）。ドラッグすると追加で矩形選択
   * - Shift: 直前のアンカーからの矩形を既存の選択に追加（Ctrl で選んだセルは保持）
   */
  const handleCellMouseDown = useCallback(
    (rowKey: string, weekKey: string, shift: boolean, ctrl: boolean) => {
      // 過去週は選択・編集できない
      if (isPastWeek(weekKey, currentMonday)) return;
      // 单元格を選択する操作なので、ブラウザの文字選択は解除する（テキスト/セルは排他）
      window.getSelection?.()?.removeAllRanges();
      const key = cellKey(rowKey, weekKey);
      if (shift) {
        // Shift: 「元の選択 ∪ アンカー→現在セル の矩形」に置き換える（Excel と同じ）
        //  - アンカー = 最後に 通常クリック / Ctrl+クリック したセル（無ければこのセル）
        //  - 元の選択 = Ctrl+クリックした時点の全選択（矩形含む）
        //  - Shift 操作ではアンカーを更新しない
        const anchor = anchorCell ?? key;
        if (!shiftBaseRef.current) {
          // 1 回目: Base = Ctrl 時点の全選択 + Ctrl 散選セル
          shiftBaseRef.current = new Set([
            ...shiftPrevSelectionRef.current,
            ...ctrlExtraRef.current,
          ]);
          setAnchorCell(anchor);
        }
        const base = shiftBaseRef.current;
        dragAnchorRef.current = anchor;
        dragStartRef.current = anchor;
        dragMovedRef.current = false;
        // ドラッグ時は「Base ∪ 矩形(アンカー→現在)」を作り直す必要があるため、
        // スナップショットは Base をそのまま使う（合算元）
        selectionSnapshotRef.current = base;
        // Base ∪ アンカー→押下セルの矩形
        const rect = buildRange(anchor, key) ?? new Set([key]);
        setSelectedCells(new Set([...base, ...rect]));
        return;
      }
      if (ctrl) {
        // Ctrl/Cmd: 既存選択を維持しつつ、単一セルを toggle（追加/解除）
        // ドラッグした場合は「スナップショット + 矩形」を合算する
        shiftBaseRef.current = null; // Shift 連鎖を切る
        dragStartRef.current = key;
        dragAnchorRef.current = key;
        dragMovedRef.current = false;
        // ドラッグ時の合算元（この時点の選択）
        selectionSnapshotRef.current = new Set(selectedCellsRef.current);
        // この時点の全選択を保存する（後続の Shift 操作で「元の矩形」として残すため）
        shiftPrevSelectionRef.current = new Set(selectedCellsRef.current);
        setAnchorCell(key);
        // Ctrl 散選セルとして記録する（既に選択中なら追加のみ、toggle off はしない）
        {
          const extra = new Set(ctrlExtraRef.current);
          extra.add(key);
          ctrlExtraRef.current = extra;
        }
        setSelectedCells((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
        return;
      }
      // 通常クリック / ドラッグ開始: このセルだけに置き換える（追加はしない）
      shiftBaseRef.current = null; // Shift 連鎖を切る
      ctrlExtraRef.current = new Set(); // 散選は解除される
      shiftPrevSelectionRef.current = new Set();
      dragStartRef.current = key;
      dragAnchorRef.current = key;
      dragMovedRef.current = false;
      selectionSnapshotRef.current = new Set();
      setAnchorCell(key);
      setSelectedCells(new Set([key]));
    },
    [anchorCell, buildRange, currentMonday],
  );

  /** ドラッグ中に別セルへ入ったら 起点→現在セル の矩形へ選択を更新 */
  const handleCellDragEnter = useCallback(
    (rowKey: string, weekKey: string) => {
      // 過去週は選択・編集できない
      if (isPastWeek(weekKey, currentMonday)) return;
      // 矩形の固定起点（Shift はアンカー、通常/Ctrl は押下セル）
      const anchorKey = dragAnchorRef.current ?? dragStartRef.current;
      if (!anchorKey) return;
      // ドラッグでセルへ入った時点でも文字選択を解除する（排他）
      window.getSelection?.()?.removeAllRanges();
      dragMovedRef.current = true;
      const rect = buildRange(anchorKey, cellKey(rowKey, weekKey));
      if (!rect) return;
      // スナップショット（押下前の選択）があれば矩形を合算する（追加）
      // なければ矩形に置き換える
      const snap = selectionSnapshotRef.current;
      // Ctrl ドラッグ（追加矩形）の場合は、この矩形を「散選」として記録しておく。
      // 次の Shift 操作で「Base ∪ 矩形(アンカー→現在)」の Base として残すため。
      // 通常ドラッグ（snap が空、置き換え）では散選をクリアする。
      if (snap.size > 0) {
        ctrlExtraRef.current = new Set([...ctrlExtraRef.current, ...rect]);
        setSelectedCells(new Set([...snap, ...rect]));
      } else {
        ctrlExtraRef.current = new Set();
        setSelectedCells(rect);
      }
    },
    [buildRange, currentMonday],
  );

  /**
   * ドラッグ中に自動スクロールを止める（deps を持たない安定関数）。
   * マウスアップ / セル外への移動 / 画面モード切替時に呼ぶ。
   */
  const stopAutoScroll = useCallback(() => {
    autoScrollRef.current.dx = 0;
    autoScrollRef.current.dy = 0;
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
  }, []);

  /**
   * マウスがグリッドのスクロール領域の端から一定距離以内に入っていれば、
   * その方向へ一定速度（32px/フレーム）でスクロールする速度を返す。
   *
   * 上下: スクロール領域（body）の上端 / 下端を基準にする（従来どおり）。
   * 左右:
   *   ・左端 = スクロール領域の左端を基準にする（従来どおり）。
   *   ・右端 = 右側固定列（行削除・異動ボタンの操作列）の「左端」を基準にする。
   *     操作列は body の右端に重なって固定されているため、body の右端基準だと
   *     操作列の上でしかスクロールし始めない。操作列の直前でスクロールさせたいので
   *     固定列の左端 - AUTO_SCROLL_EDGE_PX を右トリガーにする（取得できない場合は body 右端へ退回）。
   */
  const calcAutoScrollVelocity = useCallback(
    (body: HTMLElement, clientX: number, clientY: number) => {
      const rect = body.getBoundingClientRect();
      let dx = 0;
      let dy = 0;
      // 右側固定列（操作列）の左端。取得できなければ body の右端を使う
      const wrap = tableWrapRef.current;
      const fixedRightEl =
        wrap?.querySelector<HTMLElement>(".ant-table-cell-fix-right-first") ??
        wrap?.querySelector<HTMLElement>(".ant-table-cell-fix-right");
      const rightBoundaryX = fixedRightEl
        ? fixedRightEl.getBoundingClientRect().left
        : rect.right;
      // 横方向（左端 / 右端 = 操作列の手前）
      if (clientX < rect.left + AUTO_SCROLL_EDGE_PX) {
        dx = -AUTO_SCROLL_STEP;
      } else if (clientX > rightBoundaryX - AUTO_SCROLL_EDGE_PX) {
        dx = AUTO_SCROLL_STEP;
      }
      // 縦方向（上端 / 下端）
      if (clientY < rect.top + AUTO_SCROLL_EDGE_PX) {
        dy = -AUTO_SCROLL_STEP;
      } else if (clientY > rect.bottom - AUTO_SCROLL_EDGE_PX) {
        dy = AUTO_SCROLL_STEP;
      }
      return { dx, dy };
    },
    [tableWrapRef],
  );

  /**
   * スクロール位置から「現在のマウス位置に該当するセル」を推測して選択矩形を拡張する。
   * ※自動スクロールでマウスが止まったままでも、新しく現れたセルまで選択を伸ばすために必要。
   *   マウス直下に要素があればそれを優先し、無ければ座標計算で最近傍セルを探す。
   */
  const extendSelectionAtPoint = useCallback(
    (clientX: number, clientY: number) => {
      // 矩形の固定起点（Shift はアンカー、通常/Ctrl は押下セル）
      const startKey = dragAnchorRef.current ?? dragStartRef.current;
      if (!startKey) return;
      // マウス直下にセル（チップ）があればそれを優先する
      let rowKey: string | null = null;
      let weekKey: string | null = null;
      if (typeof document.elementFromPoint === "function") {
        const chip = document
          .elementFromPoint(clientX, clientY)
          ?.closest(".cell-chip");
        if (chip) {
          rowKey = chip.getAttribute("data-row-key");
          weekKey = chip.getAttribute("data-week-key");
        }
      }
      if (!rowKey || !weekKey) {
        // スクロール領域の端（余白・ヘッダー・境界外）にいる場合は、
        // スクロールで新しく現れた最後の行/最後の週へ選択を伸ばす
        const body = getScrollEl();
        if (!body) return;
        const chips = Array.from(body.querySelectorAll(".cell-chip"));
        if (chips.length === 0) return;
        const rects = chips.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            el,
            cx: r.left + r.width / 2,
            cy: r.top + r.height / 2,
            rowKey: el.getAttribute("data-row-key"),
            weekKey: el.getAttribute("data-week-key"),
          };
        });
        // マウス位置に一番近い行と列をそれぞれ求める（横・縦の端で独立に伸ばす）
        let nearestRow = rects[0];
        let nearestCol = rects[0];
        let rowDist = Infinity;
        let colDist = Infinity;
        rects.forEach((r) => {
          const dr = Math.abs(r.cy - clientY);
          if (dr < rowDist) {
            rowDist = dr;
            nearestRow = r;
          }
          const dc = Math.abs(r.cx - clientX);
          if (dc < colDist) {
            colDist = dc;
            nearestCol = r;
          }
        });
        rowKey = nearestRow.rowKey;
        weekKey = nearestCol.weekKey;
      }
      if (!rowKey || !weekKey) return;
      // 過去週は選択・編集できない（handleCellDragEnter と同じガード）
      if (isPastWeek(weekKey, currentMonday)) return;
      dragMovedRef.current = true;
      const next = buildRange(startKey, cellKey(rowKey, weekKey));
      if (!next) return;
      // Ctrl+ドラッグ時はスナップショット（押下前の選択）に矩形を合算する
      const snap = selectionSnapshotRef.current;
      if (snap.size > 0) {
        // 自動スクロールで伸ばした矩形も「散選」として記録する（Shift の Base 用）
        ctrlExtraRef.current = new Set([...ctrlExtraRef.current, ...next]);
        setSelectedCells(new Set([...snap, ...next]));
      } else {
        ctrlExtraRef.current = new Set();
        setSelectedCells(next);
      }
    },
    [buildRange, currentMonday, getScrollEl],
  );

  /** 自動スクロールの 1 フレーム分（停止中なら何もしない） */
  const autoScrollTick = useCallback(() => {
    const { dx, dy } = autoScrollRef.current;
    if (!dx && !dy) {
      autoScrollRafRef.current = 0;
      return;
    }
    const body = getScrollEl();
    if (!body) {
      autoScrollRafRef.current = 0;
      return;
    }
    if (dx) body.scrollLeft += dx;
    if (dy) body.scrollTop += dy;
    extendSelectionAtPoint(pointerRef.current.x, pointerRef.current.y);
    autoScrollRafRef.current = requestAnimationFrame(autoScrollTick);
  }, [extendSelectionAtPoint, getScrollEl]);

  /** 自動スクロールを開始する（多重起動しない） */
  const startAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current) return;
    if (typeof requestAnimationFrame !== "function") return;
    autoScrollRafRef.current = requestAnimationFrame(autoScrollTick);
  }, [autoScrollTick]);

  /**
   * ドラッグ中のマウス位置を追跡し、端に寄ったら自動スクロールを開始する。
   * ※通常クリック（動かさずに離す）でも「端に寄っただけで選択が動く」ことが
   *   無いよう、実際にマウスが動いたときだけ有効化する。
   */
  useEffect(() => {
    if (!selectMode) return;
    const onMove = (e: MouseEvent) => {
      if (!dragStartRef.current) {
        stopAutoScroll();
        return;
      }
      const body = getScrollEl();
      if (!body) return;
      pointerRef.current = { x: e.clientX, y: e.clientY };
      const v = calcAutoScrollVelocity(body, e.clientX, e.clientY);
      const canScrollX = body.scrollWidth > body.clientWidth;
      const canScrollY = body.scrollHeight > body.clientHeight;
      autoScrollRef.current = {
        dx: canScrollX ? v.dx : 0,
        dy: canScrollY ? v.dy : 0,
      };
      if (autoScrollRef.current.dx || autoScrollRef.current.dy) {
        startAutoScroll();
      } else {
        stopAutoScroll();
      }
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      stopAutoScroll();
    };
  }, [
    selectMode,
    calcAutoScrollVelocity,
    startAutoScroll,
    stopAutoScroll,
    getScrollEl,
  ]);

  /** アンマウント時に自動スクロールを止める */
  useEffect(() => stopAutoScroll, [stopAutoScroll]);

  /**
   * マウスアップ: ドラッグ状態をリセットする。
   *
   * クリック（移動なし）の選択処理は mousedown 側で完了している：
   *  - 通常クリック: その 1 セルに置き換え済み
   *  - Ctrl クリック: 単一セルを toggle 済み
   * そのためここでは toggle をせず、ドラッグ用の状態だけを片付ける。
   */
  useEffect(() => {
    if (!selectMode) return;
    const onMouseUp = () => {
      dragStartRef.current = null;
      dragAnchorRef.current = null;
      dragMovedRef.current = false;
      selectionSnapshotRef.current = new Set();
      stopAutoScroll();
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, [selectMode, stopAutoScroll]);

  /**
   * Shift キーを離したら Shift 選択のベースを破棄する。
   * これにより「Shift 連鎖」が途切れ、次に Shift を押したときは
   * Ctrl 散選セルのみを新しいベースとして扱う（Excel と同じ）。
   *
   * 重要: アンカー(anchorCell) はクリアしない。
   *   Excel では Shift を離して再度押しても、最後に通常クリックしたセルがアンカーのまま。
   */
  useEffect(() => {
    if (!selectMode) return;
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") shiftBaseRef.current = null;
    };
    window.addEventListener("keyup", onKeyUp);
    return () => window.removeEventListener("keyup", onKeyUp);
  }, [selectMode]);

  /** 週が変わって過去になったセルは選択から外す */
  useEffect(() => {
    setSelectedCells((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      let changed = false;
      prev.forEach((key) => {
        const { weekKey } = parseCellKey(key);
        if (isPastWeek(weekKey, currentMonday)) changed = true;
        else next.add(key);
      });
      return changed ? next : prev;
    });
  }, [currentMonday]);

  /**
   * テキスト選択とセル選択は排他にする。
   * 「画面上の文字を選択する」操作をしたときだけセル選択を解除する。
   *
   * 重要: ボタン・セレクト・メニュー・ポップアップ等の UI コントロールを押したときに
   * 解除してしまうと、ツールバーの「コピー / 貼り付け」ボタンが使えなくなる
   * （ボタン押下 → セル選択が消える → 貼り付け先が無いと判定される）。
   * そのため UI コントロールは対象外とし、本文・テーブル内の通常テキストのみ解除する。
   */
  useEffect(() => {
    if (!selectMode) return;
    /** 押下位置が UI コントロール（ボタン/セレクト/メニュー等）か */
    const isUiControl = (el: HTMLElement): boolean => {
      // Ant Design の各種コントロール・共通の操作系要素
      const selector = [
        "button",
        "input",
        "textarea",
        "select",
        "[role='button']",
        "[role='menu']",
        "[role='listbox']",
        "[role='option']",
        "[role='dialog']",
        "[role='combobox']",
        ".ant-btn",
        ".ant-select",
        ".ant-select-dropdown",
        ".ant-dropdown",
        ".ant-menu",
        ".ant-modal",
        ".ant-tooltip",
        ".ant-message",
        ".ant-popover",
        ".ant-picker",
      ].join(",");
      return !!el.closest(selector);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // 週セル（チップおよびその周囲の余白）押下は選択の対象なので、セル選択は維持する。
      // ※.cell-chip だけだと「セルとセルの間の空白」を押したときに解除されてしまうため、
      //   外側の .ws-week-cell 全体で判定する。
      if (target.closest(".ws-week-cell")) return;
      // 週セルの td 内の余白（padding）を押した場合も維持する
      // （td の中に .ws-week-cell がある＝週列のデータセル）
      const td = target.closest("td");
      if (td && td.querySelector(".ws-week-cell")) return;
      // 入力欄・セレクト等・UI コントロールは文字選択の対象外
      // ※ボタン/セレクト等はここで除外されるため、複数選択バー内の操作要素を
      //   押してもセル選択は維持される。一方、バー内の説明テキストはここに該当しないため
      //   「文字選択」として扱われ、セル選択は解除される（意図どおり）。
      if (target.isContentEditable) return;
      if (isUiControl(target)) return;
      // それ以外の領域（本文・テーブル内の通常テキスト）を押した
      // ＝ 文字選択の意思 → セル選択を解除する
      setSelectedCells((prev) => (prev.size === 0 ? prev : new Set()));
      setAnchorCell(null);
      ctrlExtraRef.current = new Set();
      shiftBaseRef.current = null;
      shiftPrevSelectionRef.current = new Set();
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [selectMode]);

  /** 選択モードの ON/OFF（OFF 時は選択を初期化） */
  const toggleSelectMode = (on: boolean) => {
    setSelectMode(on);
    if (!on) {
      setSelectedCells(new Set());
      setAnchorCell(null);
      dragStartRef.current = null;
      dragMovedRef.current = false;
      shiftBaseRef.current = null;
      ctrlExtraRef.current = new Set();
      shiftPrevSelectionRef.current = new Set();
    }
  };

  /**
   * 選択した全セルに projectId（null=未割当）を書き込む
   *  ※プロジェクトを変更したため「無償支援」は自動解除する
   *  ※「内・退職」の場合は、単一セル編集と同じく
   *    選択した週から 12月31日（年末）を含む週までを一括設定する
   */
  const applyProjectToSelected = useCallback(
    (projectId: string | null) => {
      if (selectedCells.size === 0) return;

      // 社員ごとの書き込み対象週（「内・退職」は年末まで拡張する）
      const targets = new Map<string, Set<string>>();
      selectedCells.forEach((key) => {
        const { rowKey, weekKey } = parseCellKey(key);
        // 過去週は変更しない
        if (isPastWeek(weekKey, currentMonday)) return;
        const employeeNo = employeeNoByRowKey.get(rowKey);
        if (!employeeNo) return;
        const weekKeys = targets.get(employeeNo) ?? new Set<string>();
        weekKeys.add(weekKey);
        if (projectId && projectId === leaveProjectKey) {
          // 選択した週 〜 年度の 12月31日を含む週 までを一括設定
          // ※年末は「表示中の年度」で決める（週の月曜の日暦年だと跨ぎ週で誤る）
          const startMonday = dayjs(weekKey);
          const yearEndMonday = yearEndMondayOf(year);
          buildWeekKeys(startMonday, yearEndMonday).forEach((k) =>
            weekKeys.add(k),
          );
        }
        targets.set(employeeNo, weekKeys);
      });

      setAssignment((prev) => {
        const next: AssignmentMap = { ...prev };
        targets.forEach((weekKeys, employeeNo) => {
          const cell = { ...(next[employeeNo] ?? {}) };
          weekKeys.forEach((weekKey) => {
            if (projectId === null) delete cell[weekKey];
            else cell[weekKey] = projectId;
          });
          next[employeeNo] = cell;
        });
        return next;
      });
      targets.forEach((weekKeys, employeeNo) => {
        // プロジェクトを変更したため、対象週の「無償支援」は自動解除する
        // （clearUnpaidAt が変更セルの記録も行う）
        weekKeys.forEach((weekKey) => clearUnpaidAt(employeeNo, weekKey));
      });
      setDirty(true);
    },
    [
      selectedCells,
      clearUnpaidAt,
      employeeNoByRowKey,
      currentMonday,
      leaveProjectKey,
      year,
    ],
  );

  /** 選択セル（割当済みのみ）の「無償支援」を一括設定/解除する */
  const applyUnpaidToSelected = useCallback(
    (on: boolean) => {
      if (selectedCells.size === 0) return;
      // 変更セルの記録（保存時に対象レコードだけを更新するため）
      selectedCells.forEach((key) => {
        const { rowKey, weekKey } = parseCellKey(key);
        if (isPastWeek(weekKey, currentMonday)) return;
        const employeeNo = employeeNoByRowKey.get(rowKey);
        if (!employeeNo) return;
        // 未割当のセルは対象外（割当があるセルのみ無償支援にできる）
        if (on && !assignment[employeeNo]?.[weekKey]) return;
        markCellChanged(employeeNo, weekKey);
      });
      setUnpaid((prev) => {
        const next = { ...prev };
        selectedCells.forEach((key) => {
          const { rowKey, weekKey } = parseCellKey(key);
          // 過去週は変更しない
          if (isPastWeek(weekKey, currentMonday)) return;
          const employeeNo = employeeNoByRowKey.get(rowKey);
          if (!employeeNo) return;
          // 未割当のセルは対象外（割当があるセルのみ無償支援にできる）
          if (on && !assignment[employeeNo]?.[weekKey]) return;
          const cell = { ...(next[employeeNo] ?? {}) };
          if (on) cell[weekKey] = true;
          else delete cell[weekKey];
          next[employeeNo] = cell;
        });
        return next;
      });
      setDirty(true);
    },
    [
      selectedCells,
      assignment,
      employeeNoByRowKey,
      currentMonday,
      markCellChanged,
    ],
  );

  /** 選択セルからコピー（先頭セルの値。未割当なら「未割当」扱い。無償支援も引き継ぐ） */
  const handleCopyFromSelected = useCallback(() => {
    if (selectedCells.size === 0) {
      message.warning(messageInfo("W_KADOU_050"));
      return;
    }
    let value: string | null = null;
    let unpaidFlag = false;
    selectedCells.forEach((key) => {
      if (value) return; // 最初に見つかった値を保持
      const { rowKey, weekKey } = parseCellKey(key);
      const employeeNo = employeeNoByRowKey.get(rowKey);
      if (!employeeNo) return;
      const v = assignment[employeeNo]?.[weekKey];
      if (v) {
        value = v;
        unpaidFlag = isUnpaidAt(employeeNo, weekKey);
      }
    });
    setClipboard(value);
    setPasteUnpaid(unpaidFlag);
    const label = value
      ? (projectMap.get(value)?.abbr ?? value)
      : messageInfo("I_KADOU_036");
    message.info(
      messageInfo(unpaidFlag ? "I_KADOU_029" : "I_KADOU_028", [label]),
    );
  }, [selectedCells, assignment, projectMap, isUnpaidAt, employeeNoByRowKey]);

  /** コピーしたプロジェクト（と無償支援）を選択セルすべてへ貼り付け */
  const handlePasteToSelected = useCallback(() => {
    if (selectedCells.size === 0) {
      message.warning(messageInfo("W_KADOU_051"));
      return;
    }
    if (clipboard === undefined) {
      message.warning(messageInfo("W_KADOU_052"));
      return;
    }
    applyProjectToSelected(clipboard);
    const withUnpaid = clipboard !== null && pasteUnpaid;
    if (withUnpaid) applyUnpaidToSelected(true);
    const label =
      clipboard === null
        ? messageInfo("I_KADOU_036")
        : (projectMap.get(clipboard)?.abbr ?? clipboard);
    message.success(
      messageInfo(withUnpaid ? "I_KADOU_031" : "I_KADOU_030", [
        selectedCells.size,
        label,
      ]),
    );
  }, [
    clipboard,
    selectedCells,
    applyProjectToSelected,
    applyUnpaidToSelected,
    pasteUnpaid,
    projectMap,
  ]);

  /** 選択セルのうち割当済みのセル数（無償支援にできるセル数） */
  const assignedSelectedCount = useMemo(() => {
    let n = 0;
    selectedCells.forEach((key) => {
      const { rowKey, weekKey } = parseCellKey(key);
      const employeeNo = employeeNoByRowKey.get(rowKey);
      if (employeeNo && assignment[employeeNo]?.[weekKey]) n += 1;
    });
    return n;
  }, [selectedCells, assignment, employeeNoByRowKey]);

  /**
   * 選択セルの行/列インデックス範囲（表示順）。
   * 1 セルも取れない（フィルタ等で見つからない）場合は null。
   */
  const selectedBounds = useCallback(() => {
    let r0 = Infinity;
    let r1 = -Infinity;
    let c0 = Infinity;
    let c1 = -Infinity;
    selectedCells.forEach((key) => {
      const { rowKey, weekKey } = parseCellKey(key);
      const r = rowIndexByKey.get(rowKey);
      const c = weekIndexByKey.get(weekKey);
      if (r === undefined || c === undefined) return;
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
    });
    if (r0 === Infinity || c0 === Infinity) return null;
    return { r0, r1, c0, c1 };
  }, [selectedCells, rowIndexByKey, weekIndexByKey]);

  /**
   * Ctrl+C: 選択中のセル内容をコピー順に記録する。
   * 連続した矩形なら任意形状をコピー可能（行列数を覚えて貼り付け時に使う）。
   * 不連続な選択（A1,B2,D8 のような飛び飛び）はエラー。
   */
  const handleBlockCopy = useCallback(() => {
    // コピー失敗時は以前のコピー内容を破棄する（古い内容が誤って貼られるのを防ぐ）
    const clearCopyState = () => {
      setBlockClipboard(null);
      blockCopyShapeRef.current = { rows: 1, cols: 1 };
      clipboardKindRef.current = "text";
    };
    if (selectedCells.size === 0) {
      clearCopyState();
      message.warning(messageInfo("W_KADOU_050"));
      return;
    }
    const b = selectedBounds();
    if (!b) {
      clearCopyState();
      return;
    }
    const rows = b.r1 - b.r0 + 1;
    const cols = b.c1 - b.c0 + 1;
    // 選択したセル数が外接矩形の面積と一致しない = 不連続（飛び飛び）選択
    if (selectedCells.size !== rows * cols) {
      clearCopyState();
      message.warning(messageInfo("E_KADOU_131"));
      return;
    }
    // 1行/1列は方向を持たせる（従来どおりの貼り付け挙動）
    const dir: "horizontal" | "vertical" = cols > 1 ? "horizontal" : "vertical";
    // 行優先（上→下、左→右）で全セルを集める
    const items: { projectId: string | null; unpaid: boolean }[] = [];
    for (let r = b.r0; r <= b.r1; r += 1) {
      const row = visiblePersonnel[r];
      const employeeNo = row ? employeeNoByRowKey.get(row.key) : undefined;
      for (let c = b.c0; c <= b.c1; c += 1) {
        const weekKey = weeks[c]?.key;
        const pid =
          employeeNo && weekKey
            ? (assignment[employeeNo]?.[weekKey] ?? null)
            : null;
        items.push({
          projectId: pid,
          unpaid: !!employeeNo && !!weekKey && isUnpaidAt(employeeNo, weekKey),
        });
      }
    }
    blockCopyDirRef.current = dir;
    blockCopyShapeRef.current = { rows, cols };
    setBlockClipboard(items);
    message.info(
      messageInfo("I_KADOU_028", [messageInfo("I_KADOU_037", [items.length])]),
    );
  }, [
    selectedCells,
    selectedBounds,
    weeks,
    visiblePersonnel,
    employeeNoByRowKey,
    assignment,
    isUnpaidAt,
  ]);

  /**
   * Ctrl+V: コピーした内容を貼り付ける。
   * - 貼り付け方向はコピー時の方向（横→右 / 縦→下）
   * - 貼り付け先が不連続・不規則な選択の場合は、選択セルを「上→下、左→右」の順に
   *   並べてコピー内容を順番に 1 対 1 で入れる（選んだそのセルに入る = 最上行に寄らない）
   * - 貼り付け先が連続した矩形の場合は、左上を起点に方向に従ってコピー長ぶん展開する
   * - 過去週のセルは飛ばす。null は未割当（BUFFER も解除）
   */
  const handleBlockPaste = useCallback(() => {
    const items = blockClipboard;
    if (!items || items.length === 0) {
      message.warning(messageInfo("W_KADOU_052"));
      return;
    }
    if (selectedCells.size === 0) {
      message.warning(messageInfo("W_KADOU_051"));
      return;
    }
    const b = selectedBounds();
    if (!b) return;
    const dir = blockCopyDirRef.current;

    /** 書き込み対象（社員番号・週キー）を 1 セルずつ集める */
    const applyCell = (
      employeeNo: string,
      weekKey: string,
      item: { projectId: string | null; unpaid: boolean },
    ) => {
      setAssignment((prev) => {
        const cell = { ...(prev[employeeNo] ?? {}) };
        if (item.projectId === null) delete cell[weekKey];
        else cell[weekKey] = item.projectId;
        return { ...prev, [employeeNo]: cell };
      });
      if (item.projectId !== null && item.unpaid) {
        setUnpaid((prev) => {
          const cell = { ...(prev[employeeNo] ?? {}) };
          cell[weekKey] = true;
          return { ...prev, [employeeNo]: cell };
        });
      } else {
        setUnpaid((prev) => {
          if (!prev[employeeNo]?.[weekKey]) return prev;
          const cell = { ...prev[employeeNo] };
          delete cell[weekKey];
          return { ...prev, [employeeNo]: cell };
        });
      }
      markCellChanged(employeeNo, weekKey);
    };

    const written = new Set<string>();
    let count = 0;
    const pasteOne = (
      rowIdx: number,
      colIdx: number,
      item: { projectId: string | null; unpaid: boolean },
    ) => {
      const row = visiblePersonnel[rowIdx];
      const wk = weeks[colIdx];
      if (!row || !wk) return;
      if (isPastWeek(wk.key, currentMonday)) return;
      if (!isWeekActive(row, wk.key)) return;
      const employeeNo = employeeNoByRowKey.get(row.key);
      if (!employeeNo) return;
      applyCell(employeeNo, wk.key, item);
      written.add(cellKey(row.key, wk.key));
      count += 1;
    };

    // 貼り付け先の選択が連続した矩形か（不連続なら 1 対 1 で入れる）
    const selRows = b.r1 - b.r0 + 1;
    const selCols = b.c1 - b.c0 + 1;
    const isContiguous = selectedCells.size === selRows * selCols;
    // コピー元の矩形サイズ
    const src = blockCopyShapeRef.current;
    // 1 セル以外は矩形コピーと同じ扱い（1 行/1 列も同じ規則で貼る）
    const isRectCopy = src.rows * src.cols > 1;

    if (!isContiguous) {
      // 不連続・不規則な選択: 各選択セルを「貼り付け開始点」として展開する
      const ordered = [...selectedCells]
        .map((key) => {
          const { rowKey, weekKey } = parseCellKey(key);
          return {
            key,
            r: rowIndexByKey.get(rowKey) ?? Number.MAX_SAFE_INTEGER,
            c: weekIndexByKey.get(weekKey) ?? Number.MAX_SAFE_INTEGER,
          };
        })
        .sort((x, y) => x.r - y.r || x.c - y.c);
      if (isRectCopy) {
        // 矩形コピー: 各選択セルを左上として矩形サイズぶん貼る
        ordered.forEach((cell) => {
          for (let dr = 0; dr < src.rows; dr += 1) {
            for (let dc = 0; dc < src.cols; dc += 1) {
              pasteOne(cell.r + dr, cell.c + dc, items[dr * src.cols + dc]);
            }
          }
        });
      } else {
        ordered.forEach((cell) => {
          for (let i = 0; i < items.length; i += 1) {
            if (dir === "horizontal") {
              pasteOne(cell.r, cell.c + i, items[i]);
            } else {
              pasteOne(cell.r + i, cell.c, items[i]);
            }
          }
        });
      }
    } else if (isRectCopy) {
      // 矩形コピー: 目標が源の整数倍（縦横とも）なら平铺、それ以外は源サイズのみ
      // （目標が源より小さい次元は、源全体を貼るため拡張する）
      const canFill = (srcLen: number, dstLen: number) =>
        dstLen >= srcLen ? dstLen % srcLen === 0 : true;
      const fillable = canFill(src.rows, selRows) && canFill(src.cols, selCols);
      const spanRows = fillable ? Math.max(src.rows, selRows) : src.rows;
      const spanCols = fillable ? Math.max(src.cols, selCols) : src.cols;
      for (let r = 0; r < spanRows; r += 1) {
        for (let c = 0; c < spanCols; c += 1) {
          const sr = r % src.rows;
          const sc = c % src.cols;
          pasteOne(b.r0 + r, b.c0 + c, items[sr * src.cols + sc]);
        }
      }
    } else if (dir === "horizontal") {
      // 横向きコピー: 選択範囲の各行ごとに、右方向へ展開する
      //  コピー元が 1 セルのときだけ、選択範囲いっぱいに繰り返し貼る（Excel と同じ）
      //  2 セル以上のコピーはコピー長ぶんだけ貼る（余った選択セルはそのまま）
      const span = items.length === 1 ? Math.max(selCols, 1) : items.length;
      for (let r = b.r0; r <= b.r1; r += 1) {
        for (let i = 0; i < span; i += 1) {
          pasteOne(r, b.c0 + i, items[i % items.length]);
        }
      }
    } else {
      // 縦向きコピー: 選択範囲の各列ごとに、下方向へ展開する
      const span = items.length === 1 ? Math.max(selRows, 1) : items.length;
      for (let c = b.c0; c <= b.c1; c += 1) {
        for (let i = 0; i < span; i += 1) {
          pasteOne(b.r0 + i, c, items[i % items.length]);
        }
      }
    }
    if (count === 0) {
      message.warning(messageInfo("W_KADOU_049"));
      return;
    }
    setSelectedCells(written);
    setDirty(true);
    message.success(messageInfo("I_KADOU_038", [count]));
  }, [
    blockClipboard,
    selectedCells,
    selectedBounds,
    rowIndexByKey,
    weekIndexByKey,
    visiblePersonnel,
    weeks,
    employeeNoByRowKey,
    currentMonday,
    markCellChanged,
  ]);

  /**
   * Ctrl+C / Ctrl+V によるブロックコピー・貼り付け。
   * ※既存のボタン（コピー / 貼り付け）とは別系統で、互いに影響しない。
   *
   * copy / paste イベントで判定する（keydown だと「文字コピー」か「セルコピー」かを
   * 区別できないため）。挙動は次の 3 パターン：
   *  1. 複数セル選択中にセルをコピー → ブロックコピー（clipboardKind="cells"）
   *  2. 画面上の文字を選択してコピー → ブラウザに任せる（clipboardKind="text"）
   *  3. テキストをコピーしてセルへ貼り付け → 何もしない（舊いセル内容を貼らない）
   */
  useEffect(() => {
    if (!selectMode) return;

    /** 入力欄・セレクト等か（ここでのコピー/貼り付けはブラウザに任せる） */
    const isFormField = (el: Element | null): boolean => {
      if (!el) return false;
      const tag = el.tagName?.toLowerCase();
      return (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        (el as HTMLElement).isContentEditable === true
      );
    };

    const onCopy = (e: ClipboardEvent) => {
      const el = e.target as Element | null;
      if (isFormField(el)) {
        clipboardKindRef.current = "text";
        return;
      }
      // 文字が選択されている場合は「テキストのコピー」としてブラウザに任せる
      const sel = window.getSelection?.();
      const hasTextSelection = !!sel && sel.toString().trim().length > 0;
      if (hasTextSelection) {
        clipboardKindRef.current = "text";
        return;
      }
      // セル選択が無い場合はブロックコピーしない（ブラウザに任せる）
      if (selectedCells.size === 0) {
        clipboardKindRef.current = "text";
        return;
      }
      // 複数セル選択 → ブロックコピー
      e.preventDefault();
      clipboardKindRef.current = "cells";
      handleBlockCopy();
    };

    const onPaste = (e: ClipboardEvent) => {
      const el = e.target as Element | null;
      if (isFormField(el)) return;
      // セル貼り付けできるのは「直近がセルのコピー」かつ「セル選択がある」場合だけ
      if (clipboardKindRef.current !== "cells") return;
      if (selectedCells.size === 0) return;
      e.preventDefault();
      handleBlockPaste();
    };

    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, [selectMode, selectedCells, handleBlockCopy, handleBlockPaste]);

  // ---- セルの右クリックメニュー（無償支援の設定/解除・コピー・クリア） ----
  /** セルの右クリックメニューを開く */
  const openCellMenu = useCallback(
    (personId: string, weekKey: string, e: React.MouseEvent) => {
      e.preventDefault();
      // 過去週は「コピー」だけのメニューを開く（項目は cellMenuItems 側で制御）
      const MENU_W = 210;
      const MENU_H = 175;
      setCellMenu({
        personId,
        weekKey,
        x: Math.max(4, Math.min(e.clientX, window.innerWidth - MENU_W)),
        y: Math.max(4, Math.min(e.clientY, window.innerHeight - MENU_H)),
      });
    },
    [],
  );

  /** 右クリックメニューを閉じる（外側クリック / スクロール / Esc） */
  useEffect(() => {
    if (!cellMenu) return;
    const close = () => setCellMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCellMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cellMenu]);

  /** 右クリックメニューの項目（過去週は「コピー」のみ） */
  const cellMenuItems = useMemo(() => {
    const personId = cellMenu?.personId ?? "";
    const weekKey = cellMenu?.weekKey ?? "";
    const hasProject = !!assignment[personId]?.[weekKey];
    const unpaidCell = isUnpaidAt(personId, weekKey);
    const copyItem = {
      key: "copy",
      label: "コピー",
      icon: <CopyOutlined />,
      disabled: !hasProject,
    };
    // 過去週はコピー（読み取り）だけを許可する
    if (isPastWeek(weekKey, currentMonday)) {
      return [copyItem];
    }
    return [
      {
        key: "unpaid-on",
        label: "BUFFERにする",
        icon: <CheckOutlined />,
        disabled: !hasProject || unpaidCell,
      },
      {
        key: "unpaid-off",
        label: "BUFFERを解除",
        icon: <CloseOutlined />,
        disabled: !unpaidCell,
      },
      { type: "divider" as const },
      copyItem,
      {
        key: "clear",
        label: "未割当にする",
        icon: <DeleteOutlined />,
        disabled: !hasProject,
      },
    ];
  }, [cellMenu, assignment, isUnpaidAt, currentMonday]);

  /** 右クリックメニューの実行 */
  const handleCellMenuClick = useCallback(
    ({ key }: { key: string }) => {
      if (!cellMenu) return;
      const { personId, weekKey } = cellMenu;
      // 過去週はコピーのみ（古いメニューが残っていても編集系は実行しない）
      if (isPastWeek(weekKey, currentMonday) && key !== "copy") {
        setCellMenu(null);
        return;
      }
      if (key === "unpaid-on") {
        setUnpaidAt(personId, weekKey, true);
      } else if (key === "unpaid-off") {
        setUnpaidAt(personId, weekKey, false);
      } else if (key === "copy") {
        const v = assignment[personId]?.[weekKey] ?? null;
        const flag = isUnpaidAt(personId, weekKey);
        setClipboard(v);
        setPasteUnpaid(flag);
        const label = v
          ? (projectMap.get(v)?.abbr ?? v)
          : messageInfo("I_KADOU_036");
        message.info(
          messageInfo(flag ? "I_KADOU_029" : "I_KADOU_028", [label]),
        );
      } else if (key === "clear") {
        setAssignmentAt(personId, weekKey, null);
      }
      setCellMenu(null);
    },
    [
      cellMenu,
      assignment,
      isUnpaidAt,
      projectMap,
      setUnpaidAt,
      setAssignmentAt,
      currentMonday,
    ],
  );

  /** 過去実績がある社員（社員番号）。社員番号欄の編集可否に使う */
  const employeesWithPastActuals = useMemo(() => {
    const set = new Set<string>();
    draftRows.forEach((row) => {
      if (!row.employeeNo || set.has(row.employeeNo)) return;
      if (
        hasPastActualsForEmployee(
          draftRows,
          row.employeeNo,
          savedBaseline,
          currentMonday,
        )
      ) {
        set.add(row.employeeNo);
      }
    });
    return set;
  }, [draftRows, savedBaseline, currentMonday]);

  /** 社員ごとの表示行数（行削除のメッセージ用） */
  const rowCountByEmployee = useMemo(() => {
    const counts = new Map<string, number>();
    draftRows.forEach((r) => {
      if (!r.employeeNo) return;
      counts.set(r.employeeNo, (counts.get(r.employeeNo) ?? 0) + 1);
    });
    return counts;
  }, [draftRows]);

  /**
   * 所属列フィルタの確定（Excel 式）。
   *  - 全項目（全ての部門 + 「空白」）を選択 = 絞り込みなし（空配列）
   *  - 1 つも選ばない = NONE_FILTER（0 行）
   *  - それ以外 = 選択値（BLANK_FILTER を含みうる）
   *
   * ※「全選 = 絞り込みなし」は、空白も含めて全部選んだ場合だけ。
   *   全部門を選んでいても「空白」を選んでいなければ、空白行は除外される条件として扱う
   *   （さもないと空白行が勝手に表示されてしまう）。
   */
  const confirmDeptFilter = useCallback(
    (values: string[]) => {
      const allValues = filterOptions.dept.map((o) => o.value);
      const isAll =
        values.includes(BLANK_FILTER) &&
        values.filter((v) => v !== BLANK_FILTER).length === allValues.length;
      if (values.length === 0) {
        setDeptFilter([NONE_FILTER]);
      } else if (isAll) {
        setDeptFilter([]);
      } else {
        setDeptFilter(values);
      }
    },
    [filterOptions.dept],
  );

  /** 週列フィルタの確定（Excel 式）
   *
   * ※「全選 = 絞り込みなし」は、空白も含めて全部選んだ場合だけ。
   *   全ての工程を選んでいても「空白」を選んでいなければ、
   *   空白（未割当）の行は除外される条件として扱う。
   */
  const confirmWeekFilter = useCallback(
    (weekKey: string, values: string[]) => {
      setWeekProjectFilter((prev) => {
        const next = { ...prev };
        if (values.length === 0) {
          next[weekKey] = [NONE_FILTER];
        } else {
          const allValues = (filterOptions.week[weekKey] ?? []).map(
            (o) => o.value,
          );
          const isAll =
            values.includes(BLANK_FILTER) &&
            values.filter((v) => v !== BLANK_FILTER).length ===
              allValues.length;
          if (isAll) delete next[weekKey];
          else next[weekKey] = values;
        }
        return next;
      });
    },
    [filterOptions.week],
  );

  /**
   * 列ヘッダーフィルタの見た目（漏斗の色）用の「実際に絞り込んでいるか」判定。
   *
   * 「全選択（全ての値 + 空白）」は絞り込みなしと同じなので、漏斗を色付けしない。
   *  - deptFilter / week フィルタが空 = 絞り込みなし
   *  - 候補を全て（＋空白）選んでいる = 絞り込みなし
   *  - それ以外（NONE = 全解除を含む）＝ 絞り込みあり
   */
  const isDeptFilterActive = useMemo(() => {
    if (deptFilter.length === 0) return false;
    const allValues = filterOptions.dept.map((o) => o.value);
    return !(
      deptFilter.includes(BLANK_FILTER) &&
      deptFilter.filter((v) => v !== BLANK_FILTER).length === allValues.length
    );
  }, [deptFilter, filterOptions.dept]);

  /** 週列ごとの「実際に絞り込んでいるか」（全選択＋空白 = 絞り込みなし） */
  const isWeekFilterActive = useCallback(
    (weekKey: string) => {
      const values = weekProjectFilter[weekKey] ?? [];
      if (values.length === 0) return false;
      const allValues = (filterOptions.week[weekKey] ?? []).map((o) => o.value);
      return !(
        values.includes(BLANK_FILTER) &&
        values.filter((v) => v !== BLANK_FILTER).length === allValues.length
      );
    },
    [weekProjectFilter, filterOptions.week],
  );

  /** テーブル列定義（要員 + 月グループ配下の週列 + 集計列） */
  const columns: TableColumnsType<Row> = useMemo(() => {
    const cols: TableColumnsType<Row> = [
      {
        title: "番号",
        key: "no",
        fixed: "left",
        width: 60,
        align: "center",
        render: (_, row) => row.no,
      },
      {
        title: <div className="leave-head">備考</div>,
        key: "leavePlan",
        fixed: "left",
        width: 80,
        render: (_, row) => {
          const showText = leavePlanEdits[row.key] ?? row.leavePlan ?? "";
          return (
            <Popover content={showText} trigger="hover" placement="top">
              <Input
                key={`${row.key}:${row.employeeNo}${
                  leavePlanEdits[row.key] === undefined
                    ? `:${row.leavePlan ?? ""}`
                    : ""
                }`}
                size="small"
                defaultValue={row.leavePlan ?? ""}
                maxLength={100}
                disabled={pastYear || !row.employeeNo}
                placeholder={`例：${year}/10/31`}
                onBlur={(e) => commitLeavePlan(row.key, e.target.value)}
                onPressEnter={(e) =>
                  commitLeavePlan(row.key, e.currentTarget.value)
                }
              />
            </Popover>
          );
        },
      },
      {
        // 役割・社員番号・名前・所属 は同じ幅（内容がちょうど收まる幅）にする
        title: "役割",
        dataIndex: "role",
        key: "role",
        fixed: "left",
        width: 70,
      },
      {
        title: "社員番号",
        key: "employeeNo",
        fixed: "left",
        width: 90,
        render: (_, row) => {
          // 過年度・過去実績がある社員は社員番号を変更できない（読み取り専用）
          if (
            pastYear ||
            (row.employeeNo && employeesWithPastActuals.has(row.employeeNo))
          ) {
            return (
              <Tooltip
                title={
                  pastYear
                    ? messageInfo("W_KADOU_059")
                    : messageInfo("W_KADOU_054")
                }
              >
                <span className="ws-employee-no-locked">{row.employeeNo}</span>
              </Tooltip>
            );
          }
          // 入力確定（フォーカスアウト / Enter）で社員マスタから 役割・名前・所属 を自動取得する。
          // 重複などで処理中止の場合は入力値を元の値に戻す
          return (
            <EmployeeNoInput
              value={row.employeeNo}
              onCommit={(next) => commitEmployeeNo(row.key, next)}
            />
          );
        },
      },
      {
        title: "名前",
        dataIndex: "name",
        key: "name",
        fixed: "left",
        width: 90,
        render: (v: string) => v || "－",
      },
      {
        // 所属＝該当社員の所属（部門マスタの部門名）。社員番号の入力で自動セットされる（表示のみ）
        // 列ヘッダーのフィルタで部門を自由に選択できる
        // （候補は他の列の絞り込み結果に追随する = Excel のオートフィルタと同じ）
        title: "所属",
        dataIndex: "departmentId",
        key: "departmentId",
        fixed: "left",
        width: 90,
        ellipsis: true,
        filters: filterOptions.dept,
        filterMultiple: true,
        filteredValue: deptFilter.length > 0 ? deptFilter : null,
        // 全選択（= 絞り込みなし）のときは漏斗を色付けしない
        filtered: isDeptFilterActive,
        // Excel 式の列ヘッドフィルタ（全選 / 空白 / 確定・取消）
        filterDropdown: ({ close, visible }) => (
          <ExcelFilterDropdown
            options={filterOptions.dept}
            selected={deptFilter.length > 0 ? deptFilter : null}
            openKey={visible ? 1 : 0}
            columnTitle="所属"
            filterActive={isDeptFilterActive}
            onClearFilter={() => {
              setDeptFilter([]);
              close();
            }}
            onConfirm={(values) => {
              confirmDeptFilter(values);
              close();
            }}
            onCancel={() => close()}
          />
        ),
        // 行の絞り込みは visiblePersonnel 側で行うため、ここでは全行を表示する
        onFilter: () => true,
        // 所属列は部門名のみ表示する（部門IDは表示しない）
        render: (v: string) => (v ? departmentNameOf(departments, v) : "－"),
      },
    ];

    // 月グループ（例: 7月）→ 配下に週列
    monthGroups.forEach((g) => {
      cols.push({
        title: <div className="month-head">{g.label}</div>,
        key: g.key,
        children: g.weeks.map((w) => ({
          title: (
            <div className="week-head">
              <div>
                {w.monday.format("M/D")}〜 {w.sunday.format("M/D")}
              </div>
            </div>
          ),
          key: w.key,
          width: 200,
          align: "center",
          // 列ヘッダーのフィルタ（Excel のオートフィルタと同じ絞り込み）。
          // その週に選択したプロジェクトを担当している要員だけを表示する。
          // 候補は他の列の絞り込み結果に追随する（自分の列の条件は除外）。
          // ※所属列のフィルタとは独立（列ごとの条件は AND で結合）
          filters: filterOptions.week[w.key],
          filterMultiple: true,
          filterSearch: true,
          filteredValue:
            (weekProjectFilter[w.key]?.length ?? 0) > 0
              ? weekProjectFilter[w.key]
              : null,
          // 全選択（= 絞り込みなし）のときは漏斗を色付けしない
          filtered: isWeekFilterActive(w.key),
          // Excel 式の列ヘッドフィルタ（全選 / 空白 / 確定・取消）
          filterDropdown: ({ close, visible }) => (
            <ExcelFilterDropdown
              options={filterOptions.week[w.key] ?? []}
              selected={
                (weekProjectFilter[w.key]?.length ?? 0) > 0
                  ? weekProjectFilter[w.key]
                  : null
              }
              openKey={visible ? 1 : 0}
              columnTitle={`${w.monday.format("M/D")}〜${w.sunday.format("M/D")}`}
              filterActive={isWeekFilterActive(w.key)}
              onClearFilter={() => {
                setWeekProjectFilter((prev) => {
                  const next = { ...prev };
                  delete next[w.key];
                  return next;
                });
                close();
              }}
              onConfirm={(values) => {
                confirmWeekFilter(w.key, values);
                close();
              }}
              onCancel={() => close()}
            />
          ),
          // 行の絞り込みは visiblePersonnel 側で行うため、ここでは全行を表示する
          onFilter: () => true,
          onCell: () => ({}),
          render: (_, row) => {
            // 社員番号が未入力の行には割当できない
            if (!row.employeeNo) {
              return (
                <span
                  className="ws-week-cell"
                  title={messageInfo("W_KADOU_055")}
                >
                  －
                </span>
              );
            }
            // 所属変更（異動）の有効期間外の週は編集できない（空欄）
            if (!isWeekActive(row, w.key)) {
              return (
                <span
                  className="ws-week-cell ws-week-cell-inactive"
                  title={messageInfo("W_KADOU_056")}
                />
              );
            }
            // 過去週（今週の月曜より前）は読み取り専用
            // （略称を表示し、クリック・選択・プルダウン・BUFFER 切替・貼り付けは不可）
            if (isPastWeek(w.key, currentMonday)) {
              const pid = assignment[row.employeeNo]?.[w.key];
              const prj = pid ? projectMap.get(pid) : undefined;
              const unpaidCell = isUnpaidAt(row.employeeNo, w.key);
              const label = prj ? prj.abbr || prj.name : (pid ?? "");
              return (
                <div
                  className="ws-week-cell ws-week-cell-past"
                  title={messageInfo("W_KADOU_057", [label])}
                  onContextMenu={(e) => openCellMenu(row.employeeNo, w.key, e)}
                >
                  <span className="cell-chip-text">{label}</span>
                  {unpaidCell ? (
                    <span className="ws-unpaid-badge ws-unpaid-badge-corner">
                      BUFFER
                    </span>
                  ) : null}
                </div>
              );
            }
            // 複数セル選択モード: クリックで 1 セル置き換え / Ctrl+クリックで追加 / Shift+クリックで矩形選択
            if (selectMode) {
              const pid = assignment[row.employeeNo]?.[w.key];
              const prj = pid ? projectMap.get(pid) : undefined;
              const sel = selectedCells.has(cellKey(row.key, w.key));
              const unpaidCell = isUnpaidAt(row.employeeNo, w.key);
              return (
                <div
                  className={`ws-week-cell${
                    unpaidCell ? " ws-week-cell-unpaid" : ""
                  }`}
                  onContextMenu={(e) => openCellMenu(row.employeeNo, w.key, e)}
                  title={
                    unpaidCell
                      ? "BUFFER（契約外・非計費）"
                      : prj
                        ? `${prj.abbr || prj.name}（ドラッグで矩形選択 / Ctrl+クリックで追加選択）`
                        : "未割当（右クリックでメニュー）"
                  }
                >
                  <div
                    className={`cell-chip${sel ? " cell-chip-selected" : ""}${
                      prj ? "" : " cell-chip-empty"
                    }`}
                    data-row-key={row.key}
                    data-week-key={w.key}
                    onMouseDown={(e) => {
                      if (!e.shiftKey) e.preventDefault();
                      handleCellMouseDown(
                        row.key,
                        w.key,
                        e.shiftKey,
                        e.ctrlKey || e.metaKey,
                      );
                    }}
                    onMouseEnter={() => handleCellDragEnter(row.key, w.key)}
                    onMouseLeave={() => {
                      // ドラッグ中にセルの外へ出たら「ドラッグ」扱い（離した時にトグルしない）
                      if (dragStartRef.current) dragMovedRef.current = true;
                    }}
                  >
                    <span className="cell-chip-text">
                      {prj ? prj.abbr || prj.name : ""}
                    </span>
                    {sel ? <span className="cell-chip-mark">✓</span> : null}
                  </div>
                  {unpaidCell ? (
                    <span className="ws-unpaid-badge ws-unpaid-badge-corner">
                      BUFFER
                    </span>
                  ) : null}
                </div>
              );
            }
            // 通常モード: セル内プルダウンで個別編集
            // ※クリックされるまで antd Select はマウントしない（WeekCell 側で制御）
            const val = assignment[row.employeeNo]?.[w.key];
            const prj = val ? projectMap.get(val) : undefined;
            return (
              <WeekCell
                personId={row.employeeNo}
                weekKey={w.key}
                value={val ?? undefined}
                label={prj ? prj.abbr || prj.name : (val ?? "")}
                isUnpaid={isUnpaidAt(row.employeeNo, w.key)}
                options={projectOptions}
                hashId={hashId}
                onChangeProject={handleChangeCellProject}
                onOpenMenu={openCellMenu}
              />
            );
          },
        })),
      });
    });

    // 右端固定: 行削除と所属変更（異動）
    cols.push({
      title: "操作",
      key: "rowAction",
      fixed: "right",
      width: 150,
      align: "center",
      render: (_, row) => {
        // 過年度は参照のみ。過去実績（保存済みデータ）がある行は削除できない
        const deleteBlocked =
          pastYear ||
          (!!row.employeeNo &&
            hasPastActualsForRow(row, savedBaseline, currentMonday));
        const transferBlockedByCount =
          !!row.employeeNo &&
          (rowCountByEmployee.get(row.employeeNo) ?? 0) >= 2;
        const hasRemainingRows =
          !!row.employeeNo && (rowCountByEmployee.get(row.employeeNo) ?? 0) > 1;
        const description = !row.employeeNo
          ? messageInfo("W_KADOU_061")
          : hasRemainingRows
            ? messageInfo("W_KADOU_062")
            : messageInfo("W_KADOU_063");
        return (
          <Space size={0}>
            {deleteBlocked ? (
              <Tooltip
                title={
                  pastYear
                    ? messageInfo("W_KADOU_059")
                    : messageInfo("W_KADOU_058")
                }
              >
                <span className="ws-disabled-action">
                  <Button
                    type="text"
                    danger
                    size="small"
                    icon={<DeleteOutlined />}
                    disabled
                  >
                    削除
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Popconfirm
                title="行削除の確認"
                description={description}
                okText="削除"
                cancelText="キャンセル"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleDeleteRow(row.key)}
              >
                <Button
                  type="text"
                  danger
                  size="small"
                  icon={<DeleteOutlined />}
                >
                  削除
                </Button>
              </Popconfirm>
            )}
            {pastYear || transferBlockedByCount ? (
              <Tooltip
                title={
                  pastYear
                    ? messageInfo("W_KADOU_059")
                    : messageInfo("W_KADOU_060")
                }
              >
                <span className="ws-disabled-action">
                  <Button
                    type="text"
                    size="small"
                    icon={<SwapOutlined />}
                    disabled
                  >
                    異動
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <Button
                type="text"
                size="small"
                icon={<SwapOutlined />}
                disabled={!row.employeeNo}
                title="所属変更（異動）"
                onClick={() => openTransfer(row.key)}
              >
                異動
              </Button>
            )}
          </Space>
        );
      },
    });

    return cols;
  }, [
    monthGroups,
    year,
    assignment,
    projectOptions,
    projectMap,
    hashId,
    deptFilter,
    weekProjectFilter,
    filterOptions,
    handleChangeCellProject,
    isUnpaidAt,
    openCellMenu,
    selectMode,
    selectedCells,
    handleCellMouseDown,
    handleCellDragEnter,
    commitEmployeeNo,
    commitLeavePlan,
    leavePlanEdits,
    handleDeleteRow,
    openTransfer,
    departments,
    currentMonday,
    savedBaseline,
    rowCountByEmployee,
    employeesWithPastActuals,
    pastYear,
    confirmDeptFilter,
    confirmWeekFilter,
    isDeptFilterActive,
    isWeekFilterActive,
  ]);

  /** テーブルデータ（表示中の要員） */
  const tableRows: Row[] = useMemo(
    () =>
      visiblePersonnel.map((p, i) => ({
        key: p.key,
        no: i + 1,
        leavePlan: p.leavePlan,
        role: p.role,
        employeeNo: p.employeeNo,
        name: p.name,
        departmentId: p.departmentId,
        departmentName: departmentLabelOf(departments, p.departmentId),
        activeFrom: p.activeFrom,
        activeTo: p.activeTo,
        employeeNoLocked: p.employeeNoLocked,
      })),
    [visiblePersonnel, departments],
  );

  // ---- ページング ------------------------------------------------------
  // ※scroll.y を指定しない（縦スクロール領域を作らない）ことで、rc-table の
  //   列幅計測（MeasureCell）と表頭/表体のスクロール同期（triggerOnScroll）が
  //   走らず、巨大 DOM に対する強制同期レイアウトを回避できる。
  //   縦方向はページ送りで代替する。
  const pageCount = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE));

  /** 行数が減ったとき（行削除・絞り込み）に現在ページが範囲外にならないようにする */
  useEffect(() => {
    setTablePage((prev) => (prev > pageCount ? pageCount : prev));
  }, [pageCount]);

  /**
   * 行追加後: 追加した行（最終ページの末尾）が見えるように最終ページへ移動する。
   */
  useEffect(() => {
    if (!gotoLastPageRef.current) return;
    gotoLastPageRef.current = false;
    setTablePage(pageCount);
  }, [tableRows, pageCount]);

  /** 表示期間ラベル（From/To 指定時は括り込み先の週で表示） */
  const rangeLabel = weeks.length
    ? `${weeks[0].monday.format("YYYY/M/D")} 〜 ${weeks[
        weeks.length - 1
      ].monday.format("YYYY/M/D")}`
    : "（該当する週なし）";
  // 空行（社員番号未入力）は「要員」に数えない（異動で2行になっても行数で数える）
  const visiblePersonCount = visiblePersonnel.filter(
    (p) => p.employeeNo !== "",
  ).length;
  const summaryLabel = `表示範囲：${rangeLabel}（${weeks.length} / ${allWeeks.length} 週） ・ 要員表示 ${visiblePersonCount} 名 ・ 割当延べ ${rangeTotalAssignments} 人週`;

  /** 「全表示」で解除する対象があるか（表示期間 or 列フィルタ） */
  const hasActiveFilter =
    !!rangeFrom ||
    !!rangeTo ||
    deptFilter.length > 0 ||
    Object.keys(weekProjectFilter).length > 0;

  /** 表示期間とすべての列フィルタ（所属列・各週列）をまとめて解除する */
  const resetAllFilters = () => {
    setRangeFrom(null);
    setRangeTo(null);
    setDeptFilter([]);
    setWeekProjectFilter({});
    // 追加行の表示継続も解除する（次にフィルタを適用したときに判定される）
    setAddedRowKeys((prev) => (prev.size === 0 ? prev : new Set()));
  };

  return (
    <div className="ws-page">
      {/* ヘッダー */}
      <div className="ws-header">
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　要員 週別 プロジェクト稼働管理
          </Title>
          <Text type="secondary">{summaryLabel}</Text>
        </div>
      </div>

      {/* ツールバー: 表示範囲は当年（1月1日の週 〜 12月31日の週）に固定 */}
      <div className="ws-toolbar ws-toolbar-top">
        <Space wrap>
          {loading && <Tag color="blue">読み込み中...</Tag>}
          <Tag color="green">
            表示範囲：{rangeLabel}（{weeks.length} / {allWeeks.length} 週）
          </Tag>
        </Space>
        <Space wrap>
          {pastYear && <Tag color="default">過年度は参照のみ</Tag>}
          <Button
            icon={<PlusOutlined />}
            onClick={handleAddRow}
            disabled={pastYear || loading}
          >
            行追加
          </Button>
          <Button
            type={selectMode ? "primary" : "default"}
            icon={<SelectOutlined />}
            onClick={() => toggleSelectMode(!selectMode)}
            disabled={pastYear || loading}
          >
            {selectMode ? "複数選択解除" : "複数選択"}
          </Button>
          {dirty && <Tag color="orange">未保存の変更あり</Tag>}
          <Button
            type={dirty || saving ? "primary" : "default"}
            icon={<SaveOutlined />}
            loading={saving}
            onClick={handleSave}
            disabled={pastYear || loading || (!dirty && !saving)}
          >
            保存
          </Button>
        </Space>
      </div>

      {/* 表示期間バー */}
      <div className="ws-filter-bar">
        <Space wrap size={10}>
          <span className="filter-title">表示期間</span>
          <DatePicker
            value={rangeFrom}
            onChange={(d) => setRangeFrom(d ?? null)}
            placeholder="From（未指定＝全期間）"
            format="YYYY/M/D"
            allowClear
          />
          <span className="filter-arrow">〜</span>
          <DatePicker
            value={rangeTo}
            onChange={(d) => setRangeTo(d ?? null)}
            placeholder="To（未指定＝全期間）"
            format="YYYY/M/D"
            allowClear
          />
          <Button
            icon={<ReloadOutlined />}
            disabled={!hasActiveFilter}
            onClick={resetAllFilters}
          >
            全表示
          </Button>
        </Space>
        <Text type="secondary" className="filter-hint">
          所属列・週列の列ヘッダーのフィルタ（漏斗）で表示する要員を絞り込めます（Excel
          と同じく列ごとの条件は AND）。 From/To
          で表示する週を絞り込めます（From/To とも任意）。
          「全表示」で表示期間とすべての列フィルタを解除できます。
          「行追加」した行は、次に列フィルタを適用するまで絞り込みの対象外として表示されます。
          過去の週（今週の月曜より前）は読み取り専用です。
        </Text>
      </div>

      {/* 複数セル選択 → 一括コピー/貼り付け バー */}
      {selectMode && (
        <div className="ws-select-bar">
          <Space wrap>
            <Tag color="blue">選択中 {selectedCells.size} セル</Tag>
            <Select
              allowClear
              placeholder="コピー元（貼り付ける内容）を選択"
              value={
                clipboard === undefined
                  ? undefined
                  : clipboard === null
                    ? CLEAR_VALUE
                    : clipboard
              }
              onChange={(v?: string) => {
                setClipboard(
                  v === undefined ? undefined : v === CLEAR_VALUE ? null : v,
                );
                // 手動で選び直した場合は「無償支援」なしで貼り付ける
                setPasteUnpaid(false);
              }}
              options={clipboardOptions}
              style={{ minWidth: 280, maxWidth: 280 }}
            />
            <Button
              type="primary"
              icon={<CopyOutlined />}
              disabled={selectedCells.size === 0 || clipboard === undefined}
              onClick={handlePasteToSelected}
            >
              選択セルへ貼り付け
            </Button>
            <Button
              disabled={selectedCells.size === 0}
              onClick={handleCopyFromSelected}
            >
              選択からコピー
            </Button>
            <Button
              danger
              disabled={selectedCells.size === 0}
              icon={<DeleteOutlined />}
              onClick={() => {
                applyProjectToSelected(null);
                message.success(
                  messageInfo("I_KADOU_032", [selectedCells.size]),
                );
              }}
            >
              未割当に
            </Button>
            <Button
              disabled={assignedSelectedCount === 0}
              onClick={() => {
                applyUnpaidToSelected(true);
                message.success(
                  messageInfo("I_KADOU_033", [assignedSelectedCount]),
                );
              }}
            >
              BUFFERに
            </Button>
            <Button
              disabled={assignedSelectedCount === 0}
              onClick={() => {
                applyUnpaidToSelected(false);
                message.success(
                  messageInfo("I_KADOU_034", [assignedSelectedCount]),
                );
              }}
            >
              BUFFERを解除
            </Button>
            <Button
              type="text"
              disabled={selectedCells.size === 0}
              onClick={() => {
                setSelectedCells(new Set());
                setAnchorCell(null);
                ctrlExtraRef.current = new Set();
                shiftBaseRef.current = null;
                shiftPrevSelectionRef.current = new Set();
              }}
            >
              選択解除
            </Button>
          </Space>
          <Text type="secondary">
            ※セルをドラッグで範囲選択（クリック=1セル ON/OFF /
            Shift+クリック=矩形選択）。
            セルの右クリックメニューからも「BUFFER」を設定できます（貼り付けは
            BUFFER も引き継ぎます）。
          </Text>
        </div>
      )}

      {/* 凡例 */}
      <div className="ws-legend">
        <span className="legend-item">{LEAVE_PROJECT_LABEL}</span>
        <span className="legend-item">未割当（ 空白 ）</span>
        <span
          className="legend-item ws-legend-unpaid"
          title="BUFFER（契約外・非計費）"
        >
          BUFFER
        </span>
        <Text type="secondary">
          　※セルでプロジェクト（略称）を選択します。
        </Text>
      </div>

      {/* グリッド本体 */}
      <div
        ref={tableWrapRef}
        className={`ws-table-card${selectMode ? " ws-table-card-select" : ""}`}
      >
        <Table<Row>
          rowKey={(r) => r.key}
          columns={columns}
          dataSource={tableRows}
          size="small"
          // 年度データ取得中は表をスピン（読み込み中）で覆う
          // ※リロード時はデータを復元しないため、取得が終わるまで表は空のまま待機する
          loading={loading}
          // 1 ページ 15 行でページ送りする（縦スクロール領域は作らない）
          pagination={{
            current: tablePage,
            pageSize: PAGE_SIZE,
            showSizeChanger: false,
            onChange: (page) => setTablePage(page),
            showTotal: (total, range) =>
              `${range[0]}-${range[1]} / ${total} 名`,
          }}
          rowClassName={(r) => {
            if (r.employeeNo === "") return "row-draft";
            return leaveRowKeys.has(r.key) ? "row-leave-planned" : "";
          }}
          // 列ヘッダーフィルタ → 所属列（部署）・週列（プロジェクト）へ反映する
          onChange={(_pagination, filters) => {
            // フィルタを再適用（OK / Reset）した時点で、追加行の表示継続を解除する
            // （条件が同じでも再適用とみなす = Excel のオートフィルタと同じ）
            setAddedRowKeys((prev) => (prev.size === 0 ? prev : new Set()));
            // 所属列（部署）→ 検索条件
            const rawDept = filters.departmentId;
            const nextDept = Array.isArray(rawDept)
              ? rawDept.map((v) => String(v))
              : [];
            setDeptFilter((prev) =>
              prev.length === nextDept.length &&
              prev.every((v, i) => v === nextDept[i])
                ? prev
                : nextDept,
            );
            // 週列（プロジェクト）→ 週ごとの列フィルタ
            setWeekProjectFilter((prev) => {
              const next: Record<string, string[]> = {};
              weeks.forEach((w) => {
                const raw = filters[w.key];
                const vals = Array.isArray(raw)
                  ? raw.map((v) => String(v))
                  : [];
                if (vals.length > 0) next[w.key] = vals;
              });
              const same =
                Object.keys(prev).length === Object.keys(next).length &&
                Object.keys(next).every((k) => {
                  const before = prev[k] ?? [];
                  const after = next[k];
                  return (
                    before.length === after.length &&
                    after.every((v, i) => v === before[i])
                  );
                });
              return same ? prev : next;
            });
          }}
          scroll={{
            // 左固定（番号60+備考190+役割70+社員番号90+名前90+所属160）
            // + 週列 + 右固定（操作 150）
            // ※scroll.y は指定しない（rc-table の列幅計測・スクロール同期による
            //   強制同期レイアウトを避けるため。縦方向はページ送りで代替する）
            x: FIXED_LEFT_WIDTH + weeks.length * WEEK_COL_WIDTH + 150,
          }}
        />
      </div>

      <div className="ws-legend">
        <Text type="secondary">
          凡例：各列は1週間（月曜〜日曜）。セルでプロジェクトを選択すると、その週の担当が登録されます（未来週は空欄
          = 計画入力）。
        </Text>
      </div>

      {/* 所属変更（異動）ダイアログ */}
      <Modal
        open={!!transferRowKey}
        title="所属変更（異動）"
        okText="変更する"
        cancelText="キャンセル"
        onOk={handleTransfer}
        onCancel={() => setTransferRowKey(null)}
      >
        {transferRow && (
          <div className="ws-transfer-form">
            <div className="ws-transfer-row">
              <span className="ws-transfer-label">対象</span>
              <span>
                {transferRow.employeeNo}{" "}
                {employeeMaster.get(transferRow.employeeNo)?.name ?? ""}
                （現在：
                {departmentLabelOf(departments, transferRow.departmentId)}）
              </span>
            </div>
            <div className="ws-transfer-row">
              <span className="ws-transfer-label">新しい所属</span>
              <Select
                value={transferDeptId}
                onChange={setTransferDeptId}
                placeholder="新しい所属を選択"
                style={{ width: 220 }}
                options={departments
                  .filter((d) => d.departmentId !== transferRow.departmentId)
                  .map((d) => ({
                    value: d.departmentId,
                    label: departmentLabelOf(departments, d.departmentId),
                  }))}
              />
            </div>
            <div className="ws-transfer-row">
              <span className="ws-transfer-label">適用開始週</span>
              <Select
                value={transferWeekKey}
                onChange={setTransferWeekKey}
                style={{ width: 220 }}
                options={transferWeekOptions}
              />
            </div>
            <div className="ws-transfer-note">
              ※適用開始週の前週までを旧所属、開始週からを新所属の行に分けます。
              期間外の週は空欄（編集不可）になります。
              異動週以降の既存の割当は、そのまま新所属の行に引き継がれます。
              <br />
              <strong>
                保存すると異動が確定し、取り消すことはできません。
              </strong>
            </div>
          </div>
        )}
      </Modal>

      {/* セルの右クリックメニュー（無償支援の設定/解除・コピー・クリア） */}
      {cellMenu && (
        <div
          className="ws-cell-menu"
          style={{ left: cellMenu.x, top: cellMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <Menu
            items={cellMenuItems}
            selectable={false}
            onClick={handleCellMenuClick}
          />
        </div>
      )}
    </div>
  );
};

export default WorkStatus;
