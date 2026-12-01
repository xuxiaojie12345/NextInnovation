import type React from 'react';
import type { Department, Project } from '../WorkStatus/WorkStatusMode';

export interface ProjectFormValues {
  customer: string;
  caseName: string;
  team: string;
  subTeam: string;
  departmentId: string;
  projectCode: string;
  name: string;
  validFlg: boolean;
  educationFlg: boolean;
}

export interface ProjectManagementScreenProps {
  year: number;
  projects: Project[];
  setProjects: React.Dispatch<React.SetStateAction<Project[]>>;
  departments: Department[];
  operatorId?: string | null;
  active?: boolean;
}
