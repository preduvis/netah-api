export enum DisputeStatus {
  NEW = 'NEW',
  IN_REVIEW = 'IN_REVIEW',
  AWAITING_POSTER = 'AWAITING_POSTER',
  AWAITING_RUNNER = 'AWAITING_RUNNER',
  ESCALATED = 'ESCALATED',
  RESOLVED = 'RESOLVED',
}

export enum DisputeRole {
  POSTER = 'POSTER',
  RUNNER = 'RUNNER',
}

export enum DisputeReason {
  NOT_DELIVERED = 'NOT_DELIVERED',
  POOR_QUALITY = 'POOR_QUALITY',
  OVERCHARGED = 'OVERCHARGED',
  NO_SHOW = 'NO_SHOW',
  DAMAGE = 'DAMAGE',
  PAYMENT_NOT_RELEASED = 'PAYMENT_NOT_RELEASED',
  OTHER = 'OTHER',
}

export const POSTER_REASONS = [
  DisputeReason.NOT_DELIVERED,
  DisputeReason.POOR_QUALITY,
  DisputeReason.OVERCHARGED,
  DisputeReason.DAMAGE,
  DisputeReason.NO_SHOW,
  DisputeReason.OTHER,
];
export const RUNNER_REASONS = [
  DisputeReason.PAYMENT_NOT_RELEASED,
  DisputeReason.OTHER,
];

export enum DisputeSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}
export const SEVERITY_ORDER = [
  DisputeSeverity.LOW,
  DisputeSeverity.MEDIUM,
  DisputeSeverity.HIGH,
  DisputeSeverity.CRITICAL,
];

export enum RequestedOutcome {
  FULL_REFUND = 'FULL_REFUND',
  PARTIAL_REFUND = 'PARTIAL_REFUND',
  RELEASE_PAYMENT = 'RELEASE_PAYMENT',
  OTHER = 'OTHER',
}

export enum EvidenceKind {
  PHOTO = 'PHOTO',
  CHAT = 'CHAT',
  RECEIPT = 'RECEIPT',
  STATEMENT = 'STATEMENT',
  LOCATION = 'LOCATION',
}

export enum EvidenceAssessment {
  SUPPORTS_POSTER = 'SUPPORTS_POSTER',
  SUPPORTS_RUNNER = 'SUPPORTS_RUNNER',
  NEUTRAL = 'NEUTRAL',
}

export enum MessageSender {
  POSTER = 'POSTER',
  RUNNER = 'RUNNER',
  ADMIN = 'ADMIN',
}

export enum MessageAudience {
  POSTER = 'POSTER',
  RUNNER = 'RUNNER',
  BOTH = 'BOTH',
}

export enum DisputeEventActor {
  POSTER = 'POSTER',
  RUNNER = 'RUNNER',
  ADMIN = 'ADMIN',
  SYSTEM = 'SYSTEM',
}

export enum DisputeEventKind {
  OPENED = 'OPENED',
  ASSIGNED = 'ASSIGNED',
  REQUESTED = 'REQUESTED',
  RESPONDED = 'RESPONDED',
  ESCALATED = 'ESCALATED',
  EVIDENCE = 'EVIDENCE',
  NOTE = 'NOTE',
  RESOLVED = 'RESOLVED',
  REOPENED = 'REOPENED',
  SLA_BREACHED = 'SLA_BREACHED',
  SLA_AT_RISK = 'SLA_AT_RISK',
  APPEAL_REQUESTED = 'APPEAL_REQUESTED',
  REMINDER = 'REMINDER',
  FOLLOW_UP = 'FOLLOW_UP',
  AUTO_RESPONSE_TIMEOUT = 'AUTO_RESPONSE_TIMEOUT',
}

export enum ResolutionOutcome {
  REFUND_POSTER = 'REFUND_POSTER',
  RELEASE_RUNNER = 'RELEASE_RUNNER',
  SPLIT = 'SPLIT',
}

export enum FollowUp {
  WARN_POSTER = 'WARN_POSTER',
  WARN_RUNNER = 'WARN_RUNNER',
  REFER_FRAUD = 'REFER_FRAUD',
}

export enum DisputePermission {
  READ = 'disputes:read',
  ASSIGN = 'disputes:assign',
  REVIEW = 'disputes:review',
  RESOLVE = 'disputes:resolve',
  RESOLVE_ESCALATED = 'disputes:resolve_escalated',
  REOPEN = 'disputes:reopen',
}

/** Permissions every admin has unless `Admin.permissions` is set explicitly. */
export const DEFAULT_ADMIN_PERMISSIONS = [
  DisputePermission.READ,
  DisputePermission.ASSIGN,
  DisputePermission.REVIEW,
  DisputePermission.RESOLVE,
  DisputePermission.REOPEN,
];

/** Dispute states that are not RESOLVED. */
export const ACTIVE_STATUSES = [
  DisputeStatus.NEW,
  DisputeStatus.IN_REVIEW,
  DisputeStatus.AWAITING_POSTER,
  DisputeStatus.AWAITING_RUNNER,
  DisputeStatus.ESCALATED,
];
