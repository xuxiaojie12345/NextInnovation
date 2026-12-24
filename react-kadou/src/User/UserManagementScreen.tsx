import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
} from "antd";
import type { TableColumnsType } from "antd";
import {
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { AuthUser, UserRole } from "../types/user";
import type { Department } from "../WorkStatus/WorkStatusMode";
import { ROLE_OPTIONS, roleLabelOf } from "../constants/options";
import {
  departmentLabelOf,
  findDepartment,
} from "../Department/departmentUtils";
import { fetchDepartments } from "../Department/DepartmentManagement.API";
import { messageInfo } from "../constants/messages";
import { apiErrorMessage } from "../utils/errorMessage";
import { notifySystemError } from "../utils/systemError";
import { validatePassword, PASSWORD_MAX_LENGTH } from "../Login/passwordRules";
import {
  addUser,
  deleteUser,
  fetchUsers,
  updateUser,
} from "./UserManagement.API";
import "./UserManagementScreen.css";
import type { UserManagementScreenProps } from "./UserManagementMode";

const { Title, Text } = Typography;

/** フロントエンドチェックのエラー（該当入力項目の直下に表示する） */
interface FieldErrors {
  userId?: string;
  name?: string;
  password?: string;
}

/** 職級（ロール）→ Tag 色 */
const ROLE_COLOR: Record<UserRole, string> = {
  bucho: "blue",
  "jigyo-bucho": "geekblue",
  admin: "red",
};

/**
 * ユーザー管理 画面（管理者のみ）
 *
 * ログインユーザーの 追加 / 変更 / 削除 と職級（部長・事業部長・管理者）の設定を行う。
 * ※ユーザー自体は全年度共通。所属部門は選択中年度の部門マスタを参照する。
 * データはバックエンド（jn_user_table）から取得・保存する。
 */
const UserManagementScreen: React.FC<UserManagementScreenProps> = ({
  users,
  setUsers,
  currentUserId,
  year,
  allowManage,
  operatorId,
  active,
}) => {
  // 編集中のユーザーID（null = 新規追加モード / '' = 未選択）
  const [editingId, setEditingId] = useState<string | null>(null);
  // フォーム
  const [userId, setUserId] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<UserRole>("bucho");
  const [departmentId, setDepartmentId] = useState<string | undefined>(
    undefined,
  );
  const [password, setPassword] = useState("");
  // 初期データのロード中フラグ
  const [loading, setLoading] = useState(false);
  // 登録 / 修正 / 削除の実行中フラグ（二重送信防止）
  const [saving, setSaving] = useState(false);
  // フロントエンドチェックのエラー（該当項目の下に表示する）
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // 所属部門マスタ（DBから取得。App のモックには dept-0001 形式で id が一致しないため、
  // 他の画面と同じく DB から取り直す）。
  const [deptMaster, setDeptMaster] = useState<Department[]>([]);
  const [loadingDepartments, setLoadingDepartments] = useState(true);
  // 最新の setUsers を保持する ref（setUsers はストア更新のたびに再生成されるため）
  const setUsersRef = useRef(setUsers);
  setUsersRef.current = setUsers;

  const isEditing = editingId !== null;

  // この画面が表示されたときにバックエンドからユーザー一覧を取得する
  useEffect(() => {
    if (!active) return;
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const list = await fetchUsers();
        if (alive) setUsersRef.current(list);
      } catch (err) {
        if (!notifySystemError(err)) {
          if (alive)
            message.error(apiErrorMessage(err, messageInfo("E_KADOU_076")));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // 依存は active。setUsers は ref 経由で常に最新を参照する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // 年度が変わったとき・この画面が表示中になったときに所属部門マスタをDBから取り直す。
  // ※App の departments はモック（dept-0001 形式）で DB の department_id と一致しない
  //   ため、プロジェクト管理画面と同じく DB から取得したものを利用する。
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setLoadingDepartments(true);
    fetchDepartments(year)
      .then((list) => {
        if (alive) setDeptMaster(list);
      })
      .catch(() => {
        if (alive) setDeptMaster([]);
      })
      .finally(() => {
        if (alive) setLoadingDepartments(false);
      });
    return () => {
      alive = false;
    };
  }, [year, active]);

  // 管理者の人数（最後の管理者を守るため）
  const adminCount = useMemo(
    () => users.filter((u) => u.role === "admin").length,
    [users],
  );

  // 所属部門の選択肢。
  // DB から取得した部門マスタ（deptMaster）をそのまま利用する。
  // 部門名に一意制約はないため、同名部門がある場合は部門管理画面と同じく
  // departmentLabelOf で「部門名（部門ID）」を付けて区別する。
  const deptOptions = useMemo(
    () =>
      deptMaster.map((d) => ({
        value: d.departmentId,
        label: departmentLabelOf(deptMaster, d.departmentId),
      })),
    [deptMaster],
  );

  /** フォームの初期化 */
  const resetForm = useCallback(() => {
    setEditingId(null);
    setUserId("");
    setName("");
    setRole("bucho");
    setDepartmentId(undefined);
    setPassword("");
    setFieldErrors({});
  }, []);

  /** 行の編集開始 */
  const handleEdit = useCallback(
    (user: AuthUser) => {
      setEditingId(user.userId);
      setUserId(user.userId);
      setName(user.name);
      setRole(user.role);
      // 部門IDが空、または部門マスタに存在しない場合は未選択（全部門）として表示する
      setDepartmentId(
        user.departmentId &&
          deptOptions.some((o) => o.value === user.departmentId)
          ? user.departmentId
          : undefined,
      );
      setPassword(user.password);
      setFieldErrors({});
    },
    [deptOptions],
  );

  /** 入力時に該当項目のエラーを消す */
  const clearFieldError = useCallback((key: keyof FieldErrors) => {
    setFieldErrors((prev) =>
      prev[key] ? { ...prev, [key]: undefined } : prev,
    );
  }, []);

  /** 登録（新規追加 / 更新） */
  const handleSubmit = useCallback(async () => {
    const id = userId.trim();
    const nm = name.trim();
    // フロントエンドのみのチェック結果は、画面上部のトーストではなく
    // 該当入力項目の直下に表示する（ログイン画面と同じ位置）。
    const nextErrors: FieldErrors = {};
    if (!id) {
      nextErrors.userId = messageInfo("W_KADOU_040");
    } else if (!/^[A-Za-z0-9]+$/.test(id)) {
      // ユーザーIDは半角英数字のみ許可（最大5文字。maxLengthで入力は制限済み）
      nextErrors.userId = messageInfo("W_KADOU_039");
    }
    if (!nm) nextErrors.name = messageInfo("W_KADOU_037", ["氏名"]);
    // パスワード：ログイン画面と同じ検証ルール（必須・最大50文字・半角英数+記号のみ）
    const pwdMsg = validatePassword(password);
    if (pwdMsg) nextErrors.password = pwdMsg;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (saving) return;

    setSaving(true);
    try {
      if (isEditing && editingId) {
        const target = users.find((u) => u.userId === editingId);
        // 最後の管理者を降格させない
        if (target?.role === "admin" && role !== "admin" && adminCount <= 1) {
          message.error(messageInfo("E_KADOU_067"));
          return;
        }
        const updated = await updateUser(
          editingId,
          {
            name: nm,
            role,
            departmentId,
            password: password || "",
          },
          operatorId,
        );
        setUsers((prev) =>
          prev.map((u) => (u.userId === editingId ? updated : u)),
        );
        message.success(messageInfo("E_KADOU_070", [nm]));
      } else {
        const created = await addUser(
          {
            userId: id,
            name: nm,
            role,
            departmentId,
            password: password || "",
          },
          operatorId,
        );
        setUsers((prev) => [...prev, created]);
        message.success(messageInfo("E_KADOU_071", [nm]));
      }
      resetForm();
    } catch (err) {
      if (!notifySystemError(err)) {
        message.error(apiErrorMessage(err, messageInfo("E_KADOU_076")));
      }
    } finally {
      setSaving(false);
    }
  }, [
    userId,
    name,
    role,
    password,
    departmentId,
    saving,
    isEditing,
    editingId,
    users,
    adminCount,
    setUsers,
    operatorId,
    resetForm,
  ]);

  /** 削除 */
  const handleDelete = useCallback(
    async (user: AuthUser) => {
      if (user.userId === currentUserId) {
        message.error(messageInfo("E_KADOU_069"));
        return;
      }
      if (user.role === "admin" && adminCount <= 1) {
        message.error(messageInfo("E_KADOU_068"));
        return;
      }
      if (saving) return;
      setSaving(true);
      try {
        await deleteUser(user.userId);
        setUsers((prev) => prev.filter((u) => u.userId !== user.userId));
        if (editingId === user.userId) resetForm();
        message.success(messageInfo("E_KADOU_072", [user.name]));
      } catch (err) {
        if (!notifySystemError(err)) {
          message.error(apiErrorMessage(err, messageInfo("E_KADOU_076")));
        }
      } finally {
        setSaving(false);
      }
    },
    [currentUserId, adminCount, saving, setUsers, editingId, resetForm],
  );

  const columns: TableColumnsType<AuthUser> = useMemo(
    () => [
      {
        title: "ユーザーID",
        dataIndex: "userId",
        key: "userId",
        width: 150,
        render: (v: string, row) => (
          <Space size={4}>
            <UserOutlined />
            <span>{v}</span>
            {row.userId === currentUserId && (
              <Tag color="green">ログイン中</Tag>
            )}
          </Space>
        ),
      },
      { title: "氏名", dataIndex: "name", key: "name", width: 160 },
      {
        title: "職級",
        dataIndex: "role",
        key: "role",
        width: 100,
        render: (_: unknown, row) => (
          <Tag color={ROLE_COLOR[row.role]}>{roleLabelOf(row.role)}</Tag>
        ),
      },
      {
        title: "所属部門",
        dataIndex: "departmentId",
        key: "departmentId",
        width: 165,
        render: (v?: string) => {
          if (!v) return "（全部門）";
          if (findDepartment(deptMaster, v)) {
            return departmentLabelOf(deptMaster, v);
          }
          return "（全部門）";
        },
      },
      {
        title: "パスワード",
        dataIndex: "password",
        key: "password",
        width: 160,
        ellipsis: { showTitle: true },
      },
      {
        title: "操作",
        key: "action",
        width: 160,
        render: (_: unknown, row) => (
          <Space>
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEdit(row)}
              disabled={saving}
            >
              修正
            </Button>
            <Popconfirm
              title="ユーザー削除の確認"
              description={`「${row.name}」を削除しますか？`}
              okText="削除"
              cancelText="キャンセル"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(row)}
            >
              <Button
                type="text"
                danger
                size="small"
                icon={<DeleteOutlined />}
                disabled={saving}
              >
                削除
              </Button>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [currentUserId, handleEdit, handleDelete, saving, deptMaster],
  );

  // ログインユーザーの職級は、この画面が保持する users（最新）を優先する。
  // この画面で自分の職級を非管理者へ更新した場合も、即座に「権限なし」表示へ切り替える。
  // （users に自分がまだ読み込まれていない場合は、ログイン時の allowManage を使う）
  const loggedInUser = currentUserId
    ? users.find((u) => u.userId === currentUserId)
    : undefined;
  const canManage = loggedInUser ? loggedInUser.role === "admin" : allowManage;

  if (!canManage) {
    return (
      <div className="screen-page">
        <div className="screen-header">
          <div>
            <Title level={4} style={{ margin: 0 }}>
              ユーザー管理
            </Title>
            <Text type="secondary">この画面は管理者のみ利用できます。</Text>
          </div>
        </div>
        <Card className="screen-card" style={{ marginTop: 12 }}>
          <Text type="danger">
            権限がありません。管理者アカウントでログインしてください。
          </Text>
        </Card>
      </div>
    );
  }

  return (
    <div className="screen-page">
      <div className="screen-header">
        <div>
          <Title level={4} style={{ margin: 0 }}>
            ユーザー管理
          </Title>
          <Text type="secondary">
            ログインユーザーの追加・変更・削除と、職級（部長｜事業部長｜管理者）の設定を行います。
            この画面の内容は年度に依存しません。
          </Text>
        </div>
        <Tag color="red">管理者のみ</Tag>
      </div>

      {/* 登録フォーム */}
      <Card
        className="screen-card"
        title={isEditing ? "ユーザーの変更" : "ユーザーの追加"}
        style={{ marginTop: 12 }}
      >
        <div className="user-form">
          <div className="form-field">
            <span className="form-label">ユーザーID</span>
            {/* 入力欄とエラー文を同じブロックの通常フローに置いて間隔を揃える */}
            <div className="user-form-control">
              <Input
                autoComplete="new-userId"
                value={userId}
                placeholder="例：adm01"
                maxLength={5}
                status={fieldErrors.userId ? "error" : undefined}
                onChange={(e) => {
                  setUserId(e.target.value);
                  clearFieldError("userId");
                }}
                disabled={saving || isEditing}
              />
              {fieldErrors.userId && (
                <div className="field-error">{fieldErrors.userId}</div>
              )}
            </div>
          </div>
          <div className="form-field">
            <span className="form-label">氏名</span>
            <div className="user-form-control">
              <Input
                value={name}
                placeholder="例：山田　一郎"
                maxLength={10}
                status={fieldErrors.name ? "error" : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  clearFieldError("name");
                }}
                disabled={saving}
              />
              {fieldErrors.name && (
                <div className="field-error">{fieldErrors.name}</div>
              )}
            </div>
          </div>
          <div className="form-field">
            <span className="form-label">職級</span>
            <Select
              value={role}
              options={ROLE_OPTIONS}
              onChange={(v: UserRole) => setRole(v)}
              style={{ width: "100%" }}
              disabled={saving}
            />
          </div>
          <div className="form-field">
            <span className="form-label">所属部門</span>
            <Select
              value={departmentId}
              options={deptOptions}
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="（未選択＝全部門）"
              notFoundContent={
                loadingDepartments
                  ? "読み込み中..."
                  : "部門が登録されていません"
              }
              onChange={(v?: string) => setDepartmentId(v)}
              // 選択した部門名が長くても幅が広がらないよう固定幅にする
              style={{ width: 260 }}
              disabled={saving || loadingDepartments}
            />
          </div>
          <div className="form-field">
            <span className="form-label">パスワード</span>
            <div className="user-form-control">
              <Input.Password
                placeholder="例：password123"
                autoComplete="new-password"
                value={password}
                maxLength={PASSWORD_MAX_LENGTH}
                status={fieldErrors.password ? "error" : undefined}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearFieldError("password");
                }}
                disabled={saving}
              />
              {fieldErrors.password && (
                <div className="field-error">{fieldErrors.password}</div>
              )}
            </div>
          </div>
          <div className="user-form-actions">
            {/* 入力欄と高さを揃えるための見出し行（ラベルと同じ高さを確保する） */}
            <span className="form-label" aria-hidden="true">
              &nbsp;
            </span>
            <Space>
              <Button
                type="primary"
                icon={isEditing ? <CheckOutlined /> : <PlusOutlined />}
                onClick={handleSubmit}
                loading={saving}
              >
                {isEditing ? "更新" : "登録"}
              </Button>
              <Button onClick={resetForm} disabled={saving}>
                クリア
              </Button>
            </Space>
          </div>
        </div>
        <Text type="secondary" className="user-note">
          ※
          部長は「所属部門」を設定すると、ログイン直後にその部門で絞り込まれます（未設定＝全部門）。
          パスワードは保存対象です（バックエンドで管理）。
        </Text>
      </Card>

      {/* 一覧 */}
      <Card
        className="screen-card"
        title={`ユーザー一覧（${users.length} 名）`}
        style={{ marginTop: 12 }}
      >
        <Spin spinning={loading}>
          <Table<AuthUser>
            rowKey="userId"
            size="small"
            tableLayout="fixed"
            columns={columns}
            dataSource={users}
            scroll={{ x: 895 }}
            pagination={false}
          />
        </Spin>
      </Card>
    </div>
  );
};

export default UserManagementScreen;
