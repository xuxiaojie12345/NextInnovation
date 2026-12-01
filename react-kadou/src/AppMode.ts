export type PendingAction =
  | { type: 'year'; year: number }
  | { type: 'logout' }
  | null;
