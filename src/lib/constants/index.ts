/**
 * Application-wide constants
 * Centralizes magic numbers and configuration values
 */

// ============================================================
// TIME CONSTANTS
// ============================================================

export const TIME = {
  ONE_SECOND_MS: 1000,
  ONE_MINUTE_MS: 60 * 1000,
  ONE_HOUR_MS: 60 * 60 * 1000,
  ONE_DAY_MS: 24 * 60 * 60 * 1000,
  ONE_WEEK_MS: 7 * 24 * 60 * 60 * 1000,
  ONE_MONTH_MS: 30 * 24 * 60 * 60 * 1000,
  
  ONE_DAY_SECONDS: 86400,
  ONE_HOUR_SECONDS: 3600,
  ONE_MINUTE_SECONDS: 60,
} as const;

// ============================================================
// CACHE TTLs (Time To Live in milliseconds)
// ============================================================

export const CACHE_TTL = {
  PROFILE: 20_000, // 20 seconds
  DASHBOARD: 15_000, // 15 seconds
  OUTSIDERS: 15_000,
  FACULTY_LIST: 30_000, // 30 seconds
  WARDEN_LIST: 30_000,
  GATES_LIST: 30_000,
  USER_DETAILS: 30_000,
  FORM_DATA: 30_000,
  STUDENT_DASHBOARD: 15_000,
} as const;

// ============================================================
// LIMITS & QUOTAS
// ============================================================

export const LIMITS = {
  // File uploads
  MAX_IMAGE_SIZE_BYTES: 700_000, // ~700KB (base64 encoded)
  MAX_IMAGE_SIZE_KB: 500,
  MAX_IMAGE_WIDTH: 4096,
  MAX_IMAGE_HEIGHT: 4096,
  
  // Batch operations
  MAX_BATCH_APPROVALS: 5,
  MAX_BATCH_PERMISSIONS: 5,
  
  // Database queries
  MAX_QUERY_RESULTS: 1000,
  DEFAULT_PAGE_SIZE: 20,
  
  // Text fields
  MAX_PURPOSE_LENGTH: 500,
  MAX_DESTINATION_LENGTH: 200,
  MAX_NOTES_LENGTH: 500,
  MAX_REASON_LENGTH: 500,
  MAX_NAME_LENGTH: 100,
  
  // Rate limiting
  MAX_LOGIN_ATTEMPTS: 5,
  LOGIN_RATE_LIMIT_WINDOW_MS: 15 * 60 * 1000, // 15 minutes
  LOGIN_BLOCK_DURATION_MS: 30 * 60 * 1000, // 30 minutes
} as const;

// ============================================================
// DATA RETENTION (for cron cleanup job)
// ============================================================

export const RETENTION = {
  COMPLETED_PERMISSIONS_MONTHS: 6,
  OLD_MOVEMENTS_YEARS: 1,
  EXPIRED_QR_CODES_DAYS: 30,
  /** Visitor (outsider) photos only; student gate photos are kept permanently */
  EXIT_PHOTOS_DAYS: 90,
} as const;

// ============================================================
// STORAGE
// ============================================================

export const STORAGE = {
  BUCKET_NAME: "gatepass-photos",
  EXITS_FOLDER: "exits",
  OUTSIDERS_FOLDER: "outsiders",
  ALLOWED_IMAGE_TYPES: ["image/jpeg", "image/jpg", "image/png", "image/webp"],
} as const;

// ============================================================
// VALIDATION PATTERNS
// ============================================================

export const PATTERNS = {
  EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  PHONE: /^[0-9]{10,15}$/,
  STUDENT_ROLL: /^[A-Z0-9]{4,20}$/i,
} as const;

// ============================================================
// UI CONSTANTS
// ============================================================

export const UI = {
  TOAST_DURATION_MS: 4000,
  DEBOUNCE_SEARCH_MS: 300,
  MODAL_ANIMATION_MS: 200,
} as const;

// ============================================================
// ACADEMIC DEPARTMENTS
// ============================================================

export interface DepartmentOption {
  code: string;
  name: string;
  aliases: string[];
}

export const DEPARTMENTS: readonly DepartmentOption[] = [
  { code: "AI&DS", name: "Artificial Intelligence & Data Science", aliases: ["AIDS", "AI/DS", "AI & DS", "AI-DS", "Data Science"] },
  { code: "CSE", name: "Computer Science and Engineering", aliases: ["Computer Science & Engineering", "Computer Science", "CS", "Comp Sci"] },
  { code: "CSE-AI&ML", name: "Computer Science and Engineering - Artificial Intelligence & Machine Learning", aliases: ["AI&ML", "AIML", "AI/ML", "AI & ML", "CSE (AI&ML)", "CSE(AI&ML)", "CSM"] },
  { code: "CSE-CYBER", name: "Computer Science and Engineering - Cyber Security", aliases: ["Cyber Security", "CYBER", "CSE (Cyber Security)", "CSC"] },
  { code: "CSE-IOT", name: "Computer Science and Engineering - Internet of Things", aliases: ["IoT", "Internet of Things", "CSE (IoT)", "CSO"] },
  { code: "ECE", name: "Electronics and Communication Engineering", aliases: ["Electronics & Communication Engineering", "Electronics", "EC", "Electronics and Communication"] },
  { code: "EEE", name: "Electrical and Electronics Engineering", aliases: ["Electrical & Electronics Engineering", "Electrical", "EE", "Electrical and Electronics"] },
  { code: "MECH", name: "Mechanical Engineering", aliases: ["Mechanical", "ME"] },
  { code: "CIVIL", name: "Civil Engineering", aliases: ["Civil", "CE"] },
  { code: "MBA", name: "Master of Business Administration (Management Studies)", aliases: ["Master of Business Administration", "Management Studies"] },
  { code: "BBA", name: "Bachelor of Business Administration", aliases: [] },
  { code: "VLSI", name: "VLSI System Design (M.Tech)", aliases: ["VLSI System Design", "VLSI SD"] },
  { code: "MD", name: "Machine Design (M.Tech)", aliases: ["Machine Design"] },
  { code: "PE", name: "Power Electronics (M.Tech)", aliases: ["Power Electronics"] },
  { code: "FED", name: "Freshman Engineering Department", aliases: ["Freshman Engineering", "Freshman", "S&H", "H&S", "BS&H"] },
  { code: "ADMIN", name: "General Administration Department", aliases: ["General Administration", "Administration"] },
] as const;

/**
 * Given any department string (code, full name, or alias), returns an array
 * of all equivalent variants so Prisma queries match regardless of format.
 */
export function getDepartmentVariants(dept?: string | null): string[] {
  if (!dept || !dept.trim()) return [];
  const trimmed = dept.trim();
  const lower = trimmed.toLowerCase();

  const found = DEPARTMENTS.find(
    (d) =>
      d.code.toLowerCase() === lower ||
      d.name.toLowerCase() === lower ||
      d.aliases.some((a) => a.toLowerCase() === lower)
  );

  if (!found) {
    return [trimmed];
  }

  const set = new Set<string>([trimmed, found.code, found.name, ...found.aliases]);
  return Array.from(set);
}

/**
 * The listed department code ("CSE"…) for a code, full name or alias, or
 * null when it is not one of the college departments.
 */
export function listedDepartmentCode(dept?: string | null): string | null {
  const lower = (dept ?? "").trim().toLowerCase();
  if (!lower) return null;
  const found = DEPARTMENTS.find(
    (d) => d.code.toLowerCase() === lower || d.name.toLowerCase() === lower || d.aliases.some((a) => a.toLowerCase() === lower)
  );
  return found ? found.code : null;
}

const DEPARTMENT_BADGE: Record<string, string> = {
  CSE: "bg-sky-500/10 text-sky-800 ring-sky-500/30",
  "CSE-AI&ML": "bg-violet-500/10 text-violet-800 ring-violet-500/30",
  "CSE-CYBER": "bg-rose-500/10 text-rose-800 ring-rose-500/30",
  "CSE-IOT": "bg-teal-500/10 text-teal-800 ring-teal-500/30",
  "AI&DS": "bg-indigo-500/10 text-indigo-800 ring-indigo-500/30",
  ECE: "bg-amber-500/10 text-amber-800 ring-amber-500/30",
  EEE: "bg-orange-500/10 text-orange-800 ring-orange-500/30",
  MECH: "bg-slate-500/10 text-slate-800 ring-slate-500/30",
  CIVIL: "bg-emerald-500/10 text-emerald-800 ring-emerald-500/30",
  MBA: "bg-fuchsia-500/10 text-fuchsia-800 ring-fuchsia-500/30",
  BBA: "bg-pink-500/10 text-pink-800 ring-pink-500/30",
  FED: "bg-lime-500/10 text-lime-800 ring-lime-500/30",
  ADMIN: "bg-[#FF634A]/10 text-[#C2381F] ring-[#FF634A]/30",
  VLSI: "bg-cyan-500/10 text-cyan-800 ring-cyan-500/30",
  MD: "bg-cyan-500/10 text-cyan-800 ring-cyan-500/30",
  PE: "bg-cyan-500/10 text-cyan-800 ring-cyan-500/30",
};

/** Fixed colour of a department's small tag (light tint with a ring); zinc for anything else */
export function departmentBadgeClass(dept?: string | null): string {
  return DEPARTMENT_BADGE[getDepartmentCode(dept)] ?? "bg-zinc-500/10 text-zinc-700 ring-zinc-500/30";
}

/** Dropdown label: "CSE (Computer Science & Engineering)" */
/** "CSE (Computer Science and Engineering)"; with `t` the full name in the screen's language (the code stays English) */
export function departmentLabel(d: DepartmentOption, t?: (s: string) => string): string {
  return `${d.code} (${t ? t(d.name) : d.name})`;
}

/**
 * Returns the short department code (e.g. "CSE", "ECE").
 */
export function getDepartmentCode(dept?: string | null): string {
  if (!dept || !dept.trim()) return "";
  const trimmed = dept.trim();
  const lower = trimmed.toLowerCase();
  const found = DEPARTMENTS.find(
    (d) =>
      d.code.toLowerCase() === lower ||
      d.name.toLowerCase() === lower ||
      d.aliases.some((a) => a.toLowerCase() === lower)
  );
  return found ? found.code : trimmed;
}

/**
 * Returns the formal full name of a department.
 */
export function getDepartmentFullName(dept?: string | null): string {
  if (!dept || !dept.trim()) return "";
  const trimmed = dept.trim();
  const lower = trimmed.toLowerCase();
  const found = DEPARTMENTS.find(
    (d) =>
      d.code.toLowerCase() === lower ||
      d.name.toLowerCase() === lower ||
      d.aliases.some((a) => a.toLowerCase() === lower)
  );
  return found ? found.name : trimmed;
}

