/**
 * Excel 式の列ヘッダーフィルタ（共通部品）
 *
 * 「要員 週別 プロジェクト稼働管理」「プロジェクト管理」など、
 * 一覧の列ヘッダーから Excel のオートフィルタ風に絞り込むための共通実装。
 *
 * ・検索ボックス / (全選) / 値のチェックリスト / 空白 / 確定・取消 を提供する
 * ・選択値は「列キー → 値の配列」で保持し、全列 AND で行を絞り込む
 * ・値が空（""）の行は「空白」として扱う
 *
 * 使い方（かんたん）:
 *   const defs = useMemo(() => [
 *     { key: "customer", valueOf: (r: Row) => r.customer },
 *   ], []);
 *   const f = useExcelColumnFilters(rows, defs);
 *   const columns = [{ title: "顧客", key: "customer", ...f.columnFilterProps("customer", "顧客") }];
 *   <Table dataSource={f.filteredRows} columns={columns} />
 */
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, Checkbox, Input } from "antd";
import { CloseOutlined, FilterOutlined } from "@ant-design/icons";
import "./ExcelColumnFilter.css";

/**
 * 列ヘッダーフィルタ（Excel 式）の特殊値。
 *  - BLANK_FILTER : 「空白」を選んだことを表す（そのセルが空の行だけ表示）
 *  - NONE_FILTER  : 「全選を外した（1 つも選ばない）」ことを表す（0 行を表示）
 * どちらも通常の値とは重ならず、filteredValue が空配列（= 絞り込みなし）と区別するために使う。
 */
export const BLANK_FILTER = "__BLANK__";
export const NONE_FILTER = "__NONE__";

/** フィルタ候補（値 → 表示名） */
export type ExcelFilterOption = { text: string; value: string };

/** 選択値配列が「全候補＋空白をすべて選択」（＝絞り込みなし）か */
export const isFilterSelectionAll = (
  values: string[],
  allValues: string[],
): boolean =>
  values.includes(BLANK_FILTER) &&
  values.filter((v) => v !== BLANK_FILTER).length === allValues.length;

/** 実際に絞り込んでいるか（漏斗を色付けするかの判定） */
export const isFilterSelectionActive = (
  values: string[],
  allValues: string[],
): boolean => {
  if (values.length === 0) return false;
  return !isFilterSelectionAll(values, allValues);
};

/**
 * 確定した選択値を内部状態用に正規化する。
 *  - 0 件        → [NONE_FILTER]（0 行を表示）
 *  - 全候補＋空白 → []（絞り込みなし）
 *  - それ以外     → そのまま
 */
export const normalizeFilterSelection = (
  values: string[],
  allValues: string[],
): string[] => {
  if (values.length === 0) return [NONE_FILTER];
  if (isFilterSelectionAll(values, allValues)) return [];
  return values;
};

/**
 * 1 つの値が選択条件に一致するか。
 * @param value    行の値（"" = 空白として扱う）
 * @param selected 選択値（空配列 = 絞り込みなし）
 */
export const matchesFilterValue = (
  value: string,
  selected: string[],
): boolean => {
  if (selected.length === 0) return true;
  if (selected.includes(NONE_FILTER)) return false; // 1 つも選ばない
  if (value === "") return selected.includes(BLANK_FILTER);
  return selected.includes(value);
};

/**
 * 値の配列からフィルタ候補を作る（重複除去・昇順）。
 * 空文字は「空白」として扱うため候補には含めない。
 */
export const buildFilterOptions = (
  values: string[],
  labelOf?: (value: string) => string,
): ExcelFilterOption[] => {
  const uniq = Array.from(new Set(values.filter((v) => v !== "")));
  uniq.sort((a, b) => a.localeCompare(b, "ja", { numeric: true }));
  return uniq.map((v) => ({ text: labelOf ? labelOf(v) : v, value: v }));
};

// ---------------------------------------------------------------------------
// ドロップダウン本体
// ---------------------------------------------------------------------------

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
export type ExcelFilterDropdownProps = {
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

export const ExcelFilterDropdown: React.FC<ExcelFilterDropdownProps> = ({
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
    <div className="excel-filter">
      {/* 「xx」からフィルターをクリア（絞り込みなしのときはグレーで無効） */}
      <button
        type="button"
        className="excel-filter-clear"
        disabled={!filterActive}
        onClick={() => {
          if (!filterActive) return;
          onClearFilter?.();
        }}
      >
        <span className="excel-filter-clear-icon">
          <FilterOutlined />
          <CloseOutlined className="excel-filter-clear-x" />
        </span>
        「{columnTitle ?? ""}」からフィルターをクリア
      </button>
      <div className="excel-filter-search">
        <Input
          allowClear
          size="small"
          placeholder={searchPlaceholder}
          prefix={<span className="excel-filter-search-icon">🔍</span>}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>
      <div className="excel-filter-list">
        {/* 検索中は「(全選)」を表示しない（検索結果の全項目が既定でチェック済みのため） */}
        {searching ? null : (
          <div className="excel-filter-row">
            <Checkbox
              checked={allChecked}
              onChange={(e) => toggleAll(e.target.checked)}
            >
              すべて選択
            </Checkbox>
          </div>
        )}
        {filteredOptions.map((o) => (
          <div key={o.value} className="excel-filter-row excel-filter-child">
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
          <div className="excel-filter-row excel-filter-child">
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
      <div className="excel-filter-actions">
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

// ---------------------------------------------------------------------------
// 列フィルタの状態管理フック
// ---------------------------------------------------------------------------

/** 1 列分のフィルタ定義 */
export type ExcelColumnFilterDef<T> = {
  /** 列キー（antd の column.key と一致させる） */
  key: string;
  /** 行から絞り込みに使う値を取り出す（"" = 空白扱い） */
  valueOf: (row: T) => string;
  /** 候補を明示する場合に指定（省略時は rows の値から自動生成） */
  options?: ExcelFilterOption[];
  /** 候補の表示名を値から作る（options 省略時に使用） */
  labelOf?: (value: string) => string;
};

/** antd Table の列へそのまま展開できるフィルタ設定 */
export type ExcelColumnFilterProps = {
  filters: ExcelFilterOption[];
  filterMultiple: boolean;
  filteredValue: string[] | null;
  filtered: boolean;
  onFilter: () => boolean;
  filterDropdown: (props: {
    close: () => void;
    visible: boolean;
  }) => React.ReactNode;
};

/**
 * 複数列の Excel 式フィルタを管理するフック。
 *
 * @param rows 絞り込み対象の全行
 * @param defs 列ごとの定義（key / valueOf）。**useMemo で安定させて渡すこと**
 */
export function useExcelColumnFilters<T>(
  rows: T[],
  defs: ExcelColumnFilterDef<T>[],
) {
  // 列キー → 選択値（未設定 = 絞り込みなし）
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  /**
   * 列キー → 候補。
   *
   * Excel のオートフィルタと同じく、**他の列の絞り込み結果に追随する**
   * （自分の列の絞り込み条件は除外して候補を作る）。
   * 例: 「システム項目ID」で 1 件に絞り込むと、他の列の候補は
   *     その 1 件に実際に存在する値だけになる。
   * ※ defs に options が指定されている列は、その候補をそのまま使う。
   */
  const optionsByKey = useMemo(() => {
    const map: Record<string, ExcelFilterOption[]> = {};
    defs.forEach((d) => {
      if (d.options) {
        map[d.key] = d.options;
        return;
      }
      // 自分以外の列の絞り込み条件を適用した行だけを候補の母集団にする
      const baseRows = rows.filter((row) =>
        defs.every(
          (other) =>
            other.key === d.key ||
            matchesFilterValue(other.valueOf(row), selected[other.key] ?? []),
        ),
      );
      map[d.key] = buildFilterOptions(
        baseRows.map((r) => d.valueOf(r)),
        d.labelOf,
      );
    });
    return map;
  }, [rows, defs, selected]);

  /** 候補の値一覧（正規化・判定用） */
  const allValuesOf = useCallback(
    (key: string) => (optionsByKey[key] ?? []).map((o) => o.value),
    [optionsByKey],
  );

  /** 絞り込み後の行（全列 AND） */
  const filteredRows = useMemo(
    () =>
      rows.filter((row) =>
        defs.every((d) =>
          matchesFilterValue(d.valueOf(row), selected[d.key] ?? []),
        ),
      ),
    [rows, defs, selected],
  );

  /** その列の絞り込みが実際に適用されているか */
  const isActive = useCallback(
    (key: string) =>
      isFilterSelectionActive(selected[key] ?? [], allValuesOf(key)),
    [selected, allValuesOf],
  );

  /** 確定（ExcelFilterDropdown の onConfirm から呼ぶ） */
  const confirm = useCallback(
    (key: string, values: string[]) => {
      const next = normalizeFilterSelection(values, allValuesOf(key));
      setSelected((prev) => {
        if (next.length === 0) {
          if (!(key in prev)) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        }
        return { ...prev, [key]: next };
      });
    },
    [allValuesOf],
  );

  /** 1 列の絞り込みを解除する */
  const clear = useCallback((key: string) => {
    setSelected((prev) => {
      if (!(key in prev)) return prev;
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  }, []);

  /** すべての絞り込みを解除する */
  const clearAll = useCallback(() => {
    setSelected((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, []);

  /** いずれかの列で絞り込んでいるか */
  const hasActiveFilter = useMemo(
    () =>
      Object.keys(selected).some((k) =>
        isFilterSelectionActive(selected[k] ?? [], allValuesOf(k)),
      ),
    [selected, allValuesOf],
  );

  /**
   * antd の列定義へそのまま展開できるフィルタ設定を作る。
   * 例: { title: "顧客", key: "customer", ...columnFilterProps("customer", "顧客") }
   */
  const columnFilterProps = useCallback(
    (key: string, columnTitle: string): ExcelColumnFilterProps => {
      const values = selected[key] ?? [];
      const options = optionsByKey[key] ?? [];
      const active = isFilterSelectionActive(
        values,
        options.map((o) => o.value),
      );
      return {
        filters: options,
        filterMultiple: true,
        filteredValue: values.length > 0 ? values : null,
        filtered: active,
        // 行の絞り込みは filteredRows 側で行うため、antd には絞り込ませない
        onFilter: () => true,
        filterDropdown: ({ close, visible }) => (
          <ExcelFilterDropdown
            options={options}
            selected={values.length > 0 ? values : null}
            openKey={visible ? 1 : 0}
            columnTitle={columnTitle}
            filterActive={active}
            onClearFilter={() => {
              clear(key);
              close();
            }}
            onConfirm={(v) => {
              confirm(key, v);
              close();
            }}
            onCancel={() => close()}
          />
        ),
      };
    },
    [selected, optionsByKey, clear, confirm],
  );

  return {
    /** 列キー → 選択値 */
    selected,
    /** 列キー → 候補 */
    optionsByKey,
    /** 絞り込み後の行 */
    filteredRows,
    /** いずれかの列で絞り込んでいるか */
    hasActiveFilter,
    isActive,
    confirm,
    clear,
    clearAll,
    columnFilterProps,
  };
}
