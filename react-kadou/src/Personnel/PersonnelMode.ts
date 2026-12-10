import type { Personnel } from "../WorkStatus/WorkStatusMode";
import type { PersonnelImportRow } from "./personnelImport";

export interface PersonnelInfoScreenProps {
  year: number;
  personnel: Personnel[];
  operatorId?: string | null;
  onSubmit: (values: {
    employeeNo: string;
    name: string;
    departmentId: string;
    role: string;
  }) => void;
  onImport: (rows: PersonnelImportRow[]) => void;
  onDelete: (employeeNo: string) => void;
  hasWorkData?: (employeeNo: string) => boolean;
  active?: boolean;
}

export interface fetchPersonnelCountResponse {
  totalDeptAll: number;
  totalDeptTJ: number;
  totalPartner: number;
}
