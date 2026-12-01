import type { MenuProps } from 'antd';
import type { AuthUser } from '../types/user';

export type MenuKey =
  | 'year-select'
  | 'work-status'
  | 'personnel-info'
  | 'department-manage'
  | 'project-manage'
  | 'jinan-work-rate'
  | 'holiday-settings'
  | 'user-manage';

export interface AppMenuProps {
  activeKey: MenuKey;
  onSelect: (key: MenuKey) => void;
  user: AuthUser;
  departmentName?: string;
  onLogout: () => void;
  year: number;
  onYearChange: (year: number) => void;
}

export type AppMenuItem = NonNullable<MenuProps['items']>[number];
