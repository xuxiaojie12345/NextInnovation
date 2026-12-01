import type { YearSelectItem } from './YearSelect.API';

export type YearSelectItemView = YearSelectItem & { hasData: boolean };

export interface YearSelectScreenProps {
  selectedYear: number;
  onSelect: (year: number) => void;
  active: boolean;
}
