import React, {
  useCallback,
  useMemo,
  useRef,
  useState,
  useEffect,
} from "react";
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Input,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
} from "antd";
import type { TableColumnsType } from "antd";
import {
  CheckOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import dayjs, { Dayjs } from "dayjs";
import {
  HOLIDAY_KIND_OPTIONS as KIND_OPTIONS,
  HOLIDAY_KINDS_COUNT as KINDS_COUNT,
  formatDate,
  csvEscape,
  KIND_COLOR,
  HOLIDAY_IMPORT_ACCEPT,
} from "../constants/options";
import "./HolidaySettingsScreen.css";
import {
  HolidayInitApi,
  HolidayAddApi,
  HolidayUpdateApi,
  HolidayDeleteApi,
  HolidayImportApi,
} from "./HolidaySetting.API";
import {
  Holiday,
  HolidayImportRow,
  HolidayKind,
  HolidaySettingsScreenProps,
} from "./HolidaySettingMode";
import { parseHolidayFile } from "./HolidayImport";
import { apiErrorMessage } from "../utils/errorMessage";
import { isApiError } from "../utils/ApiError";
import { notifySystemError } from "../utils/systemError";
import { messageInfo } from "../constants/messages";
import { Overlay } from "antd/es/popconfirm/PurePanel";

const { Title, Text } = Typography;

/**
 * 休日設置 画面（メニュー「休日設置」で切り替わる画面）
 * 追加・編集・削除に加え、CSV 出力と Excel / CSV の一括読み込みに対応する。
 * ※休日は年度ごとのデータ（年度切替で表示が切り替わる）
 */
const HolidaySettingsScreen: React.FC<HolidaySettingsScreenProps> = ({
  year,
  currentUserId,
  active,
}) => {
  const [holidays, setHolidays] = useState<Holiday[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);

  // フォーム（新規追加 / 編集で共用）
  const [newDate, setNewDate] = useState<Dayjs | null>(null);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<HolidayKind | null>(null);

  // 編集開始時にフォームへスクロールするための参照
  const formRef = useRef<HTMLDivElement>(null);

  // 一括読み込み：ファイル解析中フラグ
  const [importing, setImporting] = useState(false);
  // 一括読み込み：解析結果（null = ダイアログ非表示）
  const [importRows, setImportRows] = useState<HolidayImportRow[] | null>(null);
  // 一括読み込み：ファイル名 / 読み取り元 / 取り込めない内容
  const [importFileName, setImportFileName] = useState("");
  const [importSource, setImportSource] = useState("");
  const [importProblems, setImportProblems] = useState<string[]>([]);
  // 一括読み込みをバックエンドへ送信中フラグ
  const [submittingImport, setSubmittingImport] = useState(false);

  const isEditing = editingId !== null;

  const [isDataFlg, setIsDataFlg] = useState<boolean>(false);

  useEffect(() => {
    if (!active) return;
    // 初始化：请求后台接口、加载数据
    HolidayInitApi(year)
      .then((data) => {
        if (data) {
          setHolidays(data);
        }
      })
      .catch((err) => {
        if (!notifySystemError(err)) {
          message.error(apiErrorMessage(err));
        }
      });
  }, [year, active]);

  /** 選択中年度の休日のみを対象にした集計 */
  const summary = useMemo(() => {
    const list = holidays.filter((h) => dayjs(h.date).year() === year);
    return {
      year,
      total: list.length,
      byKind: KINDS_COUNT.map((k) => ({
        kind: k,
        count: list.filter((h) => h.kind === k).length,
      })),
      holidays,
    };
  }, [holidays, year]);

  /** 日付順に並べる */
  const sortedHolidays = useMemo(
    () =>
      holidays
        // 全年度分を保持しているため、表示は対象年度のみに絞る
        .filter((h) => dayjs(h.date).year() === year)
        .sort((a, b) => (a.date < b.date ? -1 : 1)),
    [holidays, year],
  );

  /** 入力値を初期化（編集モードも解除） */
  const handleResetForm = useCallback(() => {
    setEditingId(null);
    setNewDate(null);
    setNewName("");
    setNewKind(null);
    setIsDataFlg(false);
  }, []);

  /** 追加 or 更新（日付・名称は必須 / 同一日付は登録不可） */
  const handleSubmit = () => {
    if (!newDate) {
      setIsDataFlg(true);
      return;
    }

    const date = newDate.format("YYYY-MM-DD");
    if (editingId) {
      HolidayUpdateApi(year, currentUserId, {
        date: date,
        name: newName,
        kind: newKind,
        id: editingId,
      })
        .then((data) => {
          setHolidays(data);
          handleResetForm();
          message.success(messageInfo("I_KADOU_011", [formatDate(date)]));
        })
        .catch((error) => {
          isApiError(error);
          if (!notifySystemError(error)) {
            message.error(apiErrorMessage(error));
          }
        });
    } else {
      HolidayAddApi(year, currentUserId, {
        date: date,
        name: newName,
        kind: newKind,
        id: "0",
      })
        .then((data) => {
          setHolidays(data);
          handleResetForm();
          message.success(messageInfo("I_KADOU_012", [formatDate(date)]));
        })
        .catch((error) => {
          if (!notifySystemError(error)) {
            message.error(apiErrorMessage(error));
          }
        });
    }
    handleResetForm();
  };

  /** 編集（選択した休日をフォームへ読み込む） */
  const handleEdit = useCallback((row: Holiday) => {
    setEditingId(row.id);
    setNewDate(dayjs(row.date));
    setNewName(row.name);
    setNewKind(row.kind);
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  /** 削除 */
  const handleDelete = useCallback(
    (row: Holiday) => {
      HolidayDeleteApi(year, row.id)
        .then((data) => {
          setHolidays(data);
          message.success(messageInfo("I_KADOU_013", [formatDate(row.date)]));
          handleResetForm();
        })
        .catch((error) => {
          isApiError(error);
          if (!notifySystemError(error)) {
            message.error(apiErrorMessage(error));
          }
        });
    },
    [setHolidays, year, handleResetForm],
  );

  /** CSV 出力（Excel で開けるよう BOM 付き UTF-8 / CRLF） */
  const handleExport = () => {
    const rows = sortedHolidays.map((h) => [h.date].map(csvEscape));
    const csv = `\uFEFF${[...rows].join("\r\n")}\r\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `休日一覧_${dayjs().format("YYYYMMDD")}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    message.success(messageInfo("I_KADOU_007", [sortedHolidays.length]));
  };

  /**
   * 一括読み込み：休日情報ファイル（Excel / CSV）を解析してプレビューを表示する。
   * 同一日付は更新・新規日付は追加する（確認ダイアログで件数を確認してから取り込む）。
   */
  const handleImportFile = async (file: File) => {
    setImporting(true);
    try {
      const result = await parseHolidayFile(file, year);

      if (result.rows.length === 0) {
        const detail =
          result.warnings.length > 0
            ? `（${result.warnings[0]}${
                result.warnings.length > 1 ? " ほか" : ""
              }）`
            : "";
        message.error(messageInfo("E_KADOU_107", [file.name, detail]));
        return;
      }

      setImportFileName(file.name);
      setImportSource(result.source);
      // 解析時の警告・不備は「取り込めない内容」として表示し、取込を禁止する
      setImportProblems([...result.warnings, ...result.error]);
      setImportRows(result.rows);
    } catch (e) {
      if (!notifySystemError(e)) {
        message.error(
          e instanceof Error
            ? messageInfo("E_KADOU_094") + e.message
            : messageInfo("E_KADOU_094"),
        );
      }
    } finally {
      setImporting(false);
    }
  };

  /** 一括読み込み：プレビューを閉じる */
  const handleImportCancel = () => {
    setImportRows(null);
    setImportProblems([]);
    setImportFileName("");
    setImportSource("");
  };

  /** 一括読み込み：新規追加・更新の予定件数 */
  const importCounts = useMemo(() => {
    const total = importRows?.length ?? 0;
    // holidays は全年度分を保持しているため、バックエンドと同じ基準で判定できる
    const registered = new Set(holidays.map((h) => h.date));
    const updated = (importRows ?? []).filter((r) =>
      registered.has(r.date),
    ).length;
    return { total, updated, willAdd: total - updated };
  }, [importRows, holidays]);

  /** 一括読み込み：プレビュー内容をバックエンドへ送信する */
  const handleImportConfirm = async () => {
    // 新規予定が 0 件の場合は取り込まない（既存日付のみ）
    if (!importRows || importProblems.length > 0 || importCounts.willAdd === 0)
      return;
    setSubmittingImport(true);
    try {
      const result = await HolidayImportApi(
        year,
        currentUserId,
        importRows.map((r) => r.date),
      );
      setHolidays(result.holidays);

      Modal.success({
        title: "一括読み込みが完了しました",
        okText: "閉じる",
        content: (
          <Text>
            新規{" "}
            <Text strong style={{ color: "#389e0d" }}>
              {result.added}
            </Text>{" "}
            件
          </Text>
        ),
      });
      handleImportCancel();
    } catch (e) {
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e));
      }
    } finally {
      setSubmittingImport(false);
    }
  };

  const columns: TableColumnsType<Holiday> = useMemo(
    () => [
      {
        title: "日付",
        dataIndex: "date",
        key: "date",
        width: 200,
        render: (v: string) => formatDate(v),
      },
      {
        title: "名称",
        dataIndex: "name",
        key: "name",
      },
      {
        title: "区分",
        dataIndex: "kind",
        key: "kind",
        width: 120,
        align: "center",
        render: (v: HolidayKind) => <Tag color={KIND_COLOR[v]}>{v}</Tag>,
      },
      {
        title: "操作",
        key: "action",
        width: 170,
        align: "center",
        render: (_, row) => (
          <Space size={0}>
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEdit(row)}
            >
              編集
            </Button>
            <Popconfirm
              title="削除の確認"
              description={`「${row.date}」を削除しますか？`}
              okText="削除"
              cancelText="キャンセル"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(row)}
            >
              <Button type="text" danger size="small" icon={<DeleteOutlined />}>
                削除
              </Button>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [handleEdit, handleDelete],
  );

  return (
    <div className="screen-page">
      {/* 画面ヘッダー */}
      <div className="screen-header">
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　休日設置
          </Title>
          <Text type="secondary">
            稼働管理の対象となる休日（祝日・会社休日・振替休日）を登録します。休日は年度ごとのデータで、年度切替で表示が切り替わります。
          </Text>
        </div>
      </div>

      <div ref={formRef}>
        {/* 追加 / 編集フォーム */}
        <Card
          title={isEditing ? "休日の編集" : "休日の追加"}
          className="screen-card"
          extra={isEditing ? <Tag color="blue">編集中</Tag> : undefined}
        >
          <div className="holiday-form-row">
            <div className="holiday-form-field">
              <div className="form-label">日付（必須）</div>
              <div className="holiday-form-control">
                <DatePicker
                  value={newDate}
                  onChange={(d) => setNewDate(d)}
                  format="YYYY/MM/DD"
                  placeholder="日付を選択"
                  status={isDataFlg ? "error" : undefined}
                  style={{ width: 180 }}
                />
                {/*
                  入力チェックのエラー：要員情報画面のエラー表示と同じ間隔で出す。
                  入力欄とエラー文を同じブロック内の通常フローに置くことで間隔を揃える。
                  行の高さは部門管理画面と同じく、エラーが出たときだけ伸びる。
                */}
                {isDataFlg && (
                  <div className="holiday-form-error">
                    {messageInfo("W_KADOU_041")}
                  </div>
                )}
              </div>
            </div>
            <div className="holiday-form-field">
              <div className="form-label">休日名称</div>
              <Input
                placeholder="例：創立記念日"
                value={newName}
                maxLength={30}
                onChange={(e) => setNewName(e.target.value)}
                onPressEnter={handleSubmit}
                style={{ width: 220 }}
              />
            </div>
            <div className="holiday-form-field">
              <div className="form-label">区分</div>
              <Select
                placeholder="例：会社休日"
                value={newKind}
                onChange={(v: HolidayKind) => setNewKind(v)}
                options={KIND_OPTIONS}
                style={{ width: 140 }}
              />
            </div>
            {/* ボタン群：ラベル＋エラー枠の分だけ下げて入力欄と同じラインに揃える */}
            <div className="holiday-form-actions">
              <Button
                type="primary"
                icon={<CheckOutlined />}
                onClick={handleSubmit}
              >
                {isEditing ? "更新" : "追加"}
              </Button>
              {isEditing && (
                <Button onClick={handleResetForm}>キャンセル</Button>
              )}
              <Button onClick={handleResetForm}>クリア</Button>
            </div>
          </div>
        </Card>
      </div>

      {/* 登録済み一覧 */}
      <Card
        title="登録済み休日"
        className="screen-card"
        style={{ marginTop: 12 }}
        extra={
          <Space size="small" wrap>
            <Text type="secondary">
              {summary.year}年の休日：{summary.total} 件
            </Text>
            {summary.byKind.map((k) => (
              <Tag key={k.kind} color={KIND_COLOR[k.kind]}>
                {k.kind} {k.count}
              </Tag>
            ))}
          </Space>
        }
      >
        {/* 一括読み込み / CSV 出力 */}
        <div className="holiday-toolbar">
          <Upload
            accept={HOLIDAY_IMPORT_ACCEPT}
            showUploadList={false}
            multiple={false}
            disabled={importing}
            beforeUpload={(file) => {
              // サーバーへは送信せず、フロントのみで解析する（モック）
              void handleImportFile(file);
              return false;
            }}
          >
            <Button
              type="primary"
              icon={<UploadOutlined />}
              loading={importing}
            >
              一括読み込む
            </Button>
          </Upload>
          <Button icon={<DownloadOutlined />} onClick={handleExport}>
            CSV出力
          </Button>
        </div>
        <Text type="secondary" className="holiday-import-hint">
          形式：日付／名称／区分（1行目は見出し行）。日付は YYYY-MM-DD /
          YYYY/MM/DD、Excel の日付セルに対応。同じ日付は上書きします。
        </Text>
        <Table<Holiday>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={sortedHolidays}
          rowClassName={(row) =>
            row.id === editingId ? "holiday-row-editing" : ""
          }
          pagination={{ pageSize: 8, size: "small", showSizeChanger: false }}
        />
      </Card>

      {/* 一括読み込み：件数サマリと「取り込めない内容」だけを表示する */}
      <Modal
        open={importRows !== null}
        title="休日情報の一括読み込み"
        confirmLoading={submittingImport}
        onCancel={handleImportCancel}
        width={560}
        footer={[
          <Button key="cancel" onClick={handleImportCancel}>
            中止
          </Button>,
          // 新規予定が 0 件のときは「取り込む」を表示しない（スペースも取らない）
          importCounts.willAdd > 0 ? (
            <Button
              key="ok"
              type="primary"
              loading={submittingImport}
              disabled={importProblems.length > 0}
              onClick={() => void handleImportConfirm()}
            >
              取り込む
            </Button>
          ) : null,
        ]}
      >
        {importRows && (
          <Space direction="vertical" style={{ width: "100%" }} size="middle">
            <Text type="secondary">
              {importFileName}（{importSource}）
            </Text>
            <Space size="large" wrap>
              <Text>
                総件数 <Text strong>{importCounts.total}</Text> 件
              </Text>
              <Text>
                新規予定{" "}
                <Text strong style={{ color: "#389e0d" }}>
                  {importCounts.willAdd}
                </Text>{" "}
                件
              </Text>
            </Space>

            {importCounts.willAdd === 0 ? (
              <Alert
                type="warning"
                showIcon
                message={`既に登録されている日付（${importCounts.updated} 件）は、読み込んだ日付と全く一致しているので、更新する必要がありません。中止してください。`}
              />
            ) : importProblems.length > 0 ? (
              <Alert
                type="error"
                showIcon
                message={`取り込めない内容が ${importProblems.length} 件あります`}
                description={
                  <div style={{ maxHeight: 300, overflow: "auto" }}>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {importProblems.map((p, index) => (
                        <li key={`${index}-${p}`}>{p}</li>
                      ))}
                    </ul>
                    <Text
                      type="danger"
                      style={{
                        display: "block",
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: "1px solid #f0f0f0",
                        fontSize: 12,
                      }}
                    >
                      ファイルを修正してから、もう一度取り込んでください（このままでは取り込めません）。
                    </Text>
                  </div>
                }
              />
            ) : (
              <Alert
                type="info"
                showIcon
                message="取り込み可能です"
                description={`「取り込む」を押すと、${importCounts.willAdd} 件を DB に反映します。
                               既に登録されている日付（${importCounts.updated} 件）は、
                               読み込んだ日付と一致しているため、更新する必要がありません。中止した場合、1 件も反映されません。`}
              />
            )}
          </Space>
        )}
      </Modal>
    </div>
  );
};

export default HolidaySettingsScreen;
