import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { EntityManager, raw } from '@mikro-orm/postgresql';
import { UniqueConstraintViolationException } from '@mikro-orm/core';
import { Admin } from 'src/admins/entities/admin.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { Payment, PaymentStatus } from 'src/tasks/entities/payment.entity';
import {
  ActivityType,
  ActorRole,
  TaskActivity,
} from 'src/tasks/entities/task-activity.entity';
import {
  FlagReporterRole,
  FlagStatus,
  FlagSeverity,
  TaskFlag,
} from 'src/tasks/entities/task-flag.entity';
import { AdminAuditLog } from 'src/tasks/entities/admin-audit-log.entity';
import { TaskStatusEnum } from 'src/tasks/dto/create-task.dto';
import { Dispute } from './entities/dispute.entity';
import { DisputeEvidence } from './entities/dispute-evidence.entity';
import { DisputeMessage } from './entities/dispute-message.entity';
import { DisputeNote } from './entities/dispute-note.entity';
import { DisputeResolution } from './entities/dispute-resolution.entity';
import {
  Actor,
  DisputeSupportService,
  fullName,
  toCents,
} from './dispute-support.service';
import { err } from './dispute.errors';
import { hasPermission } from './admin-permissions';
import {
  ACTIVE_STATUSES,
  DisputePermission,
  DisputeEventKind,
  DisputeRole,
  DisputeSeverity,
  DisputeStatus,
  FollowUp,
  MessageAudience,
  MessageSender,
  ResolutionOutcome,
  SEVERITY_ORDER,
} from './dispute.enums';
import {
  AddNoteDto,
  AdminSendMessageDto,
  AssessEvidenceDto,
  DisputeQueue,
  EscalateDisputeDto,
  ListDisputesQueryDto,
  ReopenDisputeDto,
  RequestInfoDto,
  ResolveDisputeDto,
  SetSeverityDto,
} from './dto/admin-dispute.dto';

const naira = (n: number) =>
  `₦${Number(n).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const SORTABLE = new Set([
  'openedAt',
  'slaDueAt',
  'escrowAmount',
  'resolvedAt',
  'severity',
  'status',
]);

@Injectable()
export class DisputesService {
  private readonly logger = new Logger(DisputesService.name);

  constructor(
    private readonly em: EntityManager,
    private readonly s: DisputeSupportService,
  ) {}

  // ───────────────────────── reads ─────────────────────────

  async load(em: EntityManager, id: number) {
    const d = await em.findOne(Dispute, id, {
      populate: ['task', 'poster', 'runner', 'assignee', 'payment'],
    });
    if (!d) throw err.notFound();
    return d;
  }

  private queueWhere(queue: DisputeQueue, admin: Admin): Record<string, any> {
    const active = { status: { $ne: DisputeStatus.RESOLVED } };
    switch (queue) {
      case 'mine':
        return { ...active, assignee: admin.id };
      case 'unassigned':
        return { ...active, assignee: null };
      case 'waiting':
        return {
          status: {
            $in: [DisputeStatus.AWAITING_POSTER, DisputeStatus.AWAITING_RUNNER],
          },
        };
      case 'escalated':
        return { status: DisputeStatus.ESCALATED };
      case 'resolved':
        return { status: DisputeStatus.RESOLVED };
      default:
        return active;
    }
  }

  private buildWhere(q: ListDisputesQueryDto, admin: Admin) {
    const and: any[] = [this.queueWhere(q.queue ?? 'active', admin)];
    if (q.status) and.push({ status: q.status });
    if (q.severity) and.push({ severity: q.severity });
    if (q.reason) and.push({ reason: q.reason });

    const search = q.search?.trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      const or: any[] = [{ task: { title: { $ilike: like } } }];
      const ref = /^(?:dsp-)?(\d{1,9})$/i.exec(search);
      if (ref) or.push({ id: Number(ref[1]) });
      if (/^[0-9a-f-]{36}$/i.test(search))
        or.push({ task: { publicId: search } });
      const tokens = search
        .split(/\s+/)
        .map((t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`);
      for (const party of ['poster', 'runner']) {
        or.push({
          $and: tokens.map((t) => ({
            $or: [
              { [party]: { firstName: { $ilike: t } } },
              { [party]: { lastName: { $ilike: t } } },
            ],
          })),
        });
      }
      and.push({ $or: or });
    }
    return { $and: and };
  }

  private buildOrder(q: ListDisputesQueryDto): any[] {
    const severityRank = raw(
      (a) =>
        `case ${a}.severity when 'CRITICAL' then 4 when 'HIGH' then 3 when 'MEDIUM' then 2 else 1 end`,
    );
    if (q.sort) {
      const [field, dirRaw] = q.sort.split(':');
      if (SORTABLE.has(field)) {
        const dir = dirRaw?.toLowerCase() === 'asc' ? 'asc' : 'desc';
        return field === 'severity'
          ? [{ [severityRank]: dir }, { slaDueAt: 'asc' }]
          : [{ [field]: dir }, { id: 'desc' }];
      }
    }
    if (q.queue === 'resolved') return [{ resolvedAt: 'desc' }, { id: 'desc' }];
    return [{ [severityRank]: 'desc' }, { slaDueAt: 'asc' }, { id: 'asc' }];
  }

  async list(q: ListDisputesQueryDto, admin: Admin) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [rows, total] = await this.em.findAndCount(
      Dispute,
      this.buildWhere(q, admin),
      {
        populate: ['task', 'poster', 'runner', 'assignee'],
        orderBy: this.buildOrder(q),
        limit: pageSize,
        offset: (page - 1) * pageSize,
      },
    );
    return {
      items: rows.map((d) => this.s.adminListItem(d)),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async summary(admin: Admin) {
    const em = this.em;
    const active = { status: { $in: ACTIVE_STATUSES } };
    const atRiskBefore = new Date(
      Date.now() + this.s.cfg.slaAtRiskHours * 3_600_000,
    );
    const queues: DisputeQueue[] = [
      'active',
      'mine',
      'unassigned',
      'waiting',
      'escalated',
      'resolved',
    ];
    const [counts, needsTriage, slaAtRisk, highSeverity, held] =
      await Promise.all([
        Promise.all(
          queues.map((k) => em.count(Dispute, this.queueWhere(k, admin))),
        ),
        em.count(Dispute, { status: DisputeStatus.NEW }),
        // Paused (AWAITING_*) cases have a stale slaDueAt and are excluded.
        em.count(Dispute, {
          status: {
            $in: [
              DisputeStatus.NEW,
              DisputeStatus.IN_REVIEW,
              DisputeStatus.ESCALATED,
            ],
          },
          slaDueAt: { $lt: atRiskBefore },
        }),
        em.count(Dispute, {
          ...active,
          severity: { $in: [DisputeSeverity.HIGH, DisputeSeverity.CRITICAL] },
        }),
        em
          .getConnection()
          .execute(
            `select coalesce(sum(escrow_amount), 0)::float8 as total from dispute where status <> 'RESOLVED'`,
          ),
      ]);
    return {
      counts: Object.fromEntries(queues.map((k, i) => [k, counts[i]])),
      needsTriage,
      slaAtRisk,
      highSeverity,
      escrowHeld: Number(held[0]?.total ?? 0),
    };
  }

  async detail(id: number, admin: Admin, ip?: string) {
    const em = this.em;
    const d = await this.load(em, id);
    const view = await this.s.adminDetail(em, d);
    const withFiles = view.evidence.filter((e) => e.downloadUrl);
    if (withFiles.length) {
      // Every admin view of evidence is logged (§9.2).
      em.create(AdminAuditLog, {
        admin,
        action: 'DISPUTE_EVIDENCE_VIEWED',
        taskId: d.task.publicId,
        ipAddress: ip,
        note: 'Viewed dispute evidence',
        metadata: {
          disputeId: d.id,
          reference: d.reference,
          evidenceIds: withFiles.map((e) => e.id),
        },
      });
      await em.flush();
    }
    return view;
  }

  async exportCsv(q: ListDisputesQueryDto, admin: Admin) {
    const rows = await this.em.find(Dispute, this.buildWhere(q, admin), {
      populate: ['task', 'poster', 'runner', 'assignee'],
      orderBy: this.buildOrder(q),
      limit: 5000,
    });
    // Neutralise spreadsheet formula injection from user-supplied text.
    const cell = (v: unknown) => {
      let t = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
      return `"${t.replace(/"/g, '""')}"`;
    };
    const head = [
      'reference',
      'status',
      'severity',
      'reason',
      'raisedBy',
      'escrowAmount',
      'task',
      'poster',
      'runner',
      'assignee',
      'openedAt',
      'slaDueAt',
      'resolvedAt',
    ];
    const lines = rows.map((d) =>
      [
        d.reference,
        d.status,
        d.severity,
        d.reason,
        d.raisedByRole,
        Number(d.escrowAmount),
        d.task.title,
        fullName(d.poster),
        fullName(d.runner),
        fullName(d.assignee),
        d.openedAt,
        d.slaDueAt,
        d.resolvedAt,
      ]
        .map(cell)
        .join(','),
    );
    return [head.join(','), ...lines].join('\n');
  }

  // ───────────────────────── actions ─────────────────────────

  private actor(admin: Admin, ip?: string): Actor {
    return { type: 'ADMIN', admin, ip };
  }

  private assertOpen(d: Dispute) {
    if (d.status === DisputeStatus.RESOLVED) throw err.resolved();
  }

  /** Common wrapper: load → mutate → flush → push realtime → return detail. */
  private async act(
    id: number,
    fn: (
      d: Dispute,
      em: EntityManager,
    ) => Promise<(() => Promise<void>) | void>,
  ) {
    const em = this.em;
    const d = await this.load(em, id);
    const after = await fn(d, em);
    await em.flush();
    if (after) await after();
    await this.pushUpdate(d);
    return this.s.adminDetail(em, d);
  }

  /** Best-effort `disputeUpdated` to both parties. */
  async pushUpdate(d: Dispute) {
    try {
      for (const role of [DisputeRole.POSTER, DisputeRole.RUNNER]) {
        const v = await this.s.clientView(this.em, d, role);
        this.s.realtime.toParty(d.id, role, 'disputeUpdated', {
          disputeId: d.id,
          status: v.status,
          statusDetail: v.statusDetail,
          amountOnHold: v.amountOnHold,
          outcome: v.outcome,
          canRespond: v.canRespond,
          canAddEvidence: v.canAddEvidence,
          canAppeal: v.canAppeal,
        });
      }
    } catch (e) {
      this.logger.warn(`realtime push failed: ${e.message}`);
    }
  }

  assign(id: number, adminId: number | null, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      this.assertOpen(d);
      const before = d.status;

      if (adminId == null) {
        if (d.status === DisputeStatus.NEW || !d.assignee) return; // no-op
        d.assignee = undefined;
        this.s.addEvent(em, d, {
          actor: this.actor(admin, ip),
          kind: DisputeEventKind.ASSIGNED,
          text: `${fullName(admin)} unassigned the case`,
          beforeStatus: before,
        });
        return;
      }

      const target =
        adminId === admin.id ? admin : await em.findOne(Admin, adminId);
      if (!target) throw err.bad('ADMIN_NOT_FOUND', 'Admin not found');
      const firstAssignment = d.status === DisputeStatus.NEW;
      d.assignee = target;
      if (firstAssignment) d.status = DisputeStatus.IN_REVIEW;
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.ASSIGNED,
        text:
          target.id === admin.id
            ? `${fullName(admin)} took the case`
            : `${fullName(admin)} assigned the case to ${fullName(target)}`,
        client: firstAssignment
          ? 'A specialist is reviewing your case'
          : undefined,
        beforeStatus: before,
      });
      if (firstAssignment) {
        return async () => {
          await this.s.notifyBoth(
            d,
            'Your dispute is being reviewed',
            `A specialist is reviewing dispute ${d.reference}.`,
          );
        };
      }
    });
  }

  /**
   * "Assign to me". Unlike `assign`, this never takes a case another admin
   * already owns: the row is locked, so of two simultaneous clicks exactly one
   * wins and the other gets 409 ALREADY_ASSIGNED (with the owner's name).
   * Taking a case you already own is a harmless no-op. Reassigning someone
   * else's case stays an explicit `assign` with the target admin's id.
   */
  async take(id: number, admin: Admin, ip?: string) {
    let firstAssignment = false;
    await this.em.transactional(async (tem) => {
      const locked = await tem.execute(
        'select id from dispute where id = ? for update',
        [id],
      );
      if (!locked.length) throw err.notFound();
      const d = await tem.findOneOrFail(Dispute, id, {
        refresh: true,
        populate: ['task', 'assignee'],
      });
      this.assertOpen(d);
      if (d.assignee?.id === admin.id) return; // already mine
      if (d.assignee) {
        throw err.alreadyAssigned({
          id: d.assignee.id,
          name: fullName(d.assignee)!,
        });
      }
      const before = d.status;
      firstAssignment = d.status === DisputeStatus.NEW;
      d.assignee = admin;
      if (firstAssignment) d.status = DisputeStatus.IN_REVIEW;
      this.s.addEvent(tem, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.ASSIGNED,
        text: `${fullName(admin)} took the case`,
        client: firstAssignment
          ? 'A specialist is reviewing your case'
          : undefined,
        beforeStatus: before,
      });
      await tem.flush();
    });

    const em = this.em.fork();
    const d = await this.load(em, id);
    if (firstAssignment) {
      await this.s.notifyBoth(
        d,
        'Your dispute is being reviewed',
        `A specialist is reviewing dispute ${d.reference}.`,
      );
    }
    await this.pushUpdate(d);
    return this.s.adminDetail(em, d);
  }

  /**
   * Raise the priority (severity) of a case. Raise-only, per spec: an admin
   * can escalate urgency but not quietly downgrade a case the system rated
   * higher. A higher severity tightens the SLA: it never lengthens it.
   */
  raiseSeverity(id: number, dto: SetSeverityDto, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      this.assertOpen(d);
      const from = d.severity;
      const rank = (x: DisputeSeverity) => SEVERITY_ORDER.indexOf(x);
      if (rank(dto.severity) <= rank(from)) {
        throw err.bad(
          'SEVERITY_CANNOT_LOWER',
          `Severity can only be raised (currently ${from})`,
        );
      }
      d.severity = dto.severity;
      const windowSeconds = this.s.cfg.slaHours[dto.severity] * 3600;
      if (this.s.isAwaiting(d)) {
        // Clock is paused: cap the stored remaining time.
        d.slaRemainingSeconds = Math.min(
          d.slaRemainingSeconds ?? windowSeconds,
          windowSeconds,
        );
      } else {
        const tightened = new Date(Date.now() + windowSeconds * 1000);
        if (tightened < d.slaDueAt) {
          d.slaDueAt = tightened;
          d.slaAtRiskNotifiedAt = undefined; // let the monitor alert again
        }
      }
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.NOTE,
        text: `Raised severity ${from} → ${dto.severity}: ${dto.reason}`,
        payload: { from, to: dto.severity, reason: dto.reason },
      });
    });
  }

  requestInfo(id: number, dto: RequestInfoDto, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      if (d.status !== DisputeStatus.IN_REVIEW) {
        this.assertOpen(d);
        throw err.invalidTransition(
          `Cannot request information while the case is ${d.status}`,
        );
      }
      const hours = dto.respondWithinHours ?? this.s.cfg.defaultResponseHours;
      const now = new Date();
      this.s.pauseSla(d, now);
      d.status =
        dto.from === DisputeRole.POSTER
          ? DisputeStatus.AWAITING_POSTER
          : DisputeStatus.AWAITING_RUNNER;
      d.awaitingSince = now;
      d.awaitingDueAt = new Date(now.getTime() + hours * 3_600_000);
      d.reminded50At = undefined;
      d.reminded90At = undefined;

      const msg = em.create(DisputeMessage, {
        dispute: d,
        senderType: MessageSender.ADMIN,
        senderAdmin: admin,
        audience: dto.from as unknown as MessageAudience,
        body: dto.message,
      });
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.REQUESTED,
        text: `Requested information from the ${dto.from.toLowerCase()} (due in ${hours}h)`,
        payload: { from: dto.from, hours },
        client: 'The case team requested more information',
        beforeStatus: DisputeStatus.IN_REVIEW,
      });
      return async () => {
        this.s.realtime.toParty(
          d.id,
          dto.from,
          'newMessage',
          this.s.clientMessage(msg, dto.from),
        );
        await this.s.notifyParty(
          d,
          dto.from,
          'Action needed on your dispute',
          `We need information from you on dispute ${d.reference} by ${d.awaitingDueAt!.toISOString()}. If we don't hear back, we'll decide with what we have.`,
        );
      };
    });
  }

  markResponded(id: number, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      if (!this.s.isAwaiting(d)) {
        this.assertOpen(d);
        throw err.invalidTransition('The case is not waiting on a party');
      }
      const before = d.status;
      this.s.leaveAwaiting(d);
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.RESPONDED,
        text: `${fullName(admin)} marked the response as received`,
        client: 'The case team is reviewing the response',
        beforeStatus: before,
      });
    });
  }

  remind(id: number, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      const role = this.s.awaitedRole(d);
      if (!role) {
        this.assertOpen(d);
        throw err.invalidTransition('The case is not waiting on a party');
      }
      if (
        d.lastReminderAt &&
        Date.now() - d.lastReminderAt.getTime() < 3_600_000
      ) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'A reminder was already sent in the last hour',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      d.lastReminderAt = new Date();
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.REMINDER,
        text: `Reminder sent to the ${role.toLowerCase()}`,
      });
      return () =>
        this.s.notifyParty(
          d,
          role,
          'Reminder: action needed on your dispute',
          `Please respond on dispute ${d.reference} by ${d.awaitingDueAt?.toISOString()}.`,
        );
    });
  }

  escalate(id: number, dto: EscalateDisputeDto, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      this.assertOpen(d);
      if (d.status === DisputeStatus.ESCALATED) {
        throw err.invalidTransition('The case is already escalated');
      }
      const before = d.status;
      if (this.s.isAwaiting(d)) this.s.leaveAwaiting(d);
      d.status = DisputeStatus.ESCALATED;
      if ([DisputeSeverity.LOW, DisputeSeverity.MEDIUM].includes(d.severity)) {
        d.severity = DisputeSeverity.HIGH;
      }
      em.create(DisputeNote, {
        dispute: d,
        admin,
        body: `Escalated: ${dto.reason}`,
      });
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.ESCALATED,
        text: `Escalated: ${dto.reason}`,
        beforeStatus: before,
      });
    });
  }

  async sendMessage(id: number, dto: AdminSendMessageDto, admin: Admin) {
    const em = this.em;
    const d = await this.load(em, id);
    this.assertOpen(d);
    const msg = em.create(DisputeMessage, {
      dispute: d,
      senderType: MessageSender.ADMIN,
      senderAdmin: admin,
      audience: dto.to,
      body: dto.text,
    });
    await em.flush();
    const roles =
      dto.to === MessageAudience.BOTH
        ? [DisputeRole.POSTER, DisputeRole.RUNNER]
        : [dto.to as unknown as DisputeRole];
    for (const r of roles) {
      this.s.realtime.toParty(
        d.id,
        r,
        'newMessage',
        this.s.clientMessage(msg, r),
      );
      await this.s.notifyParty(
        d,
        r,
        'New message on your dispute',
        `The case team sent a message on dispute ${d.reference}.`,
      );
    }
    return this.s.adminDetail(em, d);
  }

  async addNote(id: number, dto: AddNoteDto, admin: Admin, ip?: string) {
    const em = this.em;
    const d = await this.load(em, id);
    this.assertOpen(d);
    em.create(DisputeNote, { dispute: d, admin, body: dto.text });
    this.s.addEvent(em, d, {
      actor: this.actor(admin, ip),
      kind: DisputeEventKind.NOTE,
      text: 'Added an internal note',
    });
    await em.flush();
    return this.s.adminDetail(em, d);
  }

  async assessEvidence(
    id: number,
    evidenceId: number,
    dto: AssessEvidenceDto,
    admin: Admin,
    ip?: string,
  ) {
    const em = this.em;
    const d = await this.load(em, id);
    this.assertOpen(d);
    const ev = await em.findOne(DisputeEvidence, {
      id: evidenceId,
      dispute: d,
    });
    if (!ev) throw err.bad('EVIDENCE_NOT_FOUND', 'Evidence not found');
    ev.adminAssessment = dto.assessment ?? undefined;
    ev.assessedBy = dto.assessment ? admin : undefined;
    ev.assessedAt = dto.assessment ? new Date() : undefined;
    this.s.addEvent(em, d, {
      actor: this.actor(admin, ip),
      kind: DisputeEventKind.EVIDENCE,
      text: dto.assessment
        ? `Assessed evidence #${ev.id} as ${dto.assessment}`
        : `Cleared assessment on evidence #${ev.id}`,
    });
    await em.flush();
    return this.s.adminDetail(em, d);
  }

  // ───────────────────────── resolve ─────────────────────────

  async resolve(
    id: number,
    dto: ResolveDisputeDto,
    admin: Admin,
    idempotencyKey: string | undefined,
    ip?: string,
  ) {
    if (!idempotencyKey || idempotencyKey.length > 128) {
      throw err.bad(
        'IDEMPOTENCY_KEY_REQUIRED',
        'An Idempotency-Key header (≤128 chars) is required',
      );
    }
    const replay = async () => {
      const dup = await this.em
        .fork()
        .findOne(DisputeResolution, { dispute: id, idempotencyKey });
      return !!dup;
    };
    const readBack = async () => {
      const em = this.em.fork();
      return this.s.adminDetail(em, await this.load(em, id));
    };

    if (await replay()) return readBack();

    let outcome: Awaited<ReturnType<DisputesService['resolveTx']>>;
    try {
      outcome = await this.em.transactional((tem) =>
        this.resolveTx(tem, id, dto, admin, idempotencyKey, ip),
      );
    } catch (e) {
      // A concurrent retry with the same key committed first.
      if (e instanceof UniqueConstraintViolationException && (await replay())) {
        return readBack();
      }
      throw e;
    }
    if (outcome.replay) return readBack();

    // Post-commit side effects. None may roll back a decided case.
    const d = outcome.dispute;
    if (dto.notify) {
      const fmt = (role: DisputeRole) =>
        naira(
          role === DisputeRole.POSTER
            ? outcome.posterAmount
            : outcome.runnerAmount,
        );
      for (const role of [DisputeRole.POSTER, DisputeRole.RUNNER]) {
        await this.s.notifyParty(
          d,
          role,
          'Dispute resolved',
          `Dispute ${d.reference} has been resolved. You will receive ${fmt(role)}. Reason: ${dto.rationale}`,
        );
      }
    }
    for (const f of dto.followUps ?? []) {
      if (f === FollowUp.WARN_POSTER || f === FollowUp.WARN_RUNNER) {
        const role =
          f === FollowUp.WARN_POSTER ? DisputeRole.POSTER : DisputeRole.RUNNER;
        await this.s.notifyParty(
          d,
          role,
          'Account warning',
          `Following dispute ${d.reference}, your account has received a warning. Please review our community guidelines.`,
        );
      }
    }
    await this.pushUpdate(d);
    return readBack();
  }

  private async resolveTx(
    tem: EntityManager,
    id: number,
    dto: ResolveDisputeDto,
    admin: Admin,
    idempotencyKey: string,
    ip?: string,
  ) {
    // Row lock: serialises double-clicks and competing admins. Raw SQL so only
    // the dispute row is locked (an ORM lock also locks joined user rows).
    const locked = await tem.execute(
      'select id from dispute where id = ? for update',
      [id],
    );
    if (!locked.length) throw err.notFound();
    const d = await tem.findOneOrFail(Dispute, id, { refresh: true });

    if (await tem.findOne(DisputeResolution, { dispute: d, idempotencyKey })) {
      return { replay: true as const };
    }

    await tem.populate(d, ['task', 'poster', 'runner', 'assignee']);

    if (d.status === DisputeStatus.RESOLVED) throw err.resolved();
    if (
      ![DisputeStatus.IN_REVIEW, DisputeStatus.ESCALATED].includes(d.status)
    ) {
      throw err.invalidTransition(`Cannot decide a case that is ${d.status}`);
    }
    if (!d.assignee) throw err.notAssigned();
    if (
      d.status === DisputeStatus.ESCALATED &&
      !hasPermission(admin, DisputePermission.RESOLVE_ESCALATED)
    ) {
      throw new HttpException(
        {
          code: 'FORBIDDEN',
          message: 'Escalated cases need senior permission to decide',
        },
        HttpStatus.FORBIDDEN,
      );
    }
    if (dto.rationale.trim().length < 20) throw err.rationaleShort();

    // ── amount validation (integer cents; never trust client math) ──
    const escrow = toCents(d.escrowAmount);
    const poster = toCents(dto.posterAmount);
    const runner = toCents(dto.runnerAmount);
    if (poster < 0 || runner < 0 || poster + runner !== escrow) {
      throw err.amountMismatch(
        `posterAmount + runnerAmount must equal the escrow (${naira(Number(d.escrowAmount))})`,
      );
    }
    if (dto.outcome === ResolutionOutcome.REFUND_POSTER && runner !== 0) {
      throw err.amountMismatch('REFUND_POSTER requires runnerAmount = 0');
    }
    if (dto.outcome === ResolutionOutcome.RELEASE_RUNNER && poster !== 0) {
      throw err.amountMismatch('RELEASE_RUNNER requires posterAmount = 0');
    }
    if (
      dto.outcome === ResolutionOutcome.SPLIT &&
      (poster === 0 || runner === 0)
    ) {
      throw err.bad(
        'INVALID_SPLIT',
        'A split needs both legs above zero. Use REFUND_POSTER or RELEASE_RUNNER instead',
      );
    }
    const threshold = this.s.cfg.highValueApprovalAmount;
    if (threshold > 0 && Number(d.escrowAmount) >= threshold) {
      // The second-approver flow is deferred to finance (spec §6.5), so refuse
      // rather than silently moving a high-value amount with one approver.
      throw new HttpException(
        {
          code: 'APPROVAL_REQUIRED',
          message:
            'High-value decisions need a second approver (not yet available)',
        },
        HttpStatus.CONFLICT,
      );
    }

    const version = d.reopenCount + 1;
    const now = new Date();
    const before = d.status;
    const adminName = fullName(admin)!;

    // ── money movement (first decision only) ──
    // A re-decision after a reopen records the new outcome but never moves
    // funds: the first decision already did (spec §6.6).
    let ledger: Record<string, any>[] = [];
    if (version === 1) {
      await tem.execute('select id from payments where id = ? for update', [
        d.payment.id,
      ]);
      const payment = await tem.findOne(Payment, d.payment.id, {
        refresh: true,
      });
      if (!payment || payment.status !== PaymentStatus.ON_HOLD) {
        throw err.invalidTransition(
          `Escrow is not on hold (payment status: ${payment?.status ?? 'missing'}). Not moving funds.`,
        );
      }
      if (toCents(payment.totalAmount) !== escrow) {
        throw err.amountMismatch('Escrow changed since the dispute was opened');
      }
      if (runner === 0) {
        payment.status = PaymentStatus.REFUNDED;
        payment.refundedAt = now;
        payment.refundedBy = adminName;
      } else {
        payment.status = PaymentStatus.RELEASED;
        payment.releasedAt = now;
        payment.releasedBy = adminName;
      }
      payment.adminNote = `Dispute ${d.reference} ${dto.outcome}: poster ${poster / 100}, runner ${runner / 100}`;
      ledger = [
        poster > 0 && {
          leg: 'POSTER_REFUND',
          userId: d.poster.uuid,
          amount: poster / 100,
        },
        runner > 0 && {
          leg: 'RUNNER_PAYOUT',
          userId: d.runner.uuid,
          amount: runner / 100,
        },
      ]
        .filter(Boolean)
        .map((l) => ({
          ...(l as object),
          paymentId: payment.id,
          at: now.toISOString(),
        }));

      // Task final status (§6.7)
      const task = d.task;
      task.previousStatus = task.status;
      if (dto.outcome === ResolutionOutcome.REFUND_POSTER) {
        task.status = TaskStatusEnum.CANCELLED;
      } else {
        task.status = TaskStatusEnum.COMPLETED;
        task.completedAt = task.completedAt ?? now;
      }
      tem.create(TaskActivity, {
        task,
        type: ActivityType.PAYMENT,
        actorRole: ActorRole.ADMIN,
        actorId: String(admin.id),
        actorName: adminName,
        action: `Dispute ${d.reference} resolved`,
        details: `${dto.outcome}: poster ${naira(poster / 100)} / runner ${naira(runner / 100)}`,
        metadata: {
          disputeId: d.id,
          outcome: dto.outcome,
          reason: 'DISPUTE_RESOLVED',
          disputeSplit: dto.outcome === ResolutionOutcome.SPLIT,
        },
      });
    } else {
      ledger = [{ moved: false, reason: 'REOPENED_NO_AUTOMATIC_REVERSAL' }];
    }

    tem.create(DisputeResolution, {
      dispute: d,
      version,
      idempotencyKey,
      outcome: dto.outcome,
      posterAmount: poster / 100,
      runnerAmount: runner / 100,
      rationale: dto.rationale.trim(),
      notified: !!dto.notify,
      followUps: dto.followUps ?? [],
      decidedBy: admin,
      ledgerTxIds: ledger,
    });

    d.status = DisputeStatus.RESOLVED;
    d.resolvedAt = now;
    d.awaitingDueAt = undefined;
    d.awaitingSince = undefined;
    d.slaRemainingSeconds = undefined;

    this.s.addEvent(tem, d, {
      actor: this.actor(admin, ip),
      kind: DisputeEventKind.RESOLVED,
      text: `Resolved (${dto.outcome}): poster ${naira(poster / 100)}, runner ${naira(runner / 100)}${version > 1 ? ' — re-decision, no funds moved automatically' : ''}`,
      payload: {
        outcome: dto.outcome,
        version,
        followUps: dto.followUps ?? [],
      },
      client: 'Dispute resolved',
      beforeStatus: before,
    });

    for (const f of dto.followUps ?? []) {
      this.s.addEvent(tem, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.FOLLOW_UP,
        text: `Follow-up recorded: ${f}`,
        payload: { followUp: f },
      });
      if (f === FollowUp.REFER_FRAUD) {
        tem.create(TaskFlag, {
          task: d.task,
          reason: 'DISPUTE_FRAUD_REFERRAL',
          details: `Referred for fraud review from dispute ${d.reference}`,
          severity: FlagSeverity.HIGH,
          status: FlagStatus.OPEN,
          reportedByRole: FlagReporterRole.ADMIN,
          reportedByAdminId: admin.id,
          reportedByName: adminName,
        });
      }
    }

    await tem.flush();
    return {
      replay: false as const,
      dispute: d,
      posterAmount: poster / 100,
      runnerAmount: runner / 100,
    };
  }

  // ───────────────────────── reopen ─────────────────────────

  reopen(id: number, dto: ReopenDisputeDto, admin: Admin, ip?: string) {
    return this.act(id, async (d, em) => {
      if (d.status !== DisputeStatus.RESOLVED) {
        throw err.invalidTransition('Only resolved cases can be reopened');
      }
      const now = new Date();
      const current = await em.findOne(DisputeResolution, {
        dispute: d,
        supersededAt: null,
      });
      if (current) current.supersededAt = now; // archive, never delete
      d.reopenCount += 1;
      d.status = DisputeStatus.IN_REVIEW;
      d.resolvedAt = undefined;
      d.slaDueAt = new Date(
        now.getTime() + this.s.cfg.reopenSlaHours * 3_600_000,
      );
      d.slaBreachedAt = undefined;
      d.slaAtRiskNotifiedAt = undefined;
      this.s.addEvent(em, d, {
        actor: this.actor(admin, ip),
        kind: DisputeEventKind.REOPENED,
        text: `Reopened: ${dto.reason}. Funds already distributed are not reversed automatically`,
        client: 'Your case has been reopened for review',
        beforeStatus: DisputeStatus.RESOLVED,
      });
      return () =>
        this.s.notifyBoth(
          d,
          'Dispute reopened',
          `Dispute ${d.reference} has been reopened for further review.`,
        );
    });
  }
}
