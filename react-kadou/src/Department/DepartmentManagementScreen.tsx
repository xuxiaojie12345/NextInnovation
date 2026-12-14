import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  Input,
  message,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  Department,
  DepartmentKind,
  DepartmentLocation,
} from '../WorkStatus/types';
import { messageInfo } from "../constants/messages";
import { departmentLabelOf } from '../data/departmentUtils';
import { addDepartment, deleteDepartment, getDepartments, updateDepartment } from './DepartmentManagement.API';
import { apiErrorMessage } from "../utils/errorMessage";
import { notifySystemError } from '../utils/systemError';

const { Title, Text } = Typography;

/** 種別の選択肢 */
const KIND_OPTIONS: { value: DepartmentKind; label: string }[] = [
  { value: 'dept', label: '部門' },
  { value: 'partner', label: '協力会社' },
];

/** 拠点の選択肢（固定 2 択） */
const LOCATION_OPTIONS: { value: DepartmentLocation; label: string }[] = [
  { value: 'TJ', label: '天津' },
  { value: 'JN', label: '済南' },
];

/** 種別の表示名（未設定は部門扱い） */
const kindLabelOf = (kind?: DepartmentKind): string =>
  kind === 'partner' ? '協力会社' : '部門';

interface DepartmentManagementScreenProps {
  /** 表示する年度 */
  year: number;
  /** 部門マスタ（App 側で年度ごとに保持。協力会社も含む） */
  departments: Department[];
  operatorId?: string | null;
  /** 新規登録（部門IDは App 側で採番する） */
  onAddDepartment: (
    values: Pick<Department, 'name' | 'kind' | 'location'>,
  ) => void;
  /** 名称・拠点・種別の修正（部門IDは変更しない） */
  onEditDepartment: (row: Department) => void;
  /** 削除（要員・プロジェクト・稼働表行から参照されている場合は不可） */
  onDeleteDepartment: (row: Department) => { ok: boolean; message?: string };
}

/**
 * 部門管理 画面（メニュー「部門管理」で切り替わる画面）
 * 部門と協力会社は同じマスタで平級に管理する（種別 = 部門 / 協力会社）。
 * 名称・拠点・種別を管理し、主キーの部門ID は内部キーとして扱う。
 * ※部門名は一意制約を持たないため、同名部門がある場合のみ一覧で部門IDを併記する。
 * ここで登録した名称が、要員稼動管理画面の「所属」列と
 * プロジェクト管理画面の「所属部門」の選択肢になる。
 * ※拠点は必須（天津 / 済南）で、済南稼働率統計は拠点が済南の部門のみを対象にする。
 * ※協力会社は稼働率統計の集計対象外（済南稼働率統計には出さない）。
 */
const DepartmentManagementScreen: React.FC<DepartmentManagementScreenProps> = ({
  year,
  departments,
  operatorId,
  onAddDepartment,
  onEditDepartment,
  onDeleteDepartment,
}) => {
  // 名称（新規登録 / 修正で共用）
  const [name, setName] = useState('');
  // 部門（部門マスタ）
  const [department, setDepartment] = useState<Department[]>([]);
  // 部門別名（新規登録 / 修正で共用。任意入力）
  const [departmentAlisa, setDepartmentAlisa] = useState("");
  // 種別（新規登録 / 修正で共用）
  const [kind, setKind] = useState<DepartmentKind>('dept');
  // 拠点（新規登録 / 修正で共用。必須のため未選択を許可する）
  const [location, setLocation] = useState<DepartmentLocation | undefined>(
    undefined,
  );
  // 修正中の部門ID（null = 新規登録モード）
  const [editingId, setEditingId] = useState<string | null>(null);
  // 修正開始時にフォームへスクロールするための参照
  const formRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  // 登録 / 修正 / 削除の実行中フラグ（二重送信防止）
  const [saving, setSaving] = useState(false);

  const isEditing = editingId !== null;


  useEffect(() => {
    let alive = true;
    const loadData = async () => {
      setLoading(true);
      try {
        const data = await getDepartments(year);
        console.log('部門マスタを取得しました', data);
        if (alive) {
          setDepartment(data);
        }
      } catch (e) {
        if (!notifySystemError(e)) {
          if (alive)
            message.error(apiErrorMessage(e, messageInfo("E_KADOU_076")));
        }
      } finally {
        if (alive) {
          setLoading(false);
        }
      }
    };
    loadData();
    return () => {
      alive = false;
    };
  }, [year]);

  /** フォームを初期化（修正モードも解除） */
  const handleResetForm = useCallback(() => {
    setEditingId(null);
    setName('');
    setDepartmentAlisa("");
    setKind('dept');
    setLocation(undefined);
  }, []);

  /** 修正（選択した部門をフォームへ読み込む） */
  const handleEdit = useCallback((row: Department) => {
    setEditingId(row.departmentId);
    setDepartmentAlisa(row.departmentAlisa ?? "");
    setName(row.name);
    setKind(row.kind ?? 'dept');
    setLocation(row.location);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  /** 削除（参照がある場合は App 側で拒否される） */
   const handleDelete = useCallback(
    async (row: Department) => {
      setSaving(true);
      try {
        await deleteDepartment(year, row.departmentId);
        setDepartment((prev) =>
          prev.filter((d) => d.departmentId !== row.departmentId),
        );
        setEditingId((prev) => (prev === row.departmentId ? null : prev));
        message.success(
          messageInfo("I_KADOU_003", [
            row.location,
            kindLabelOf(row.kind),
            row.name,
          ]),
        );
        handleResetForm();
      } catch (err: any) {
        console.log("err.messageId =", err.messageId);
        console.log("err.params =", err.params);
        if (!notifySystemError(err)) {
          if (err.messageId === "E_KADOU_065" && Array.isArray(err.params)) {
            message.error(messageInfo("E_KADOU_065", err.params));
          }else {
            message.error(apiErrorMessage(err, messageInfo(err.messageId)));
          }
        }
      } finally {
        setSaving(false);
      }
    },
    [year, setDepartment, handleResetForm],
  );

  /** 新規登録 / 修正の実行（名称・拠点は必須） */
  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      message.warning(messageInfo("W_KADOU_037", ["部門名"]));
      return;
    }
    if (trimmed.length > 20) {
      message.warning(messageInfo("E_KADOU_102", ["部門名", "20"]));
      return;
    }
    if (departmentAlisa.trim().length > 20) {
      message.warning(messageInfo("E_KADOU_102", ["部門別名", "20"]));
      return;
    }
    if (!location) {
      message.warning(messageInfo("W_KADOU_038", ["拠点"]));
      return;
    }
    if (saving) return;

    const payload = {
      name: trimmed,
      departmentAlisa: departmentAlisa.trim() || "",
      location,
      kind,
    };
    setSaving(true);
    try {
      if (editingId) {
        const updated = await updateDepartment(
          year,
          editingId,
          payload,
          operatorId,
        );
        setDepartment((prev) =>
          prev.map((d) => (d.departmentId === editingId ? updated : d)),
        );
        message.success(
          messageInfo("I_KADOU_002", [location, kindLabelOf(kind), trimmed]),
        );
      } else {
        const created = await addDepartment(year, payload, operatorId);
        setDepartment((prev) => [...prev, created]);
        message.success(
          messageInfo("I_KADOU_001", [location, kindLabelOf(kind), trimmed]),
        );
      }
      handleResetForm();
    } catch (err) {
      if (!notifySystemError(err)) {
        message.error(apiErrorMessage(err, messageInfo("E_KADOU_077")));
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: TableColumnsType<Department> = useMemo(
    () => [
      {
        title: '名称',
        dataIndex: 'name',
        key: 'name',
        render: (_: string, row) =>
          departmentLabelOf(department, row.departmentId),
      },
      {
        title: '部門別名',
        dataIndex: 'departmentAlisa',
        key: 'departmentAlisa',
        render: (v: string | undefined) =>
          v && v.trim() ? v : <Text type="secondary">—</Text>,
      },
      {
        // 拠点（天津 / 済南）
        title: '拠点',
        dataIndex: 'location',
        key: 'location',
        render: (v: DepartmentLocation) =>
          v === 'TJ' ? <Tag color='cyan'>天津</Tag> : <Tag color='geekblue'>済南</Tag>,
      },
      {
        // 種別（部門 / 協力会社）。協力会社は稼働率統計の対象外
        title: '種別',
        dataIndex: 'kind',
        key: 'kind',
        render: (v: DepartmentKind | undefined) =>
          v === 'partner' ? (
            <Tag color='purple'>協力会社</Tag>
          ) : (
            <Tag>部門</Tag>
          ),
      },
      {
        title: '操作',
        key: 'action',
        align: 'center',
        render: (_, row) => (
          <Space size={0}>
            <Button
              type='link'
              size='small'
              icon={<EditOutlined />}
              onClick={() => handleEdit(row)}
            >
              修正
            </Button>
            <Popconfirm
              title='削除の確認'
              description={messageInfo("I_KADOU_004", [
                kindLabelOf(row.kind),
                row.name,
              ])}
              okText='削除'
              cancelText='キャンセル'
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(row)}
            >
              <Button type='text' danger size='small' icon={<DeleteOutlined />}>
                削除
              </Button>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [handleEdit, handleDelete, department],
  );

  return (
    <div className='screen-page'>
      {/* 画面ヘッダー */}
      <div className='screen-header'>
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　部門管理
          </Title>
          <Text type='secondary'>
            要員の「所属」・プロジェクトの「所属部門」として選択できる部門と協力会社を管理します。拠点（天津／済南）は必須で、済南稼働率統計は拠点が済南の部門のみを集計対象にします。部門名は同名可のため、同名部門がある場合は名称に部門IDを付けて表示します。協力会社は部門と平級の単位ですが、稼働率統計の対象外です。部門は、要員・プロジェクト・稼働表行から参照されている場合は削除できません。
          </Text>
        </div>
        <Tag color='orange'>フロント モック（バックエンド未接続）</Tag>
      </div>

      <div ref={formRef}>
        {/* 新規登録 / 修正フォーム */}
        <Card
          title={isEditing ? '部門／協力会社の修正' : '部門／協力会社の新規登録'}
          className='screen-card'
          extra={isEditing ? <Tag color='blue'>修正中</Tag> : undefined}
        >
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Space wrap align='end' size='middle'>
              <div>
                <div className='form-label'>種別</div>
                <Select
                  value={kind}
                  onChange={(v: DepartmentKind) => setKind(v)}
                  options={KIND_OPTIONS}
                  style={{ width: 140 }}
                />
              </div>
              <div>
                <div className='form-label'>名称（必須・同名可）</div>
                <Input
                  placeholder='例：人事部／協力会社B'
                  value={name}
                  maxLength={20}
                  onChange={(e) => setName(e.target.value)}
                  onPressEnter={handleSubmit}
                  style={{ width: 260 }}
                />
              </div>
              <div>
                <div className="form-label">部門別名</div>
                <Input
                  placeholder="例：TS_G1／AJ_G2"
                  value={departmentAlisa}
                  maxLength={20}
                  onChange={(e) => setDepartmentAlisa(e.target.value)}
                  onPressEnter={handleSubmit}
                  style={{ width: 260 }}
                  disabled={saving}
                />
              </div>
              <div>
                <div className='form-label'>拠点（必須）</div>
                <Select
                  placeholder='拠点を選択'
                  value={location}
                  onChange={(v: DepartmentLocation) => setLocation(v)}
                  options={LOCATION_OPTIONS}
                  style={{ width: 140 }}
                />
              </div>
            </Space>
            <div style={{ textAlign: 'right' }}>
              <Space size="middle">
                <Button
                type='primary'
                icon={isEditing ? <CheckOutlined /> : <PlusOutlined />}
                onClick={handleSubmit}
                >
                {isEditing ? '修正する' : '登録する'}
                </Button>
                {isEditing && <Button onClick={handleResetForm}>キャンセル</Button>}
                <Button type='text' onClick={handleResetForm}>
                  クリア
                </Button>
              </Space>
            </div>
          </Space>
        </Card>
      </div>

      {/* 一覧（名称と種別のみ表示。協力会社も同じ一覧） */}
      <Card
        title='部門一覧（協力会社を含む）'
        className='screen-card'
        style={{ marginTop: 12 }}
        extra={<Text type='secondary'>全 {department.length} 件</Text>}
      >
        <Spin spinning={loading}>
          <Table<Department>
            rowKey='departmentId'
            size='small'
            columns={columns}
            dataSource={department}
            rowClassName={(row) =>
              row.departmentId === editingId ? 'project-row-editing' : ''
            }
            pagination={{ 
              pageSize: 6, 
              size: 'small', 
              showSizeChanger: false, 
              total: department.length, 
              showTotal: (total, range) => `全${total}件 ${range[0]}～${range[1]}件を表示`}}
          />
        </Spin>
      </Card>
    </div>
  );
};

export default DepartmentManagementScreen;
