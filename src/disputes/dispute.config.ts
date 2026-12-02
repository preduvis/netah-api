import { DisputeSeverity } from './dispute.enums';

const num = (key: string, fallback: number) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) &&
    process.env[key] !== '' &&
    process.env[key] != null
    ? v
    : fallback;
};

/**
 * Every threshold in the spec marked "(assumption)" lives here, overridable by
 * env var, so product/finance can change them without a code change.
 */
export const disputeConfig = () => ({
  windowDays: num('DISPUTE_WINDOW_DAYS', 7),
  appealWindowDays: num('DISPUTE_APPEAL_WINDOW_DAYS', 7),
  maxPerUserPerDay: num('DISPUTE_MAX_PER_USER_PER_DAY', 3),
  severity: {
    mediumAmount: num('DISPUTE_SEV_MEDIUM_AMOUNT', 50_000),
    highAmount: num('DISPUTE_SEV_HIGH_AMOUNT', 100_000),
    criticalAmount: num('DISPUTE_SEV_CRITICAL_AMOUNT', 150_000),
    repeatPriorDisputes: num('DISPUTE_REPEAT_THRESHOLD', 3),
  },
  slaHours: {
    [DisputeSeverity.CRITICAL]: num('DISPUTE_SLA_CRITICAL_H', 4),
    [DisputeSeverity.HIGH]: num('DISPUTE_SLA_HIGH_H', 24),
    [DisputeSeverity.MEDIUM]: num('DISPUTE_SLA_MEDIUM_H', 48),
    [DisputeSeverity.LOW]: num('DISPUTE_SLA_LOW_H', 72),
  } as Record<DisputeSeverity, number>,
  slaAtRiskHours: 2,
  reopenSlaHours: num('DISPUTE_REOPEN_SLA_H', 24),
  defaultResponseHours: 24,
  maxResponseHours: 168,
  /** Decisions at/above this need a second approver. 0 disables (deferred to finance). */
  highValueApprovalAmount: num('DISPUTE_HIGH_VALUE_AMOUNT', 0),
  maxEvidencePerParty: num('DISPUTE_MAX_EVIDENCE_PER_PARTY', 20),
  maxFileBytes: num('DISPUTE_MAX_FILE_BYTES', 10 * 1024 * 1024),
  maxVideoBytes: num('DISPUTE_MAX_VIDEO_BYTES', 50 * 1024 * 1024),
  signedUrlTtlSeconds: 15 * 60,
});

export const ALLOWED_EVIDENCE_MIME = [
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/webp',
  'application/pdf',
  'video/mp4',
];
