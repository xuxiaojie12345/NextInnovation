import type { AuthUser } from '../types/user';

export interface LoginProps {
  onLogin: (user: AuthUser) => void;
}
