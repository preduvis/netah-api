import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { Admin } from 'src/admins/entities/admin.entity';
import { User } from 'src/users/entities/user.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { AdminAuditLog } from 'src/tasks/entities/admin-audit-log.entity';
import { NotificationType } from 'src/tasks/entities/notification.entity';
import { TaskStatusEnum } from 'src/tasks/dto/create-task.dto';
import { NotificationsService } from 'src/notifications/notifications.service';
import { Dispute } from './entities/dispute.entity';
import { DisputeEvent } from './entities/dispute-event.entity';
import { DisputeStatement } from './entities/dispute-statement.entity';
import { DisputeEvidence } from './entities/dispute-evidence.entity';
import { DisputeMessage } from './entities/dispute-message.entity';
import { DisputeNote } from './entities/dispute-note.entity';
import { DisputeResolution } from './entities/dispute-resolution.entity';
import { CloudinaryService } from 'src/cloudinary/cloudinary.service';
import { disputeConfig } from './dispute.config';
import { DisputeRealtime } from './dispute-realtime';
import {
  DisputeEventActor,
  DisputeEventKind,
  DisputeReason,
  DisputeRole,
  DisputeSeverity,
  DisputeStatus,
  MessageAudience,
  MessageSender,
  SEVERITY_ORDER,
} from './dispute.enums';

export type Actor =
  | { type: 'ADMIN'; admin: Admin; ip?: string }
  | { type: 'POSTER' | 'RUNNER'; user: User }
  | { type: 'SYSTEM' };

export const fullName = (u?: { firstName: string; lastName: string } | null) =>
  u ? `${u.firstName} ${u.lastName}` : null;

export const round2 = (n: number) =>
  Math.round((n + Number.EPSILON) * 100) / 100;
export const toCents = (n: number) => Math.round(Number(n) * 100);

/** Shared building blocks: events/audit, notifications, SLA, severity, views. */
@Injectable()
export class DisputeSupportService {
  private readonly logger = new Logger(DisputeSupportService.name);
  readonly cfg = disputeConfig();

  constructor(
    private readonly em: EntityManager,
    private readonly notifications: NotificationsService,
    private readonly cloudinary: CloudinaryService,
    readonly realtime: DisputeRealtime,
  ) {}

  // ───────────────────────── events & audit ─────────────────────────

  /**
   * Append a timeline event (and an admin audit-log row when an admin acted).
   * `client`: a string is the client-safe text; `true` reuses `text`; omitted
   * keeps the event internal. Admin-identifying text must never be passed as
   * `true`.
   */
  addEvent(
    em: EntityManager,
    dispute: Dispute,
    e: {
      actor: Actor;
      kind: DisputeEventKind;
      text: string;
      payload?: Record<string, any>;
      client?: string | true;
      beforeStatus?: DisputeStatus;
    },
  ) {
    const { actor } = e;
    const clientText = e.client === true ? e.text : e.client;
    const event = em.create(DisputeEvent, {
      dispute,
      actorType:
        actor.type === 'ADMIN'
          ? DisputeEventActor.ADMIN
          : actor.type === 'SYSTEM'
            ? DisputeEventActor.SYSTEM
            : (actor.type as unknown as DisputeEventActor),
      actorId:
        actor.type === 'ADMIN'
          ? String(actor.admin.id)
          : actor.type === 'SYSTEM'
            ? undefined
            : actor.user.uuid,
      actorName:
        actor.type === 'ADMIN'
          ? fullName(actor.admin)!
          : actor.type === 'SYSTEM'
            ? 'System'
            : fullName(actor.user)!,
      kind: e.kind,
      text: e.text,
      payload: { ...(e.payload ?? {}), ...(clientText ? { clientText } : {}) },
      clientVisible: clientText !== undefined,
    });

    if (actor.type === 'ADMIN') {
      em.create(AdminAuditLog, {
        admin: actor.admin,
        action: `DISPUTE_${e.kind}`,
        taskId: dispute.task?.publicId,
        note: e.text,
        ipAddress: actor.ip,
        beforeState: e.beforeStatus ? { status: e.beforeStatus } : undefined,
        afterState: { status: dispute.status },
        metadata: { disputeId: dispute.id, reference: dispute.reference },
      });
    }
    return event;
  }

  /** Never lets a notification failure break the action that triggered it. */
  async notify(user: User, title: string, message: string, task?: Task) {
    try {
      await this.notifications.createNotification(
        user,
        NotificationType.TASK_STATUS_CHANGED,
        title,
        message,
        task,
      );
    } catch (e) {
      this.logger.error(
        `Notification failed for user ${user.id}: ${e.message}`,
      );
    }
  }

  async notifyParty(
    dispute: Dispute,
    role: DisputeRole,
    title: string,
    msg: string,
  ) {
    const user = role === DisputeRole.POSTER ? dispute.poster : dispute.runner;
    await this.notify(user, title, msg, dispute.task);
  }

  async notifyBoth(dispute: Dispute, title: string, msg: string) {
    await this.notifyParty(dispute, DisputeRole.POSTER, title, msg);
    await this.notifyParty(dispute, DisputeRole.RUNNER, title, msg);
  }

  // ───────────────────────── severity & SLA ─────────────────────────

  async priorDisputes(em: EntityManager, user: User, beforeId?: number) {
    return em.count(Dispute, {
      $and: [
        { $or: [{ poster: user }, { runner: user }] },
        ...(beforeId ? [{ id: { $lt: beforeId } }] : []),
      ],
    });
  }

  computeSeverity(p: {
    amount: number;
    reason: DisputeReason;
    respondentPriorDisputes: number;
  }): DisputeSeverity {
    const c = this.cfg.severity;
    let idx = 0;
    const atLeast = (s: DisputeSeverity) => {
      idx = Math.max(idx, SEVERITY_ORDER.indexOf(s));
    };
    if (p.amount >= c.mediumAmount) atLeast(DisputeSeverity.MEDIUM);
    if (p.amount >= c.highAmount) atLeast(DisputeSeverity.HIGH);
    if (p.reason === DisputeReason.NO_SHOW || p.reason === DisputeReason.DAMAGE)
      atLeast(DisputeSeverity.MEDIUM);
    if (p.respondentPriorDisputes >= c.repeatPriorDisputes)
      idx = Math.min(idx + 1, SEVERITY_ORDER.length - 1);
    if (p.amount >= c.criticalAmount) atLeast(DisputeSeverity.CRITICAL);
    // TODO: raised-by user flagged by a fraud service → CRITICAL (no fraud service yet).
    return SEVERITY_ORDER[idx];
  }

  slaDue(severity: DisputeSeverity, from = new Date()) {
    return new Date(from.getTime() + this.cfg.slaHours[severity] * 3_600_000);
  }

  isAwaiting(d: Dispute) {
    return (
      d.status === DisputeStatus.AWAITING_POSTER ||
      d.status === DisputeStatus.AWAITING_RUNNER
    );
  }

  awaitedRole(d: Dispute): DisputeRole | null {
    if (d.status === DisputeStatus.AWAITING_POSTER) return DisputeRole.POSTER;
    if (d.status === DisputeStatus.AWAITING_RUNNER) return DisputeRole.RUNNER;
    return null;
  }

  /** Pause the SLA clock on entering AWAITING_*. */
  pauseSla(d: Dispute, now = new Date()) {
    d.slaRemainingSeconds = Math.max(
      0,
      Math.floor((d.slaDueAt.getTime() - now.getTime()) / 1000),
    );
  }

  /** Leave AWAITING_* → IN_REVIEW and resume the SLA with the stored time. */
  leaveAwaiting(d: Dispute, now = new Date()) {
    if (d.slaRemainingSeconds != null) {
      d.slaDueAt = new Date(now.getTime() + d.slaRemainingSeconds * 1000);
    }
    d.slaRemainingSeconds = undefined;
    d.awaitingDueAt = undefined;
    d.awaitingSince = undefined;
    d.reminded50At = undefined;
    d.reminded90At = undefined;
    d.status = DisputeStatus.IN_REVIEW;
  }

  // ───────────────────────── views ─────────────────────────

  async partyStats(em: EntityManager, user: User, beforeId?: number) {
    const asRunner = await em.find(Task, {
      assignedTo: user,
      status: TaskStatusEnum.COMPLETED,
      rating: { $ne: null },
    });
    const asPoster = await em.find(Task, {
      postedBy: user,
      status: TaskStatusEnum.COMPLETED,
      posterRating: { $ne: null },
    });
    const ratings = [
      ...asRunner.map((t) => t.rating!),
      ...asPoster.map((t) => t.posterRating!),
    ];
    return {
      id: user.uuid,
      name: fullName(user),
      rating: ratings.length
        ? parseFloat(
            (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1),
          )
        : null,
      completedTasks: await em.count(Task, {
        assignedTo: user,
        status: TaskStatusEnum.COMPLETED,
      }),
      priorDisputes: await this.priorDisputes(em, user, beforeId),
      memberSince: user.createdAt,
    };
  }

  private slaFields(d: Dispute) {
    return {
      slaDueAt: d.slaDueAt,
      slaPaused: this.isAwaiting(d),
      slaRemainingSeconds: d.slaRemainingSeconds ?? null,
    };
  }

  adminListItem(d: Dispute) {
    return {
      id: d.id,
      reference: d.reference,
      reason: d.reason,
      raisedByRole: d.raisedByRole,
      status: d.status,
      severity: d.severity,
      escrowAmount: Number(d.escrowAmount),
      ...this.slaFields(d),
      awaitingDueAt: d.awaitingDueAt ?? null,
      openedAt: d.openedAt,
      task: { id: d.task.publicId, title: d.task.title },
      poster: { id: d.poster.uuid, name: fullName(d.poster) },
      runner: { id: d.runner.uuid, name: fullName(d.runner) },
      assignee: d.assignee
        ? { id: d.assignee.id, name: fullName(d.assignee) }
        : null,
    };
  }

  signEvidenceUrl(ev: DisputeEvidence): string | null {
    if (!ev.fileKey) return null;
    const m = ev.metadata ?? {};
    return this.cloudinary.signedDownloadUrl(
      ev.fileKey,
      m.resourceType ?? 'image',
      m.format,
      this.cfg.signedUrlTtlSeconds,
    );
  }

  async adminDetail(em: EntityManager, d: Dispute) {
    await em.populate(d, ['task.category', 'poster', 'runner', 'assignee']);
    const [statements, evidence, messages, notes, events, resolution] =
      await Promise.all([
        em.find(DisputeStatement, { dispute: d }),
        em.find(
          DisputeEvidence,
          { dispute: d },
          { orderBy: { createdAt: 'ASC' } },
        ),
        em.find(
          DisputeMessage,
          { dispute: d },
          {
            orderBy: { createdAt: 'ASC' },
            populate: ['senderUser', 'senderAdmin'],
          },
        ),
        em.find(
          DisputeNote,
          { dispute: d },
          { orderBy: { createdAt: 'ASC' }, populate: ['admin'] },
        ),
        em.find(
          DisputeEvent,
          { dispute: d },
          { orderBy: { createdAt: 'ASC' } },
        ),
        em.findOne(
          DisputeResolution,
          { dispute: d, supersededAt: null },
          { populate: ['decidedBy'] },
        ),
      ]);

    const stmt = (r: DisputeRole) => {
      const s = statements.find((x) => x.partyRole === r);
      return s
        ? {
            statement: s.statement,
            requestedOutcome: s.requestedOutcome,
            requestedAmount:
              s.requestedAmount != null ? Number(s.requestedAmount) : null,
            acceptsClaim: s.acceptsClaim,
            submittedAt: s.submittedAt,
          }
        : null;
    };

    return {
      ...this.adminListItem(d),
      currency: d.currency,
      reopenCount: d.reopenCount,
      appeal: d.appealRequestedAt
        ? { requestedAt: d.appealRequestedAt, reason: d.appealReason }
        : null,
      task: {
        id: d.task.publicId,
        title: d.task.title,
        category: d.task.category?.name ?? null,
      },
      poster: await this.partyStats(em, d.poster, d.id),
      runner: await this.partyStats(em, d.runner, d.id),
      posterStatement: stmt(DisputeRole.POSTER),
      runnerStatement: stmt(DisputeRole.RUNNER),
      evidence: evidence.map((e) => ({
        id: e.id,
        party: e.partyRole,
        kind: e.kind,
        title: e.title,
        note: e.note ?? null,
        mimeType: e.mimeType ?? null,
        at: e.createdAt,
        assessment: e.adminAssessment ?? null,
        // Short-lived, minted per request.
        downloadUrl: this.signEvidenceUrl(e),
      })),
      messages: messages.map((m) => ({
        id: m.id,
        at: m.createdAt,
        from: m.senderType,
        to: m.senderType === MessageSender.ADMIN ? m.audience : 'ADMIN',
        author:
          m.senderType === MessageSender.ADMIN
            ? fullName(m.senderAdmin)
            : fullName(m.senderUser),
        text: m.body,
      })),
      notes: notes.map((n) => ({
        id: n.id,
        at: n.createdAt,
        author: fullName(n.admin),
        text: n.body,
      })),
      timeline: events.map((ev) => ({
        id: ev.id,
        at: ev.createdAt,
        actor: ev.actorName,
        kind: ev.kind,
        text: ev.text,
      })),
      resolution: resolution
        ? {
            outcome: resolution.outcome,
            posterAmount: Number(resolution.posterAmount),
            runnerAmount: Number(resolution.runnerAmount),
            rationale: resolution.rationale,
            notified: resolution.notified,
            followUps: resolution.followUps ?? [],
            decidedBy: fullName(resolution.decidedBy),
            decidedAt: resolution.decidedAt,
            ledgerTxIds: resolution.ledgerTxIds ?? [],
          }
        : null,
    };
  }

  // ───────────────────────── client view ─────────────────────────

  roleOf(d: Dispute, user: User): DisputeRole | null {
    if (d.poster.id === user.id) return DisputeRole.POSTER;
    if (d.runner.id === user.id) return DisputeRole.RUNNER;
    return null;
  }

  clientStatus(d: Dispute, role: DisputeRole) {
    switch (d.status) {
      case DisputeStatus.NEW:
        return 'RECEIVED';
      case DisputeStatus.IN_REVIEW:
      case DisputeStatus.ESCALATED:
        return 'UNDER_REVIEW';
      case DisputeStatus.AWAITING_POSTER:
      case DisputeStatus.AWAITING_RUNNER:
        return this.awaitedRole(d) === role
          ? 'ACTION_NEEDED'
          : 'WAITING_FOR_OTHER_PARTY';
      case DisputeStatus.RESOLVED:
        return 'RESOLVED';
    }
  }

  async clientView(em: EntityManager, d: Dispute, role: DisputeRole) {
    await em.populate(d, ['task']);
    const other =
      role === DisputeRole.POSTER ? DisputeRole.RUNNER : DisputeRole.POSTER;
    const [statements, myEvidence, events, resolution] = await Promise.all([
      em.find(DisputeStatement, { dispute: d }),
      em.find(
        DisputeEvidence,
        { dispute: d, partyRole: role },
        { orderBy: { createdAt: 'ASC' } },
      ),
      em.find(
        DisputeEvent,
        { dispute: d, clientVisible: true },
        { orderBy: { createdAt: 'ASC' } },
      ),
      em.findOne(DisputeResolution, { dispute: d, supersededAt: null }),
    ]);
    const mine = statements.find((s) => s.partyRole === role);
    const theirs = statements.find((s) => s.partyRole === other);
    const awaited = this.awaitedRole(d);
    const resolved = d.status === DisputeStatus.RESOLVED;
    const respondent = d.raisedByRole === role ? false : true;

    const appealDeadline =
      resolution?.decidedAt &&
      new Date(
        resolution.decidedAt.getTime() + this.cfg.appealWindowDays * 86_400_000,
      );

    return {
      id: d.id,
      reference: d.reference,
      yourRole: role,
      status: this.clientStatus(d, role),
      statusDetail: {
        awaiting: awaited ? (awaited === role ? 'YOU' : 'OTHER_PARTY') : null,
        dueAt: awaited ? (d.awaitingDueAt ?? null) : null,
      },
      reason: d.reason,
      task: { id: d.task.publicId, title: d.task.title },
      amountOnHold: resolved ? 0 : Number(d.escrowAmount),
      openedAt: d.openedAt,
      yourStatement: mine
        ? {
            statement: mine.statement,
            requestedOutcome: mine.requestedOutcome,
            requestedAmount:
              mine.requestedAmount != null
                ? Number(mine.requestedAmount)
                : null,
          }
        : null,
      // v1: the other side's statement is never shown to a party (§8.1).
      otherPartyStatement: null,
      otherPartyHasResponded: !!theirs,
      evidence: myEvidence.map((e) => ({
        id: e.id,
        title: e.title,
        note: e.note ?? null,
        kind: e.kind,
        mine: true,
        url: this.signEvidenceUrl(e),
      })),
      timeline: events.map((e) => ({
        at: e.createdAt,
        text: (e.payload as any)?.clientText ?? e.text,
      })),
      outcome:
        resolved && resolution?.notified
          ? {
              outcome: resolution.outcome,
              yourAmount: Number(
                role === DisputeRole.POSTER
                  ? resolution.posterAmount
                  : resolution.runnerAmount,
              ),
              rationale: resolution.rationale,
              decidedAt: resolution.decidedAt,
            }
          : null,
      canRespond: respondent && !mine && !resolved,
      canAddEvidence:
        !resolved && myEvidence.length < this.cfg.maxEvidencePerParty,
      canAppeal:
        resolved &&
        !!resolution?.notified &&
        !d.appealRequestedAt &&
        !!appealDeadline &&
        appealDeadline.getTime() > Date.now(),
    };
  }

  /** Visible thread for one party (§3.4). */
  async clientMessages(em: EntityManager, d: Dispute, role: DisputeRole) {
    const rows = await em.find(
      DisputeMessage,
      {
        dispute: d,
        $or: [
          { senderType: role as unknown as MessageSender },
          {
            senderType: MessageSender.ADMIN,
            audience: {
              $in: [role as unknown as MessageAudience, MessageAudience.BOTH],
            },
          },
        ],
      },
      { orderBy: { createdAt: 'ASC' } },
    );
    return rows.map((m) => this.clientMessage(m, role));
  }

  clientMessage(m: DisputeMessage, role: DisputeRole) {
    return {
      id: m.id,
      at: m.createdAt,
      from: m.senderType === MessageSender.ADMIN ? 'CASE_TEAM' : 'YOU',
      author: m.senderType === MessageSender.ADMIN ? 'Resolution team' : 'You',
      text: m.body,
      isRead: m.isRead,
      yourRole: role,
    };
  }
}
