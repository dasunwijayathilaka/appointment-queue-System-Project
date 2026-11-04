export type Role = 'admin' | 'staff' | 'customer';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}
