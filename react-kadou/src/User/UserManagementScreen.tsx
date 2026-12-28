import React, { useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  Input,
  message,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from "antd";
import type { TableColumnsType } from "antd";
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { AuthUser, UserRole } from "../data/mockUsers";
import type { Department } from "../WorkStatus/types";
import { departmentLabelOf } from "../data/departmentUtils";
import {
  departmentExists,
  normalizeUserDepartmentId,
} from "../data/departmentRules";
import { PASSWORD_MAX_LENGTH, validatePassword } from "../Login/passwordRules";
import {
  fetchUsers,
  createUserApi,
  updateUserApi,
  deleteUserApi,
} from "./UserManagement.API";
import "./UserManagementScreen.css";

const { Title, Text } = Typography;

/** 職級（ロール）の選択肢 */
const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: "bucho", label: "部長" },
  { value: "jigyo-bucho", label: "事業部長" },
  { value: "admin", label: "管理者" },
];

/** 職級（ロール）→ 表示名 */
const roleLabelOf = (role: UserRole): string =>
  ROLE_OPTIONS.find((r) => r.value === role)?.label ?? role;

/** 職級（ロール）→ Tag 色 */
const ROLE_COLOR: Record<UserRole, string> = {
  bucho: "blue",
  "jigyo-bucho": "geekblue",
  admin: "red",
};

interface UserManagementScreenProps {
  users: AuthUser[];
  setUsers: React.Dispatch<React.SetStateAction<AuthUser[]>>;
  currentUserId: string | null;
  departments: Department[];
  allowManage: boolean;
}

const UserManagementScreen: React.FC<UserManagementScreenProps> = ({
  users,
  setUsers,
  currentUserId,
  departments,
  allowManage,
}) => {
  const [userIdError, setUserIdError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [userId, setUserId] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<UserRole>("bucho");
  const [departmentId, setDepartmentId] = useState<string | undefined>(
    undefined,
  );
  const [password, setPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // 进入画面时从后端拉取用户列表
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchUsers(currentUserId)
      .then((list) => {
        if (!cancelled) setUsers(list);
      })
      .catch(() => {
        if (!cancelled) message.error("ユーザー一覧の取得に失敗しました。");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserId]);

  const isEditing = editingId !== null;

  const adminCount = useMemo(
    () => users.filter((u) => u.role === "admin").length,
    [users],
  );

  const deptOptions = departments.map((d) => ({
    value: d.departmentId,
    label: departmentLabelOf(departments, d.departmentId),
  }));

  const resetForm = () => {
    setEditingId(null);
    setUserId("");
    setName("");
    setRole("bucho");
    setDepartmentId(undefined);
    setPassword("");
    setPasswordError("");
  };

  const handleEdit = (user: AuthUser) => {
    setEditingId(user.userId);
    setUserId(user.userId);
    setName(user.name);
    setRole(user.role);
    setDepartmentId(user.departmentId);
    setPassword(user.password);
  };

  /** 登録（新規追加 / 更新） */
  const handleSubmit = async () => {
    const id = userId.trim();
    const nm = name.trim();

    if (!id) {
      message.error("ユーザーIDを入力してください。");
      return;
    }

    if (!/^[a-zA-Z0-9]+$/.test(id)) {
      setUserIdError("ユーザーIDは半角英数字のみ入力できます。");
      message.error("ユーザーIDは半角英数字のみ入力できます。");
      return;
    }
    if (!nm) {
      message.error("氏名を入力してください。");
      return;
    }
    // 半角校验
    if (!/^[\x20-\x7E]+$/.test(password)) {
      setPasswordError("パスワードは半角英数字と記号で入力してください。");
      message.error("パスワードは半角英数字と記号で入力してください。");
      return;
    }
    const passwordErrorMsg = validatePassword(password);
    if (passwordErrorMsg) {
      message.error(passwordErrorMsg);
      return;
    }
    if (users.some((u) => u.userId === id && u.userId !== editingId)) {
      message.error(`ユーザーID「${id}」は既に登録されています。`);
      return;
    }

    const normalizedDepartmentId = normalizeUserDepartmentId(
      departments,
      departmentId,
    );

    const payload = {
      userId: id,
      name: nm,
      role,
      departmentId: normalizedDepartmentId ?? null,
      password,
    };

    setSaving(true);
    try {
      if (isEditing && editingId) {
        const target = users.find((u) => u.userId === editingId);
        if (target?.role === "admin" && role !== "admin" && adminCount <= 1) {
          message.error("管理者が 1 名だけのため、降格できません。");
          return;
        }
        const updated = await updateUserApi(editingId, payload, currentUserId);
        setUsers((prev) =>
          prev.map((u) => (u.userId === editingId ? updated : u)),
        );
        message.success(`ユーザー「${nm}」を更新しました。`);
      } else {
        const created = await createUserApi(payload, currentUserId);
        setUsers((prev) => [...prev, created]);
        message.success(`ユーザー「${nm}」を追加しました。`);
      }
      resetForm();
    } catch (err) {
      const e = err as { message?: string };
      message.error(e?.message ?? "保存に失敗しました。");
    } finally {
      setSaving(false);
    }
  };

  /** 削除 */
  const handleDelete = async (user: AuthUser) => {
    if (user.userId === currentUserId) {
      message.error("ログイン中の自分自身は削除できません。");
      return;
    }
    if (user.role === "admin" && adminCount <= 1) {
      message.error("管理者が 1 名だけのため、削除できません。");
      return;
    }
    try {
      await deleteUserApi(user.userId, currentUserId);
      setUsers((prev) => prev.filter((u) => u.userId !== user.userId));
      message.success(`ユーザー「${user.name}」を削除しました。`);
      if (editingId === user.userId) resetForm();
    } catch (err) {
      const e = err as { message?: string };
      message.error(e?.message ?? "削除に失敗しました。");
    }
  };

  const columns: TableColumnsType<AuthUser> = [
    {
      title: "ユーザーID",
      dataIndex: "userId",
      key: "userId",
      width: 150,
      render: (v: string, row) => (
        <Space size={4}>
          <UserOutlined />
          <span>{v}</span>
          {row.userId === currentUserId && <Tag color="green">ログイン中</Tag>}
        </Space>
      ),
    },
    { title: "氏名", dataIndex: "name", key: "name", width: 160 },
    {
      title: "職級",
      dataIndex: "role",
      key: "role",
      width: 120,
      render: (_: unknown, row) => (
        <Tag color={ROLE_COLOR[row.role]}>{roleLabelOf(row.role)}</Tag>
      ),
    },
    {
      title: "所属部門",
      dataIndex: "departmentId",
      key: "departmentId",
      width: 160,
      className: "dept-column",
      render: (v?: string) =>
        v && departmentExists(departments, v)
          ? departmentLabelOf(departments, v)
          : "（全部門）",
    },
    {
      title: "パスワード",
      dataIndex: "password",
      key: "password",
      width: 150,
      ellipsis: true,
    },
    {
      title: "操作",
      key: "action",
      width: 160,
      render: (_: unknown, row) => (
        <Space>
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={() => handleEdit(row)}
          >
            編集
          </Button>
          <Popconfirm
            title="ユーザー削除の確認"
            description={`「${row.name}」を削除しますか？`}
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
  ];

  if (!allowManage) {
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
            ユーザー自体は全年度共通ですが、所属部門は選択中の年度の部門マスタを参照します。
          </Text>
        </div>
        <Tag color="red">管理者のみ</Tag>
      </div>

      <Card
        className="screen-card"
        title={isEditing ? "ユーザーの変更" : "ユーザーの追加"}
        style={{ marginTop: 12 }}
      >
        <div className="user-form">
          <div className="form-field">
            <span className="form-label">ユーザーID</span>
            <Input
              value={userId}
              placeholder="例：user01"
              maxLength={6}
              status={userIdError ? "error" : ""}
              onChange={(e) => {
                const val = e.target.value;
                setUserId(val);

                // 只允许半角英数字；其他内容都算非法
                if (!/^[a-zA-Z0-9]*$/.test(val)) {
                  setUserIdError("ユーザーIDは半角英数字のみ入力できます。");
                  message.error("ユーザーIDは半角英数字のみ入力できます。");
                } else {
                  setUserIdError("");
                }
              }}
            />
          </div>
          <div className="form-field">
            <span className="form-label">氏名</span>
            <Input
              value={name}
              placeholder="例：山田 一郎"
              maxLength={10}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="form-field">
            <span className="form-label">職級</span>
            <Select
              value={role}
              options={ROLE_OPTIONS}
              onChange={(v) => setRole(v)}
              style={{ width: "100%" }}
            />
          </div>
          <div className="form-field">
            <span className="form-label">所属部門</span>
            <Select
              value={departmentId}
              options={deptOptions}
              allowClear
              placeholder="（未選択＝全部門）"
              onChange={(v?: string) => setDepartmentId(v)}
              style={{ width: "100%" }}
            />
            {departmentId && !departmentExists(departments, departmentId) && (
              <Text type="warning">
                選択中の所属部門は選択中の年度に存在しません。保存すると「全部門」になります。
              </Text>
            )}
          </div>
          <div className="form-field">
            <span className="form-label">パスワード</span>
            <Input.Password
              value={password}
              maxLength={PASSWORD_MAX_LENGTH}
              status={passwordError ? "error" : ""}
              onChange={(e) => {
                const val = e.target.value;
                setPassword(val);

                // 半角英数字 + 半角記号のみ許可
                if (!/^[\x20-\x7E]*$/.test(val)) {
                  setPasswordError(
                    "パスワードは半角英数字と記号で入力してください。",
                  );
                  message.error(
                    "パスワードは半角英数字と記号で入力してください。",
                  );
                } else {
                  setPasswordError("");
                }
              }}
            />
          </div>
          <Space className="user-form-actions">
            <Button
              type="primary"
              icon={<PlusOutlined />}
              loading={saving}
              onClick={handleSubmit}
            >
              {isEditing ? "更新" : "追加"}
            </Button>
            <Button onClick={resetForm}>クリア</Button>
          </Space>
        </div>
      </Card>

      <Card
        className="screen-card"
        title={`ユーザー一覧（${users.length} 名）`}
        style={{ marginTop: 12 }}
      >
        <Table<AuthUser>
          className="user-management-table"
          rowKey="userId"
          size="small"
          columns={columns}
          dataSource={users}
          pagination={false}
          loading={loading}
          scroll={{ x: "max-content" }}
        />
      </Card>
    </div>
  );
};

export default UserManagementScreen;
