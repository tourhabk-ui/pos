/**
 * Typed interfaces for PostgreSQL query results.
 * Usage: await query<UsersRow>('SELECT ...', params)
 *
 * Note: numeric/decimal columns come back as `string` from pg driver.
 * Use Number() / parseFloat() / parseInt() at the call site.
 */

import type { TripDayPlan, TripParty, TripChoices, TripWarning } from '@/lib/trips/trip-schema';

// ──────────────────────────────────────────────────────────
// Generic helpers
// ──────────────────────────────────────────────────────────

/** Simple COUNT(*) result */
export interface CountRow {
  count: string;
}

/** Simple total / revenue aggregation */
export interface TotalRow {
  total: string;
}

export interface RevenueRow {
  revenue: string;
}

// ──────────────────────────────────────────────────────────
// Auth / Users
// ──────────────────────────────────────────────────────────

export interface UsersRow {
  id: string;
  email: string;
  name: string;
  role: string;
  password_hash: string;
  preferences: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date | null;
  mfa_enabled?: boolean;
  mfa_secret?: string | null;
}

export interface UsersAdminRow extends Omit<UsersRow, 'password_hash'> {
  bookings_count: string;
  total_spent: string;
}

export interface UsersCreateRow {
  id: string;
  email: string;
  name: string;
  role: string;
  created_at: Date;
}

// ──────────────────────────────────────────────────────────
// Admin Dashboard
// ──────────────────────────────────────────────────────────

export interface DashboardMetricsRow {
  current_bookings: string;
  previous_bookings: string;
  current_revenue: string;
  previous_revenue: string;
  current_users: string;
  previous_users: string;
  total_users: string;
  users_with_bookings: string;
  conversion_rate: string;
  previous_conversion_rate: string;
}

// Графики аналитики. Даты приходят строками (to_char в SQL), а не Date:
// клиент рисует подписи из 'YYYY-MM' и 'YYYY-MM-DD' напрямую, и промежуточная
// сериализация Date через JSON только добавляла бы расхождение форматов.
export interface RevenueChartRow {
  /** 'YYYY-MM' */
  month: string;
  revenue: string;
}

export interface CategoryCountRow {
  category: string;
  count: string;
}

export interface UserGrowthRow {
  /** 'YYYY-MM-DD' */
  date: string;
  count: string;
}

export interface TopTourRow {
  id: string;
  title: string;
  bookings: string;
  revenue: string;
}

export interface ActivityRow {
  id: string;
  type: string;
  title: string;
  description: string;
  timestamp: Date;
  user_id: string | null;
  user_name: string | null;
  user_avatar: string | null;
}

// ──────────────────────────────────────────────────────────
// Admin Stats
// ──────────────────────────────────────────────────────────

export interface RoleCountRow {
  role: string;
  count: string;
}

export interface DailyCountRow {
  date: Date;
  count: string;
}

export interface DailyRevenueRow {
  date: Date;
  revenue: string;
}

export interface TopTourStatsRow {
  id: string;
  name: string;
  bookings: string;
}

export interface TopOperatorRow {
  id: string;
  name: string;
  revenue: string;
  bookings: string;
}

// ──────────────────────────────────────────────────────────
// Admin Bookings
// ──────────────────────────────────────────────────────────

export interface BookingAdminRow {
  id: string;
  booking_date: Date | null;
  date: Date;
  participants: number;
  base_total_price: string;
  final_price: string | null;
  total_price: string;
  booking_status: string;
  status: string;
  payment_status: string;
  special_requests: string | null;
  created_at: Date;
  updated_at: Date;
  tour_name: string;
  user_name: string | null;
  user_email: string | null;
  booking_day?: string | null;
  created_at_utc?: string;
  tourist_name?: string | null;
  tourist_email?: string | null;
  tourist_phone?: string | null;
}

// ──────────────────────────────────────────────────────────
// Admin Finance
// ──────────────────────────────────────────────────────────

export interface FinanceMetricsRow {
  total_transactions: string;
  total_revenue: string;
  avg_transaction: string;
  unique_customers: string;
}

export interface DailyFinanceRow {
  date: Date;
  transactions: string;
  revenue: string;
}

export interface RevenueByTypeRow {
  booking_type: string;
  transactions: string;
  revenue: string;
}

export interface PendingPayoutsRow {
  pending_count: string;
  pending_amount: string;
}

export interface RecentTransactionRow {
  id: string;
  amount: string;
  currency: string;
  status: string;
  created_at: Date;
  booking_type: string;
  service_name: string | null;
  customer_name: string | null;
}

// ──────────────────────────────────────────────────────────
// Admin Finance Payouts
// ──────────────────────────────────────────────────────────

export interface PayoutAdminRow {
  id: string;
  partner_id: string;
  partner_name: string;
  partner_email: string | null;
  // У батча operator_payouts нет одной брони/услуги — честно null.
  booking_id: string | number | null;
  booking_type: string;
  service_name: string | null;
  amount: string;
  currency: string;
  status: string;
  created_at: Date;
  completed_at: Date | null;
  failure_reason: string | null;
}

export interface PayoutStatsRow {
  total_payouts: string;
  completed_payouts: string;
  pending_payouts: string;
  total_paid: string;
  pending_amount: string;
}

export interface PayoutCreateRow {
  id: string;
  status: string;
  created_at: Date;
}

// ──────────────────────────────────────────────────────────
// Admin Tours
// ──────────────────────────────────────────────────────────

export interface TourAdminRow {
  id: string;
  name: string;
  description: string;
  difficulty: string;
  duration: number;
  price: string;
  currency: string;
  operator_id: string;
  is_active: boolean;
  rating: string;
  review_count: string;
  created_at: Date;
  updated_at: Date;
  operator_name: string | null;
  images: (string | null)[];
  bookings_count: string;
}

export interface TourUpdateRow {
  id: string;
  name: string;
  is_active: boolean;
  updated_at: Date;
}

// ──────────────────────────────────────────────────────────
// Admin Content: Partners
// ──────────────────────────────────────────────────────────

export interface PartnerAdminRow {
  id: string;
  name: string;
  category: string;
  description: string | null;
  contact: Record<string, unknown> | null;
  rating: string;
  review_count: string;
  is_verified: boolean;
  created_at: Date;
  updated_at: Date;
  logo_url: string | null;
}

// ──────────────────────────────────────────────────────────
// Admin Content: Reviews
// ──────────────────────────────────────────────────────────

/**
 * Строка админской модерации отзывов — из `reviews`.
 *
 * `reviews` держит отзывы о МАРШРУТАХ и МЕСТАХ: её `tour_id` это uuid с
 * `ark_id` маршрута, а `place_id` — ссылка на `places.ark_id` (миграция 162).
 * Отзывы о ТУРАХ живут в `operator_tour_reviews`.
 */
export interface ReviewAdminRow {
  id: string;
  user_id: string;
  /** ark_id МАРШРУТА, вопреки имени колонки. */
  tour_id: string;
  rating: string;
  comment: string | null;
  is_verified: boolean;
  /** Скрыт, ждёт модератора (миграция 1540). */
  is_hidden?: boolean;
  created_at: Date;
  user_name: string | null;
  /** Название маршрута или места, о котором отзыв. */
  subject_name: string | null;
}

// ──────────────────────────────────────────────────────────
// Admin Settings
// ──────────────────────────────────────────────────────────

export interface SystemSettingRow {
  key: string;
  value: string;
  description: string | null;
  category: string;
  updated_at: Date;
}

export interface EmailTemplateRow {
  id: string;
  name: string;
  subject: string;
  type: string;
  html_content: string;
  text_content: string;
  variables: string[] | string; // JSONB: node-postgres отдаёт массив; string — legacy TEXT
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface EmailTemplateCreateRow {
  id: string;
  created_at: Date;
}

export interface EmailTemplateUpdateRow {
  id: string;
  updated_at: Date;
}

// ──────────────────────────────────────────────────────────
// Admin Users [id]
// ──────────────────────────────────────────────────────────

export interface UserDetailRow {
  id: string;
  email: string;
  name: string;
  role: string;
  preferences: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date | null;
  bookings_count: string;
  total_spent: string;
}

export interface UserCheckRow {
  id: string;
  role: string;
}

export interface UserUpdateRow {
  id: string;
  email: string;
  name: string;
  role: string;
  updated_at: Date;
}

// ──────────────────────────────────────────────────────────
// Bookings (user-facing)
// ──────────────────────────────────────────────────────────

export interface BookingMyRow {
  id: string;
  date: Date;
  participants: number;
  total_price: string;
  status: string;
  payment_status: string;
  special_requests: string | null;
  created_at: Date;
  updated_at: Date;
  tour_id: string;
  tour_name: string;
  tour_description: string | null;
  tour_difficulty: string | null;
  tour_duration: number | null;
  tour_images: (string | null)[] | null;
  operator_name: string | null;
  operator_contact: Record<string, unknown> | null;
  user_id: string;
}

// ──────────────────────────────────────────────────────────
// Payments
// ──────────────────────────────────────────────────────────

export interface PaymentRow {
  id: string;
  booking_id: string;
  booking_type: string;
  user_id: string;
  amount: string;
  currency: string;
  status: string;
  payment_method: string | null;
  transaction_id: string | null;
  failure_reason: string | null;
  payment_data: Record<string, unknown> | null;
  created_at: Date;
  completed_at: Date | null;
  updated_at: Date;
}

export interface BookingForPaymentRow {
  id: string;
  user_id: string;
  total_price: string;
  status: string;
  payment_status: string;
}

/** RETURNING clause from UPDATE payments — only the fields returned by the webhook handler */
export interface PaymentWebhookReturnRow {
  booking_id: string;
  booking_type: string;
  user_id: string;
}

export interface EmailRow {
  email: string;
}

// ──────────────────────────────────────────────────────────
// Tours (user-facing)
// ──────────────────────────────────────────────────────────

/** SELECT id, name, price, max_group_size, min_group_size, is_active, operator_name, operator_email */
export interface TourBookCheckRow {
  id: string;
  name: string;
  price: string;
  max_group_size: number;
  min_group_size: number;
  is_active: boolean;
  operator_name: string;
  operator_email: string;
}

/** SELECT id, name, max_group_size, min_group_size, price, is_active */
export interface TourCheckRow {
  id: string;
  name: string;
  /** max_participants; драйвер может отдать строкой, не записано — null */
  max_group_size: number | string | null;
  min_group_size: number | string | null;
  price: string;
  is_active: boolean;
  season_start?: string | null;
  season_end?: string | null;
  duration_type?: string | null;
  duration_hours?: string | number | null;
  multi_day_count?: number | string | null;
}

/** Date-series availability row from CTE query */
export interface AvailabilityDateRow {
  date: string;
  booked: string;
  max_capacity: string;
  spots_left: string;
  status: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Analytics Dashboard
// ──────────────────────────────────────────────────────────

export interface OpAnalyticsOverviewRow {
  total_tours: string;
  active_tours: string;
  total_bookings: string;
  pending_bookings: string;
  confirmed_bookings: string;
  completed_bookings: string;
  cancelled_bookings: string;
  total_revenue: string;
  paid_revenue: string;
  pending_revenue: string;
  avg_booking_value: string;
}

export interface OpAnalyticsTrendRow {
  date: Date;
  bookings_count: string;
  revenue: string | null;
  unique_customers: string;
}

export interface OpAnalyticsTopTourRow {
  id: string;
  name: string;
  bookings_count: string;
  revenue: string | null;
  avg_rating: string | null;
  reviews_count: string;
}

export interface OpAnalyticsRecentBookingRow {
  id: string;
  status: string;
  payment_status: string;
  total_price: string;
  created_at: Date;
  start_date: Date | null;
  guests_count: string;
  tour_name: string;
  customer_name: string;
  customer_email: string;
}

export interface OpAnalyticsConversionRow {
  pending: string;
  confirmed: string;
  completed: string;
  cancelled: string;
}

export interface OpAnalyticsCustomersRow {
  total_customers: string;
  repeat_customers: string;
}

export interface OpAnalyticsReviewsRow {
  total_reviews: string;
  avg_rating: string | null;
  five_star: string;
  four_star: string;
  three_star: string;
  two_star: string;
  one_star: string;
  replied_count: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Dashboard
// ──────────────────────────────────────────────────────────

export interface OpDashboardMetricsRow {
  total_tours: string;
  active_tours: string;
  total_bookings: string;
  pending_bookings: string;
  confirmed_bookings: string;
  completed_bookings: string;
  cancelled_bookings: string;
  total_revenue: string;
  monthly_revenue: string;
  paid_revenue: string;
  paid_revenue_month: string;
  /** NULL, когда ни один тур оператора не оценивали. */
  avg_rating: string | null;
  total_reviews: string;
}

export interface OpDashboardBookingRow {
  id: string;
  tour_id: string;
  tour_name: string;
  user_id: string;
  user_name: string;
  user_email: string;
  date: Date;
  guests_count: string;
  total_price: string;
  status: string;
  payment_status: string;
  created_at: Date;
  updated_at: Date;
}

export interface OpDashboardTopTourRow {
  tour_id: string;
  tour_name: string;
  bookings_count: string;
  revenue: string;
  avg_rating: string;
  review_count: string;
  completion_rate: string | null;
}

export interface OpDashboardChartRow {
  date: Date;
  value: string;
}

export interface OpDashboardUpcomingTourRow {
  tour_id: string;
  tour_name: string;
  date: Date;
  bookings_count: string;
  capacity: number;
  /** Число мест на дате назвал Ведар, а не оператор (метка 1543). */
  vedar_seats: boolean | null;
}

// ──────────────────────────────────────────────────────────
// Operator — Reviews Stats
// ──────────────────────────────────────────────────────────

export interface OpReviewsStatsOverallRow {
  total_reviews: string;
  avg_rating: string | null;
  five_star: string;
  four_star: string;
  three_star: string;
  two_star: string;
  one_star: string;
  replied: string;
  pending_reply: string;
  verified: string;
  recent_reviews: string;
}

export interface OpReviewsByTourRow {
  id: string;
  name: string;
  reviews_count: string;
  avg_rating: string | null;
  recent_count: string;
}

export interface OpReviewsTrendRow {
  date: Date;
  reviews_count: string;
  avg_rating: string;
}

export interface OpNegativeReviewRow {
  id: string;
  rating: number;
  comment: string | null;
  created_at: Date;
  tour_id: string;
  tour_name: string;
  user_name: string;
}

export interface OpResponseTimeRow {
  avg_response_hours: string | null;
  min_response_hours: string | null;
  max_response_hours: string | null;
}

// ──────────────────────────────────────────────────────────
// Operator — Revenue Report
// ──────────────────────────────────────────────────────────

export interface OpRevenueSummaryRow {
  total_bookings: string;
  total_revenue: string | null;
  paid_revenue: string | null;
  pending_revenue: string | null;
  refunded_revenue: string | null;
  avg_booking_value: string | null;
  min_booking_value: string | null;
  max_booking_value: string | null;
}

export interface OpRevenueTimelineRow {
  period: Date;
  bookings_count: string;
  tours_count: string;
  total_revenue: string;
  paid_revenue: string;
  pending_revenue: string;
  avg_booking_value: string;
}

export interface OpRevenueByTourRow {
  tour_id: string;
  tour_name: string;
  bookings_count: string;
  total_revenue: string;
  paid_revenue: string;
  avg_booking_value: string;
}

export interface OpPaymentStatusRow {
  payment_status: string;
  count: string;
  total: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Bookings Report
// ──────────────────────────────────────────────────────────

export interface OpBookingStatusRow {
  status: string;
  count: string;
  revenue: string | null;
}

export interface OpBookingFunnelRow {
  pending: string;
  confirmed: string;
  completed: string;
  cancelled: string;
  confirmation_rate: string;
  completion_rate: string;
  cancellation_rate: string;
}

export interface OpLeadTimeRow {
  avg_lead_time_days: string | null;
  min_lead_time_days: string | null;
  max_lead_time_days: string | null;
}

export interface OpGuestsDistributionRow {
  group_size: string;
  count: string;
}

export interface OpRepeatCustomersRow {
  total_customers: string;
  repeat_customers: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Tours List
// ──────────────────────────────────────────────────────────

export interface OpTourListRow {
  id: string;
  name: string;
  description: string;
  category: string;
  difficulty: string;
  duration: number;
  max_group_size: number;
  min_group_size: number;
  price: string;
  currency: string;
  is_active: boolean;
  rating: string;
  review_count: string;
  created_at: Date;
  updated_at: Date;
  route_id: string | null;
  route_title: string | null;
  route_category: string | null;
  route_lat: string | null;
  route_lng: string | null;
  bookings_count: string;
  total_revenue: string;
  images: string[] | null;
  includes: string[] | null;
  excludes: string[] | null;
  itinerary: unknown[] | null;
}

export interface OpTourCreateRow {
  id: string;
  title: string;
  slug: string | null;
  is_active: boolean;
  created_at: Date;
}

// ──────────────────────────────────────────────────────────
// Operator — Stats
// ──────────────────────────────────────────────────────────

export interface OpStatsToursRow {
  total: string;
  active: string;
}

export interface OpStatsBookingsRow {
  total: string;
  pending: string;
  confirmed: string;
  completed: string;
  cancelled: string;
}

export interface OpStatsRevenueRow {
  total_revenue: string;
  pending_revenue: string;
  monthly_revenue: string;
}

export interface OpStatsRecentBookingRow {
  id: string;
  date: Date;
  participants: number;
  total_price: string;
  status: string;
  tour_name: string;
  user_name: string;
}

export interface OpStatsPartnerInfoRow {
  id: string;
  name: string;
  rating: string;
  review_count: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Tours Schedules
// ──────────────────────────────────────────────────────────

export interface OpTourScheduleRow {
  id: string;
  tour_id: string;
  tour_name: string;
  start_date: Date;
  end_date: Date;
  price: string;
  available_spots: number;
  booked_spots: string;
  status: string | null;
  season: string;
}

export interface OpTourOwnerRow {
  id: string;
}

export interface OpTourForScheduleRow {
  id: string;
  name: string;
  operator_id: string;
}

export interface OpScheduleInsertRow {
  id: string;
  start_date: Date;
  end_date: Date;
  price: string;
  max_participants: number;
  status: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Reviews List
// ──────────────────────────────────────────────────────────

/**
 * Строка списка отзывов оператора — из `operator_tour_reviews`.
 *
 * Не из `reviews`: там tour_id объявлен uuid, а operator_tours.id — bigint, и
 * соединение падает целиком (измерено переписью 19.08). Кабинет оператора не
 * показывал отзывы ни дня.
 */
export interface OpReviewListRow {
  id: string;
  tour_id: string;
  tour_name: string;
  /** Может отсутствовать: отзыв оставляют и без учётной записи. */
  user_id: string | null;
  /** Имя автора из самой записи, а не из `users`. */
  user_name: string;
  rating: number;
  comment: string | null;
  /**
   * Скрыт модерацией. Не «проверен»: отзывы о турах публикуются сразу, и
   * называть проверенным то, что никто не проверял, — соврать в поле.
   */
  is_hidden: boolean;
  operator_reply: string | null;
  created_at: Date;
  updated_at: Date;
  photos: string[];
}

export interface OpReviewStatsRow {
  total_reviews: string;
  avg_rating: string | null;
  five_stars: string;
  four_stars: string;
  three_stars: string;
  two_stars: string;
  one_star: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Profile
// ──────────────────────────────────────────────────────────

export interface OpProfileUserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  preferences: Record<string, unknown> | null;
  created_at: Date;
}

export interface OpSettingsRow {
  auto_confirm_bookings: boolean;
  booking_lead_time: number;
  cancellation_policy: string;
  refund_policy: string;
  min_group_size: number;
  max_advance_booking_days: number;
  timezone: string;
  currency: string;
  commission_rate: string;
  settings: Record<string, unknown> | null;
}

export interface OpProfileStatsRow {
  total_tours: string;
  active_tours: string;
  total_bookings: string;
  total_revenue: string;
  avg_rating: string;
  total_reviews: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Finance
// ──────────────────────────────────────────────────────────

export interface OpFinanceRow {
  total_revenue: string;
  pending_payouts: string;
  completed_payouts: string;
  commission: string;
  net_income: string;
}

export interface OpTransactionRow {
  id: string;
  type: string;
  amount: string;
  status: string;
  date: Date;
  description: string;
  booking_id: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Bookings List
// ──────────────────────────────────────────────────────────

export interface OpBookingListRow {
  id: string;
  tour_id: string;
  tour_name: string;
  user_id: string;
  user_name: string;
  user_email: string;
  user_phone: string | null;
  date: Date;
  guests_count: string;
  total_price: string;
  status: string;
  payment_status: string;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
}

// ──────────────────────────────────────────────────────────
// Operator — Calendar
// ──────────────────────────────────────────────────────────

export interface OpCalendarRow {
  id: string;
  tour_id: string;
  tour_name: string;
  max_group_size: number;
  date: Date;
  available_spots: number;
  is_blocked: boolean;
  block_reason: string | null;
  price_override: string | null;
  notes: string | null;
  booked_spots: string;
}

// ──────────────────────────────────────────────────────────
// Operator — Tour Publish / Detail / Photos
// ──────────────────────────────────────────────────────────

export interface OpTourPublishRow {
  id: string;
  name: string;
  description: string;
  price: string;
  is_active: boolean;
  operator_id: string;
}

/**
 * Поля названы по РЕАЛЬНЫМ колонкам operator_tours (миграция 040 + позже),
 * не по придуманным (name/duration/price/season/requirements/coordinates/
 * max_group_size/min_group_size на этой таблице не существуют вовсе —
 * аудит кабинета оператора нашёл здесь тип, согласованный с ошибкой в коде,
 * а не со схемой; `tsc` такое не ловит).
 */
export interface OpTourDetailRow {
  id: string;
  title: string;
  description: string;
  short_description: string | null;
  activity_type: string | null;
  difficulty: string;
  duration_hours: string | number | null;
  base_price: string | number | null;
  currency: string;
  included: string[] | null;
  not_included: string[] | null;
  latitude: string | number | null;
  longitude: string | number | null;
  max_participants: number;
  min_participants: number;
  is_active: boolean;
  rating: string;
  review_count: string;
  images: string[];
  image_details: Record<string, unknown>[];
  created_at: Date;
  updated_at: Date;
}

export interface OpPhotoRow {
  id: string;
  url: string;
  mime_type: string;
  size: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  created_at: Date;
}

export interface OpAssetIdRow {
  id: string;
}

export interface OpUnlinkRow {
  asset_id: string;
}

export interface OpAssetUsageRow {
  count: string;
}

// === Guide Routes ===

export interface GuideEarningRow {
  id: string;
  amount: string;
  commission_rate: string;
  commission_amount: string;
  payment_status: string;
  payment_date: Date | null;
  notes: string | null;
  tour_name: string | null;
  tour_date: Date | null;
  created_at: Date;
}

export interface GuideEarningStatsRow {
  total_count: string;
  total_earned: string;
  total_paid: string;
  total_pending: string;
  total_commission: string;
  avg_commission_rate: string;
}

export interface GuideLocationRow {
  name: string;
  longitude: string | null;
  latitude: string | null;
  specializations: string[] | null;
}

export interface GuideScheduleLocationRow {
  id: string;
  title: string;
  start_time: Date;
  location_name: string | null;
  longitude: string;
  latitude: string;
  tour_title: string | null;
}

export interface GuidePopularLocationRow {
  location_name: string | null;
  longitude: string;
  latitude: string;
  bookings_count: string;
  tour_title: string;
}

export interface GuideActivityTrailRow {
  title: string;
  start_time: Date;
  location_name: string | null;
  longitude: string;
  latitude: string;
}

// GuideScheduleRow / GuideScheduleCheckRow удалены 25.09 (миграция 1019):
// описывали колонки tour_id/booking_id/current_participants, которых у
// guide_schedule нет. Форма записи календаря — lib/guides/schedule-shape.ts.

export interface GuideUserRow {
  id: string;
  email: string;
  name: string;
  created_at: Date;
}

export interface GuideReviewStatsRow {
  total_reviews: string;
  avg_rating: string;
  five_star: string;
  four_star: string;
  three_star: string;
  two_star: string;
  one_star: string;
  replied_count: string;
  unreplied_count: string;
  avg_professionalism: string;
  avg_knowledge: string;
  avg_communication: string;
}

// === Tourist Routes ===

export interface TouristAchievementRow {
  id: string;
  tourist_id: string;
  achievement_type: string;
  earned_at: Date;
  metadata: Record<string, unknown> | null;
}

export interface CustomerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  total_bookings: number;
  total_spent: string; // pg numeric → string
  last_booking_date: Date | null;
  status: 'vip' | 'active' | 'inactive';
}

// ──────────────────────────────────────────────────────────
// AI-first — Reference Tours & Composite Bookings
// ──────────────────────────────────────────────────────────

export interface ReferenceTour {
  id: string;
  operator_id: string;
  activity_type: string;
  zone: string;
  price_per_person: string;
  duration_hours: string;
  max_participants: number;
  description: string | null;
  created_at: Date;
}

export interface CompositeBooking {
  id: string;
  tourist_id: string;
  reference_tour_ids: number[];
  itinerary: Record<string, unknown>;
  total_cost: string;
  status: string;
  created_at: Date;
}

// ──────────────────────────────────────────────────────────
// Admin — Knowledge Base (places UNION kamchatka_routes, 03.09 — не VIEW)
// ──────────────────────────────────────────────────────────

export interface KnowledgeRouteRow {
  id: string;
  /** Что это за строка: место (id = places.ark_id) или маршрут (id = kamchatka_routes.id). */
  kind: 'place' | 'route';
  title: string;
  category: string | null;
  description: string | null;
  source_url: string | null;
  source_name: string | null;
  lat: string | null;
  lng: string | null;
  difficulty: string | null;
  duration: string | null;
  season: string | null;
  price_from: string | null;
  has_embedding: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface KnowledgeCategoryStatsRow {
  category: string | null;
  count: string;
}

export interface KnowledgeTotalsRow {
  total: string;
  embedded: string;
  places: string;
  routes: string;
}

export interface KnowledgeSourceStatsRow {
  source_name: string | null;
  count: string;
}

// ──────────────────────────────────────────────────────────
// Admin — Alerts (anomaly detection)
// ──────────────────────────────────────────────────────────

export interface AlertBookingVolumeRow {
  current_count: string;
  previous_count: string;
}

export interface AlertBadReviewBurstRow {
  tour_name: string;
  bad_reviews: string;
}

export interface AlertCancellationRateRow {
  company_name: string;
  id: string;
  cancelled: string;
  total: string;
}

// ──────────────────────────────────────────────────────────
// Admin — AI Moderation
// ──────────────────────────────────────────────────────────

export interface ReviewForAnalysisRow {
  id: string;
  comment: string | null;
  rating: string;
  user_name: string | null;
  tour_name: string | null;
}

// ──────────────────────────────────────────────────────────
// Chat System (conversations, participants, messages)
// ──────────────────────────────────────────────────────────

export interface ConversationRow {
  id: string;
  type: string;
  subject: string | null;
  booking_id: string | null;
  tour_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationParticipantRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: string;
  joined_at: string;
  last_read_at: string | null;
  is_muted: boolean;
  consent_given: boolean;
}

export interface ConversationMessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  message_type: string;
  attachments: unknown[];
  is_deleted: boolean;
  created_at: string;
}

/** Used by listConversations with LATERAL join for last message + unread count */
export interface ConversationListRow {
  id: string;
  type: string;
  subject: string | null;
  booking_id: string | null;
  tour_id: string | null;
  created_at: string;
  updated_at: string;
  last_message_content: string | null;
  last_message_at: string | null;
  last_message_sender_id: string | null;
  last_message_sender_name: string | null;
  unread_count: string;
  other_participant_name: string | null;
  other_participant_role: string | null;
  other_participant_id: string | null;
}

/** Used by getUnreadCounts — total unread per conversation */
export interface UnreadCountRow {
  conversation_id: string;
  unread_count: string;
}

/** Used by messages query with sender info */
export interface MessageWithSenderRow extends ConversationMessageRow {
  sender_name: string;
  sender_role: string;
}

// ──────────────────────────────────────────────────────────
// Operator Public Profile (partners table)
// ──────────────────────────────────────────────────────────

/** Used by GET /api/operators/[slug] */
export interface OperatorProfileRow {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  description: string | null;
  short_description: string | null;
  hero_image: string | null;
  logo_image: string | null;
  gallery: unknown[] | null;
  /** Адрес снимка → автор (1186): подпись «Фото: …» под снимком первого экрана. */
  gallery_credits?: unknown;
  /** partners.experience_years — стаж гида из кабинета (lib/guides/profile-write). */
  experience_years?: number | null;
  /** Живые отзывы о компании (о её турах и о гиде), COUNT текстом (страница /operators/[slug]). */
  tour_review_count?: string | null;
  /** partners.photo_url — портрет гида из кабинета. */
  photo_url?: string | null;
  services: unknown[] | null;
  features: unknown[] | null;
  faq: unknown[] | null;
  season_info: unknown[] | null;
  reviews_data: unknown[] | null;
  /** JSONB без гарантии формы: массив людей ИЛИ объект каналов ({phone, admin_name, ...}) */
  contacts: unknown;
  location: unknown | null;
  legal_info: string | null;
  contact: string | null;
  rating: string;
  review_count: string;
  is_verified: boolean;
  registry_status: string | null;
  registry_number: string | null;
  /** Дата последней сверки с реестром, «ДД.ММ.ГГГГ» по Камчатке; не сверялся — null. */
  registry_checked_at: string | null;
  created_at: string;
  /** Действующее согласие на материалы сайта (1321), JSON из ACTIVE_CONSENT_JSON_SQL; читает только страница оператора. */
  materials_consent?: unknown;
}

/** Тур в блоке «Туры» страницы оператора /operators/[slug] (operator_tours). */
export interface OperatorPageTourRow {
  /** Адрес карточки тура (ЧПУ, 1114). */
  slug: string | null;
  id: string;
  title: string;
  short_description: string | null;
  /** NULL — «цена по запросу» (миграция 690 сняла NOT NULL). */
  base_price: string | null;
  price_unit: string | null;
  duration_type: string | null;
  multi_day_count: number | null;
  /**
   * operator_tours.duration_hours текстом. Страница оператора его читает: без
   * часов подпись и группа длительности расходились с карточкой тура (#4182).
   * Сайт партнёра (PartnerSiteTourRow) колонку не выбирает — поле необязательно.
   */
  duration_hours?: string | null;
  season_start: string | null;
  season_end: string | null;
  photos: string[] | null;
  tour_image: string | null;
}

/** Тур на сайте партнёра, который отдаёт Ведар (lib/partner-sites/load): то же, что на странице оператора, плюс состав и группа. */
export interface PartnerSiteTourRow extends OperatorPageTourRow {
  included: string[] | null;
  not_included: string[] | null;
  min_participants: number | null;
  max_participants: number | null;
  /** operator_tours.group_size_unlimited (1342): группа тура не ограничена. Нет поля — FALSE. */
  group_size_unlimited?: boolean | null;
}

/** Строка снимка официального реестра (official_registry_operators, migration 742) */
export interface OfficialRegistryOperatorRow {
  id: string;
  name: string;
  name_normalized: string;
  inn: string | null;
  ogrn: string | null;
  registry_number: string | null;
  region: string | null;
  registry_status: string | null;
  contacts: Record<string, unknown> | null;
  source_url: string | null;
  registry_date: string | null;
  matched_partner_id: string | null; // partners.id — UUID
  match_method: string | null;
  scraped_at: string;
}

/** Used by GET /api/operators (list) */
export interface OperatorListRow {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  short_description: string | null;
  hero_image: string | null;
  rating: string;
  review_count: string;
  is_verified: boolean;
}

// ──────────────────────────────────────────────────────────
// User Trips (TripBuilder persistence)
// ──────────────────────────────────────────────────────────

/** One day in a saved trip plan — mirrors DayPlan in _PlannerClient */
/**
 * День сохранённой поездки — форма из lib/trips/trip-schema (одна на запись и
 * чтение). Тур, цена и род дня — с 09.10 (#2304); у поездок до этого их нет.
 */
export type { TripDayPlan, TripParty };

export interface UserTripRow {
  id: string;
  user_id: string;
  title: string;
  arrival_date: Date | null;
  departure_date: Date | null;
  places: string[];
  activities: string[];
  days: TripDayPlan[];
  transport_by_day: Record<string, string>;
  flight_arrival: string | null;
  flight_departure: string | null;
  flight_arrival_time: string | null;
  flight_departure_time: string | null;
  needs_airport_transfer: boolean;
  /** Просил жильё / машину напрокат; null — не записано, поездка до 07.11 (миграция 1397). */
  needs_lodging: boolean | null;
  needs_car: boolean | null;
  /** Состав и уровень плана; null — поездка сохранена до 09.10 (миграция 1191). */
  party: TripParty | null;
  /** Выбранные жильё и трансфер, снимок на день сохранения; null — не выбирали (миграция 1193). */
  choices: TripChoices | null;
  /** Предупреждения плана снимком на день сохранения; null — не записано (миграция 1397). */
  warnings: TripWarning[] | null;
  /** Открыта ли ссылка для близких (миграция 664); закрыть — DELETE /api/trips/[id]/share. */
  is_public: boolean;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserTripListRow {
  id: string;
  title: string;
  arrival_date: Date | null;
  departure_date: Date | null;
  places: string[];
  activities: string[];
  days_count: string;
  created_at: Date;
  updated_at: Date;
}

// ──────────────────────────────────────────────────────────
// User-submitted place photos
// ──────────────────────────────────────────────────────────

export interface UserPlacePhotoAdminRow {
  id: string;
  place_id: string;
  place_name: string;
  user_id: string | null;
  user_email: string | null;
  user_name: string | null;
  url: string;
  caption: string | null;
  status: string;
  created_at: Date;
  reviewed_at: Date | null;
}

// ──────────────────────────────────────────────────────────
// CRM: клиент партнёра (миграция 1195, #2325)
// ──────────────────────────────────────────────────────────

export interface CrmContactRow {
  id: string;
  partner_id: string;
  user_id: string | null;
  /** NULL — имя неизвестно (место в машине заказано одним телефоном). */
  display_name: string | null;
  phone: string | null;
  phone_e164: string | null;
  email: string | null;
  email_norm: string | null;
  origin: string;
  tags: string[];
  notes: string | null;
  /** NULL — согласие не записано (не отказ). */
  pd_consent_at: Date | null;
  pd_consent_ip: string | null;
  pd_consent_source: string | null;
  pd_consent_version: string | null;
  /** Когда партнёр сменил имя карточки (миграция 1313); NULL — не менял или менял до 1313. */
  renamed_by_partner_at: Date | null;
  first_seen_at: Date;
  last_activity_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface CrmContactLinkRow {
  /** bigserial — pg отдаёт строкой. */
  id: string;
  contact_id: string;
  partner_id: string;
  source_kind: string;
  source_id: string;
  occurred_at: Date;
  created_at: Date;
}

export interface CrmEventRow {
  /** bigserial — pg отдаёт строкой. */
  id: string;
  partner_id: string;
  /** NULL — клиент удалён после записи события. */
  contact_id: string | null;
  source_kind: string | null;
  source_id: string | null;
  kind: string;
  actor_kind: string;
  actor_user_id: string | null;
  title: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
  created_at: Date;
}

export interface CrmTaskRow {
  id: string;
  partner_id: string;
  /** NULL — общее дело кабинета, без клиента. */
  contact_id: string | null;
  title: string;
  details: string | null;
  due_at: Date;
  done_at: Date | null;
  done_by: string | null;
  /** Кто завёл: 'manual' | 'kuzmich' | 'mcp' (CHECK миграций 1197, 1202, 1203). */
  origin: string;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  /** Когда крон crm-reminders обработал напоминание (1199). NULL — не было. */
  reminded_at: Date | null;
  /** Исход напоминания: 'max' | 'telegram_stub' | 'unreachable'; пишется парой с reminded_at. */
  reminder_channel: string | null;
}

/** Ключ MCP партнёра к своей CRM (миграция 1203, шаг 1д-2). Самого ключа нет — только хеш. */
export interface PartnerApiKeyRow {
  id: string;
  partner_id: string;
  label: string;
  /** Начало ключа («vdr_pk_ab12cd») — опознать в списке, не храня ключ. */
  key_prefix: string;
  /** sha256 ключа, hex. */
  key_hash: string;
  can_write: boolean;
  created_by: string | null;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  /** client_id подключения OAuth (миграция 1210); NULL — ключ, выпущенный в кабинете. */
  oauth_client_id: string | null;
  /** sha256 токена обновления OAuth; меняется при каждом обновлении. */
  refresh_hash: string | null;
  /** Срок токена доступа OAuth (час); у ключа кабинета — NULL. */
  access_expires_at: Date | null;
  /** Срок токена обновления OAuth (90 дней с последнего обновления). */
  refresh_expires_at: Date | null;
}

/** partner_oauth_codes — одноразовый код авторизации OAuth MCP партнёра (миграция 1210). */
export interface PartnerOAuthCodeRow {
  /** sha256 кода, hex. Самого кода в базе нет. */
  code_hash: string;
  partner_id: string;
  user_id: string | null;
  client_id: string;
  redirect_uri: string;
  /** PKCE S256: base64url(sha256(verifier)). */
  code_challenge: string;
  can_write: boolean;
  expires_at: Date;
  created_at: Date;
}

/**
 * operator_chat_date_proposals — предложение «открыть даты» из чата кабинета
 * оператора в MAX (миграция 1315, «Открой даты словами», этап C). BIGINT из
 * pg приходит строкой (разборщик int8 не настроен): `chat_id`, `tour_id`,
 * `candidate_tour_ids`.
 */
export interface OperatorChatDateProposalRow {
  id: string;
  partner_id: string;
  channel: 'max';
  chat_id: string;
  source_mid: string | null;
  tour_id: string | null;
  candidate_tour_ids: string[] | null;
  /** Дни выезда (DATE[]); читать как `dates::text[]`. */
  dates: string[];
  seats: number | null;
  /** Номер сообщения MAX, заполнившего места черновика: повтор апдейта — ничего. */
  seats_source_mid: string | null;
  price_mentioned: boolean;
  weekday_words: boolean;
  /** Правило фразы словами («будни июля 2027») для превью после черновика; null — перечень дат. */
  rule_words: string | null;
  /** Время сообщения по часам MAX: повтор более старого сообщения это предложение не снимает. */
  source_sent_at: Date | null;
  status: 'draft' | 'ready' | 'done' | 'refused' | 'superseded' | 'cancelled';
  /** Итог нажатия «Открыть» — только у done и refused. */
  outcome: unknown;
  created_at: Date;
  expires_at: Date;
  used_at: Date | null;
}

/**
 * partner_chat_actions — действие кнопкой из чата кабинета (MAX, Telegram):
 * бронь своего тура в два шага (миграция 1346, lib/bookings/chat-owner-action).
 * BIGINT `chat_id` приходит строкой.
 */
export interface PartnerChatActionRow {
  id: string;
  partner_id: string;
  channel: 'max' | 'telegram';
  chat_id: string;
  subject_kind: 'booking' | 'lead';
  /** id брони (цифры) или заявки (uuid). */
  subject_id: string;
  action: 'confirm' | 'cancel' | 'complete' | 'no_show' | 'contacted' | 'qualified' | 'converted' | 'lost';
  /**
   * Причина отклонения брони для туриста; только у action = 'cancel'. О нём:
   * удаление его аккаунта заменяет её подписью ERASED_REASON (lib/account/erase).
   */
  reason: string | null;
  status: 'awaiting_reason' | 'ready' | 'running' | 'done' | 'refused' | 'cancelled' | 'superseded';
  /** Итог — только у done и refused. */
  outcome: unknown;
  created_at: Date;
  expires_at: Date;
  used_at: Date | null;
}

/**
 * agent_request_notify — подписка внешнего агента на изменения заявки
 * (миграция 1348, lib/mcp/request-notify). Адрес и ключ подписи —
 * шифртекст, привязанный к `ref` (encryptBound); открыт только хост.
 * `last_*` — последний доставленный снимок без ПД (тур — из каталога).
 */
export interface AgentRequestNotifyRow {
  id: string;
  key_id: string;
  /** Номер подписки для агента: nr_ + base64url. */
  ref: string;
  /** NULL после отключения. */
  url_enc: string | null;
  url_host: string;
  /** NULL после отключения. */
  secret_enc: string | null;
  created_at: Date;
  expires_at: Date;
  baseline_at: Date | null;
  last_state: string | null;
  last_date: string | null;
  last_alt_date: string | null;
  last_tour: string | null;
  last_participants: number | null;
  last_fingerprint: string | null;
  last_body_sha256: string | null;
  last_delivered_at: Date | null;
  delivered_count: number;
  attempts: number;
  next_attempt_at: Date | null;
  last_attempt_at: Date | null;
  /** Начало текущей серии неудач; NULL — серии нет. */
  failing_since: Date | null;
  /** Машинный код исхода: http_503, timeout, tls, dns_failed, address_refused… Без адреса. */
  last_error: string | null;
  claimed_until: Date | null;
  disabled_at: Date | null;
  disabled_reason: 'gone' | 'rejected' | 'undeliverable' | 'expired' | 'undecryptable' | null;
}
