import type React from 'react';
import type { Department } from '../WorkStatus/WorkStatusMode';

export interface DepartmentManagementScreenProps {
  year: number;
  departments: Department[];
  setDepartments: React.Dispatch<React.SetStateAction<Department[]>>;
  operatorId?: string | null;
  active: boolean;
}
