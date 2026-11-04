export type AppointmentStatus = 'scheduled' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';

export interface Service {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  capacity_per_slot: number;
  active: boolean;
  created_at?: string;
  upcoming_count?: number;
}

export interface Appointment {
  id: string;
  service_id: string;
  customer_id: string;
  booked_by: string;
  slot_date: string;
  slot_time: string;
  status: AppointmentStatus;
  is_walk_in: boolean;
  notes: string;
  checked_in_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
  checked_in_by?: string | null;
  created_at: string;
  updated_at: string;
  service_name: string;
  duration_minutes: number;
  capacity_per_slot: number;
  customer_name: string;
  customer_email: string;
  booked_by_name: string;
  checkedin_by_name?: string | null;
}

export interface SlotAvailability {
  time: string;
  booked: number;
  capacity: number;
  available: boolean;
}

export interface QueueEntry {
  id: string;
  slot_time: string;
  is_walk_in: boolean;
  checked_in_at?: string | null;
  started_at?: string | null;
  notes?: string;
  service_name: string;
  customer_name: string;
  customer_email?: string;
}

export interface QueueState {
  date: string;
  current: QueueEntry | null;
  waiting: QueueEntry[];
  scheduled: QueueEntry[];
  served: { status: string; count: number }[];
}

export interface DashboardData {
  role: 'admin' | 'staff' | 'customer';
  totals: {
    today_total: number;
    waiting: number;
    in_progress: number;
    completed: number;
    no_show: number;
    cancelled: number;
    upcoming: number;
  };
  byService: { name: string; count: number }[];
  nextUp: {
    id: string;
    slot_date: string;
    slot_time: string;
    status: AppointmentStatus;
    is_walk_in: boolean;
    service_name: string;
    customer_name: string;
  }[];
  recent: { id: string; status: AppointmentStatus; updated_at: string; slot_date: string; slot_time: string; service_name: string; customer_name: string }[];
}

export interface Customer {
  id: string;
  email: string;
  displayName: string;
  isActive: boolean;
}

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'staff' | 'customer';
  isActive?: boolean;
}
