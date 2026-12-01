import type React from 'react';
import type { AuthUser } from '../types/user';

export interface UserManagementScreenProps {
  users: AuthUser[];
  setUsers: React.Dispatch<React.SetStateAction<AuthUser[]>>;
  currentUserId: string | null;
  year: number;
  allowManage: boolean;
  operatorId?: string | null;
  active: boolean;
}
