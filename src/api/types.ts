export type Role = 'ADMIN' | 'BID_MANAGER' | 'BIDDER' | 'CALLER'

export type User = {
  id: number
  name: string
  email: string
  /** Primary role (highest priority among roles). */
  role: Role
  /** All roles held by this member. */
  roles: Role[]
  isActive: boolean
  avatarUrl: string | null
  created_at: string
  signInPassword?: string | null
}

export type MemberDetail = User & {
  assignedProfileCount: number
  signInPassword: string | null
}

export type AuthResponse = {
  accessToken: string
  user: User
}

export type LoginHistoryRow = {
  id: number
  userId: number
  username: string
  displayName: string
  role: Role
  ipAddress: string
  country: string | null
  region: string | null
  city: string | null
  location: string
  userAgent: string | null
  device: string | null
  browser: string | null
  os: string | null
  deviceSummary: string
  gmailAddresses: string[]
  createdAt: string
  lastSeenAt: string
  durationMs: number
  active: boolean
}

export type LoginHistoryListResponse = {
  items: LoginHistoryRow[]
  summary: {
    total: number
    today: number
    uniqueUsersToday: number
    uniqueCountries: number
    uniqueUsers: number
    totalDurationMs: number
  }
}

export type WorkExperience = {
  id: number
  candidateProfileId: number
  companyName: string
  industry: string | null
  city: string | null
  state: string | null
  startDate: string
  endDate: string | null
  currentlyWorksHere: boolean
  sortOrder: number
}

export type Education = {
  id: number
  candidateProfileId: number
  institutionName: string
  degree: string | null
  fromDate: string | null
  toDate: string | null
  sortOrder: number
}

export type CandidateProfile = {
  id: number
  profileName: string
  firstName: string | null
  middleName: string | null
  lastName: string | null
  email: string | null
  phoneNumber: string | null
  gender: string | null
  dateOfBirth: string | null
  streetAddress: string | null
  city: string | null
  stateRegion: string | null
  zipPostalCode: string | null
  linkedinUrl: string | null
  githubUrl: string | null
  portfolioUrl: string | null
  raceEthnicity: string | null
  veteranStatus: string | null
  disabilityStatus: string | null
  status: string
  assignedBidderId: number | null
  assignedUser: { id: number; name: string; email: string; avatarUrl?: string | null } | null
  applicationCount?: number
  interviewCount?: number
  experiences: WorkExperience[]
  educations: Education[]
  created_at: string
  updated_at: string
}

export type BidderProfile = CandidateProfile

export type ActivityRow = {
  candidateProfileId: number
  profileName: string
  resumesGenerated: number
  applications: number
  interviews: number
}

export type ActivityBidderRow = {
  bidderId: number
  bidderName: string | null
  bidderEmail: string | null
  resumesGenerated: number
  applications: number
  interviews: number
}

export type ActivityEvent = {
  id: number
  candidateProfileId: number | null
  profileName: string | null
  bidderId: number | null
  bidderName: string | null
  bidderEmail: string | null
  type: string
  delta: number
  source: string
  note: string | null
  occurredAt: string
}

export type DashboardTeamBidder = {
  id: number
  name: string
  email: string
  isActive: boolean
  role?: Role
  roles?: Role[]
  applications: number
  interviews: number
  todayApplications: number
  todayInterviews: number
  weekApplications: number
  weekInterviews: number
}

export type DashboardDayPoint = {
  date: string
  applications: number
  interviews: number
}

export type DashboardActivityItem = {
  id: string
  at: string
  title: string
  detail: string
}

export type DashboardSummary = {
  role: Role
  from: string
  to: string
  byCandidate: ActivityRow[]
  activeBidderCount: number
  bidderCount: number
  applications: number
  interviews: number
  previousApplications: number
  previousInterviews: number
  todayApplications: number
  todayInterviews: number
  weekApplications: number
  weekInterviews: number
  /** Raw JiraCoders total for the selected period. Admin only; null for everyone else. */
  jiraApplications: number | null
  /** Weekday Jira application towers for the admin KPI sparkline. */
  jiraWeekDaily: DashboardDayPoint[] | null
  daily: DashboardDayPoint[]
  weekDaily: DashboardDayPoint[]
  bidders: DashboardTeamBidder[]
  recent: DashboardActivityItem[]
}

export type Interview = {
  id: number
  candidateProfileId: number
  profileName: string | null
  jobApplicationId: number | null
  applicationCompany: string | null
  applicationJobTitle: string | null
  bidderId: number | null
  bidderName: string | null
  company: string
  jobTitle: string
  startsAt: string
  round: string | null
  source: string | null
  status: string
  method: string | null
  result: string | null
  notes: string | null
  createdById: number
  created_at: string
  updated_at: string
}

export type Project = {
  id: number
  title: string
  description: string | null
  status: string
  opensAt: string | null
  closesAt: string | null
  awardedSubmissionId: number | null
  createdById: number
  created_at: string
  updated_at: string
}

export type BidInvitation = {
  id: number
  projectId: number
  projectTitle: string | null
  bidderProfileId: number
  bidderName: string | null
  status: string
  invitedById: number
  created_at: string
  updated_at: string
}

export type BidSubmission = {
  id: number
  projectId: number
  projectTitle: string | null
  bidderProfileId: number
  bidderName: string | null
  invitationId: number
  amount: number
  currency: string
  notes: string | null
  status: string
  createdById: number
  created_at: string
  updated_at: string
}

export type JobApplication = {
  id: number
  candidateProfileId: number
  profileName: string | null
  candidateFullName: string | null
  bidderId: number | null
  bidderName: string | null
  bidderEmail: string | null
  createdByUserId: number | null
  companyName: string
  jobTitle: string
  location: string | null
  jobUrl: string | null
  source: string
  sourceExternalId: string | null
  talynApplicationId: string | null
  appliedAt: string
  status: string
  notes: string | null
  interviewCount?: number
  interviews?: ApplicationInterview[]
  jobDescriptionText?: string | null
  resumeText?: string | null
  created_at: string
  updated_at: string
}

export type ApplicationInterview = {
  id: number
  round: string | null
  startsAt: string
  method: string | null
  status: string
  result: string | null
  notes?: string | null
}

export type ApplicationTableRow = {
  id: number
  companyName: string
  jobTitle: string
  source: string
  status: string
  outcome: string | null
  appliedAt: string
  jobUrl: string | null
  candidateFullName: string | null
  candidateAvatarUrl: string | null
  profileName: string | null
  bidderId: number | null
  bidderName: string | null
  notes?: string | null
  jobDescriptionText?: string | null
  resumeUrl?: string | null
  resumeText?: string | null
  salary?: string | null
  expYears?: string | null
  profileId?: number | null
  interviewCount?: number
  interviews?: Array<{
    id: number
    summary: string | null
    startsAt: string | null
    status: string | null
  }>
  statusHistory?: Array<{
    id: number
    status: string | null
    outcome: string | null
    changedAt: string | null
    changedBy: string | null
  }>
  profileWorkHistory?: Array<{
    companyName: string | null
    startDate: string | null
    endDate: string | null
    isPresent: boolean
  }>
  profileEducation?: Array<{
    degree: string | null
    institutionName: string | null
    startDate: string | null
    endDate: string | null
    isPresent: boolean
  }>
}

export type ApplicationTablePage = {
  items: ApplicationTableRow[]
  count: number | null
  page: number
  limit: number
}

export type ApplicationBidderOption = {
  id: number
  name: string
  username: string | null
  isActive: boolean
  applicationsCount: number
  jiraName?: string | null
  jiraUsername?: string | null
}

export type BidderWeeklyPayment = {
  id: number
  bidderId: number
  bidderName: string | null
  bidderEmail: string | null
  applicationCount: number
  interviewCount: number
  applicationRate: string
  interviewRate: string
  applicationPayAmount: string
  interviewPayAmount: string
  totalAmount: string
  status: string
}

export type ManagerWeeklyPayment = {
  id: number
  managerId: number
  managerName: string | null
  managerEmail: string | null
  weeklySalaryRate: string
  totalAmount: string
  status: string
}

export type CompensationWeek = {
  from: string
  to: string
  bidders: BidderWeeklyPayment[]
  managers: ManagerWeeklyPayment[]
  summary: {
    bidderPayTotal: string
    managerSalaryTotal: string
    payrollTotal: string
  }
}

export type DailySubmissionStatus = 'DRAFT' | 'SUBMITTED' | 'REVIEWED'

export type DailySubmissionRow = {
  id: number
  bidderId: number
  bidderName: string
  bidderEmail: string
  bidderRole?: Role
  bidderAvatarUrl?: string | null
  assignedProfileCount: number
  systemApplicationCount: number
  gmailConfirmedApplicationCount: number | null
  applicationDifference: number | null
  systemInterviewCount: number
  verifiedInterviewCount: number | null
  interviewDifference: number | null
  webApplications?: number | null
  notes: string | null
}

export type DailySubmissionDetail = {
  id: number
  reportingDate: string
  status: DailySubmissionStatus
  manager: {
    id: number
    name: string
    email: string
    role?: Role
    avatarUrl?: string | null
  } | null
  submittedAt: string | null
  reviewedAt: string | null
  reviewedByUser: { id: number; name: string } | null
  updated_at: string
  created_at: string
  unread?: boolean
  webApplications: number | null
  rows: DailySubmissionRow[]
}

export type DailySubmissionListItem = {
  id: number
  reportingDate: string
  status: DailySubmissionStatus
  manager: {
    id: number
    name: string
    email: string
    role?: Role
    avatarUrl?: string | null
  } | null
  submittedAt: string | null
  reviewedAt: string | null
  updated_at: string
  systemApplications: number
  webApplications: number | null
  gmailConfirmed: number
  applicationDifference: number
  systemInterviews: number
  verifiedInterviews: number
  interviewDifference: number
  bidderCount: number
  bidderIds: number[]
  unread: boolean
}

export type DailyWebCounts = {
  days: Array<{
    date: string
    webApplications: number | null
    bidders: Array<{ bidderId: number; webApplications: number }>
  }>
}

export type BidderWeeklyWorkDay = {
  reportingDate: string
  applications: number
  interviews: number
}

export type BidderWeeklyWorkStatus = {
  bidderId: number
  applications: number
  interviews: number
  confirmedDays: number
  days: BidderWeeklyWorkDay[]
}

export type BidderWeeklyWorkStatusResponse = {
  period: 'current' | 'previous' | 'days14' | 'days30'
  periodStart: string
  periodEnd: string
  days: string[]
  bidders: BidderWeeklyWorkStatus[]
}

export type CalendarAccount = {
  id: number
  provider: string
  email: string
  displayName: string
  initials: string
  color: string
  assignedBidderId: number | null
  assignedBidderName: string | null
  syncError?: string | null
}

export type CallerProfile = {
  id: number
  profileName: string
  fullName: string
  email: string | null
  status: string
  assignedAt: string | null
}

export type CallerProfileDetail = CallerProfile & {
  phone: string | null
  location: string | null
  linkedinUrl: string | null
  githubUrl: string | null
  portfolioUrl: string | null
  experiences: Array<{
    companyName: string
    role: string | null
    location: string | null
    startDate: string
    endDate: string | null
    current: boolean
  }>
  educations: Array<{
    institutionName: string
    degree: string | null
    fromDate: string | null
    toDate: string | null
  }>
}

export type Caller = {
  id: number
  name: string
  email: string
  isActive: boolean
  avatarUrl: string | null
  profiles: CallerProfile[]
}

export type AssignableProfile = Omit<CallerProfile, 'assignedAt'> & {
  callerIds: number[]
}

export type CalendarBidder = {
  id: number
  name: string
  email: string
  role: string
  calendarEmail: string | null
  calendarEmails: string[]
  accountId: number | null
  accountIds: number[]
  color: string
  initials: string
}

export type CalendarGuest = {
  name: string
  email: string
  status: 'accepted' | 'declined' | 'tentative' | 'needsAction'
}

export type CalendarEvent = {
  id: string
  accountId: number
  bidderId: number | null
  title: string
  start: string
  end: string | null
  allDay: boolean
  color: string
  email: string
  initials: string
  profileName: string | null
  location: string | null
  description: string | null
  joinUrl: string | null
  htmlLink: string | null
  organizerName: string | null
  organizerEmail: string | null
  guests: CalendarGuest[]
  /** FIRST is the default exact interview. NEXT and OTHER fade when exact-only is on. */
  kind?: 'FIRST' | 'NEXT' | 'OTHER'
  /** Why this schedule is Other. Present only when kind is OTHER. */
  otherReason?: string | null
}

export type CalendarConnectLink = {
  url: string
  startUrl: string
  expiresAt: string
  provider: string
}

export type WalletTransactionType =
  | 'RECEIVED'
  | 'PAYMENT'
  | 'BILLING'
  | 'PAYROLL'
  | 'ADJUSTMENT'

export type WalletDirection = 'IN' | 'OUT'
export type WalletMethod = 'BANK' | 'WIRE' | 'CASH' | 'CARD' | 'CHECK' | 'OTHER'
export type WalletStatus = 'POSTED' | 'VOID'

export type WalletTransaction = {
  id: number
  occurredOn: string
  type: WalletTransactionType
  direction: WalletDirection
  amount: string
  signedAmount: string
  counterparty: string
  method: WalletMethod
  reference: string | null
  notes: string | null
  status: WalletStatus
  balanceAfter: string | null
  createdByName: string | null
  voidedByName: string | null
  voidedAt: string | null
  voidReason: string | null
  createdAt: string
}

export type WalletSparkPoint = {
  date: string
  net: string
  netCents: number
}

export type WalletMonthPoint = {
  ym: string
  in: string
  out: string
  net: string
  netCents: number
  count: number
}

export type WalletLedger = {
  summary: {
    balance: string
    postedCount: number
    periodCount: number
    periodIn: string
    periodOut: string
    periodNet: string
    received: string
    payment: string
    billing: string
    payroll: string
    adjustment: string
    previousPeriodIn: string | null
    previousPeriodOut: string | null
    previousPeriodNet: string | null
  }
  spark: WalletSparkPoint[]
  months: WalletMonthPoint[]
  items: WalletTransaction[]
}



export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE'
export type TaskRepeat = 'NONE' | 'DAILY' | 'WEEKDAYS' | 'CUSTOM'
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH'

export type TaskPerson = {
  id: number
  name: string
  role: Role
  avatarUrl: string | null
}

export type TaskItem = {
  id: number
  key: string
  title: string
  description: string | null
  status: TaskStatus
  priority: TaskPriority
  dueDate: string | null
  repeat: TaskRepeat
  repeatDays: number | null
  startDate: string
  endDate: string | null
  /** When the signed-in member was added as an assignee. */
  assignedAt: string | null
  /** Assignees who completed their daily part: in range for recurring tasks, all-time for one-time tasks. */
  completions: { date: string; userId: number }[]
  completedAt: string | null
  created_at: string
  updated_at: string
  reporter: TaskPerson | null
  assignees: TaskPerson[]
  commentCount: number
}

export type TaskSummary = {
  open: number
  inProgress: number
  overdue: number
  doneThisWeek: number
  assignedToMe: number
}

export type TaskList = {
  summary: TaskSummary
  range?: { from: string; to: string }
  tasks: TaskItem[]
}

export type TaskActivityEntry = {
  id: number
  kind:
    | 'CREATED'
    | 'COMMENT'
    | 'STATUS'
    | 'ASSIGNEE'
    | 'PRIORITY'
    | 'TYPE'
    | 'DUE_DATE'
    | 'TITLE'
    | 'DESCRIPTION'
    | 'SCHEDULE'
    | 'COMPLETED'
    | 'REOPENED'
  fromValue: string | null
  toValue: string | null
  body: string | null
  created_at: string
  actor: TaskPerson | null
}

export type TaskDetail = TaskItem & {
  activity: TaskActivityEntry[]
  permissions: { canEdit: boolean; canDelete: boolean; canComplete: boolean; canCompleteDaily: boolean }
}
