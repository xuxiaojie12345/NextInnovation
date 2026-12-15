import { httpRequest } from "../utils/http";
import type { AuthUser, UserRole } from "../data/mockUsers";

/** 前端角色 → 数据库 yakushoku_kubun 数字码 */
const ROLE_TO_KUBUN: Record<UserRole, string> = {
  bucho: "0",
  admin: "1",
  "jigyo-bucho": "2",
};

/** 后端 User 响应（字段以 app/schemas/user.py 为准，先按前端模型写） */
export interface UserApiResponse {
  userId: string;
  name: string;
  role: string;
  roleLabel?: string | null;
  departmentId?: string | null;
  password?: string | null;
}

/** 新增/更新请求体（字段以 UserCreate / UserUpdate 为准） */
export interface UserPayload {
  userId?: string;
  name: string;
  role: UserRole;
  departmentId?: string | null;
  password?: string;
}

/** 后端角色码 → 前端 UserRole。
 *  若后端直接存 bucho/admin/jigyo-bucho，下面映射也能兼容；
 *  若后端存 0/1/2（和登录接口 yakushokukubun 一致），也能转成前端角色。 */
const KUBUN_TO_ROLE: Record<string, UserRole> = {
  "0": "bucho",
  "1": "admin",
  "2": "jigyo-bucho",
  bucho: "bucho",
  admin: "admin",
  "jigyo-bucho": "jigyo-bucho",
};

const ROLE_LABEL: Record<UserRole, string> = {
  bucho: "部長",
  "jigyo-bucho": "事業部長",
  admin: "管理者",
};

/** 后端响应 → 前端 AuthUser */
function toAuthUser(raw: UserApiResponse): AuthUser {
  const role = KUBUN_TO_ROLE[String(raw.role)] ?? "bucho";
  return {
    userId: raw.userId,
    name: raw.name,
    role,
    roleLabel: raw.roleLabel ?? ROLE_LABEL[role],
    departmentId: raw.departmentId ?? undefined,
    // 后端一般不回传密码；没有就给空串，避免表格显示 undefined
    password: raw.password ?? "",
  };
}

/** 操作人 ID 放到 X-User-Id 请求头（后端 add/update 用） */
function authHeaders(currentUserId?: string | null): Record<string, string> {
  return currentUserId ? { "X-User-Id": currentUserId } : {};
}

/** GET /api/users/select ユーザー一覧 */
export async function fetchUsers(
  currentUserId?: string | null,
): Promise<AuthUser[]> {
  const list = await httpRequest<UserApiResponse[]>("/api/users/select", {
    method: "GET",
    headers: authHeaders(currentUserId),
  });
  return list.map(toAuthUser);
}

/** POST /api/users/insert 追加 */
export async function createUserApi(
  payload: UserPayload,
  currentUserId?: string | null,
): Promise<AuthUser> {
  const raw = await httpRequest<UserApiResponse>("/api/users/insert", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(currentUserId),
    },
    body: payload,
  });
  return toAuthUser(raw);
}

/** PUT /api/users/update/{userId} 更新 */
export async function updateUserApi(
  userId: string,
  payload: UserPayload,
  currentUserId?: string | null,
): Promise<AuthUser> {
  const raw = await httpRequest<UserApiResponse>(
    `/api/users/update/${encodeURIComponent(userId)}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(currentUserId),
      },
      body: payload,
    },
  );
  return toAuthUser(raw);
}

/** DELETE /api/users/delete/{userId} 删除 */
export async function deleteUserApi(
  userId: string,
  currentUserId?: string | null,
): Promise<void> {
  await httpRequest<{ code: number }>(
    `/api/users/delete/${encodeURIComponent(userId)}`,
    {
      method: "DELETE",
      headers: authHeaders(currentUserId),
    },
  );
}
