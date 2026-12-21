import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { UniqueConstraintViolationException } from '@mikro-orm/core';
import { User } from 'src/users/entities/user.entity';
import { Task } from 'src/tasks/entities/task.entity';
import { TaskBid } from 'src/tasks/entities/task-bid.entity';
import {
  IN_ESCROW_STATUSES,
  Payment,
  PaymentStatus,
} from 'src/tasks/entities/payment.entity';
import { TaskStatusEnum } from 'src/tasks/dto/create-task.dto';
import { TaskBidStatus } from 'src/tasks/dto/create-task-bid.dto';
import {
  ActivityType,
  ActorRole,
  TaskActivity,
} from 'src/tasks/entities/task-activity.entity';
import { CloudinaryService } from 'src/cloudinary/cloudinary.service';
import { Dispute } from './entities/dispute.entity';
import { DisputeStatement } from './entities/dispute-statement.entity';
import { DisputeEvidence } from './entities/dispute-evidence.entity';
import { DisputeMessage } from './entities/dispute-message.entity';
import { DisputeResolution } from './entities/dispute-resolution.entity';
import { DisputeSupportService, toCents } from './dispute-support.service';
import { err } from './dispute.errors';
import { ALLOWED_EVIDENCE_MIME } from './dispute.config';
import {
  ACTIVE_STATUSES,
  DisputeEventKind,
  DisputeReason,
  DisputeRole,
  DisputeStatus,
  EvidenceKind,
  MessageSender,
  POSTER_REASONS,
  RUNNER_REASONS,
  RequestedOutcome,
} from './dispute.enums';
import {
  AddEvidenceDto,
  AppealDto,
  ClientSendMessageDto,
  CreateDisputeDto,
  ListMyDisputesQueryDto,
  RespondDisputeDto,
} from './dto/client-dispute.dto';

/** Cheap magic-number check: client-declared MIME types are spoofable. */
function sniffMatches(mime: string, b: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((v, i) => b[i] === v);
  switch (mime) {
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case 'application/pdf':
      return starts(0x25, 0x50, 0x44, 0x46);
    case 'image/webp':
      return (
        b.subarray(0, 4).toString() === 'RIFF' &&
        b.subarray(8, 12).toString() === 'WEBP'
      );
    case 'image/heic':
    case 'video/mp4':
      return b.subarray(4, 8).toString() === 'ftyp';
    default:
      return false;
  }
}

@Injectable()
export class ClientDisputesService {
  constructor(
    private readonly em: EntityManager,
    private readonly s: DisputeSupportService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  // ───────────────────────── access ─────────────────────────

  /** Non-parties get 404 (never 403) so existence isn't leaked. */
  private async loadForUser(id: number, user: User) {
    const d = await this.em.findOne(
      Dispute,
      { id, $or: [{ poster: user }, { runner: user }] },
      { populate: ['task', 'poster', 'runner'] },
    );
    if (!d) throw err.notFound();
    return { d, role: this.s.roleOf(d, user)! };
  }

  // ───────────────────────── eligibility ─────────────────────────

  private async eligibility(
    em: EntityManager,
    taskPublicId: string,
    user: User,
  ) {
    const task = await em.findOne(
      Task,
      { publicId: taskPublicId },
      {
        populate: ['postedBy', 'assignedTo'],
      },
    );
    const role = !task
      ? null
      : task.postedBy.id === user.id
        ? DisputeRole.POSTER
        : task.assignedTo?.id === user.id
          ? DisputeRole.RUNNER
          : null;
    if (!task || !role) {
      throw err.bad('TASK_NOT_FOUND', 'Task not found');
    }

    const active = await em.findOne(Dispute, {
      task,
      status: { $in: ACTIVE_STATUSES },
    });
    if (active) throw err.alreadyOpen(active.reference, active.id);

    const eligibleStatuses = [
      TaskStatusEnum.IN_PROGRESS,
      TaskStatusEnum.PENDING_APPROVAL,
      TaskStatusEnum.COMPLETED,
    ];
    if (!eligibleStatuses.includes(task.status)) {
      throw err.bad(
        'TASK_NOT_ELIGIBLE',
        'This task cannot be disputed in its current state',
      );
    }

    let deadline: Date | null = null;
    if (task.status === TaskStatusEnum.COMPLETED) {
      const completed = task.completedAt ?? task.updatedAt ?? task.createdAt!;
      deadline = new Date(
        completed.getTime() + this.s.cfg.windowDays * 86_400_000,
      );
      if (deadline.getTime() < Date.now()) throw err.windowClosed();
    }

    const bid = await em.findOne(TaskBid, {
      task,
      status: TaskBidStatus.ACCEPTED,
    });
    const payment = bid ? await em.findOne(Payment, { taskBid: bid }) : null;
    if (!payment || !IN_ESCROW_STATUSES.includes(payment.status)) {
      throw err.bad(
        'ESCROW_NOT_HOLDABLE',
        'There are no funded escrow funds that can be held for this task',
      );
    }

    const since = new Date(Date.now() - 86_400_000);
    const recent = await em.count(Dispute, {
      raisedByUser: user,
      createdAt: { $gte: since },
    });
    if (recent >= this.s.cfg.maxPerUserPerDay) {
      throw new HttpException(
        {
          code: 'DISPUTE_RATE_LIMITED',
          message: 'Too many disputes opened recently. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return {
      task,
      role,
      payment,
      deadline,
      reasons: role === DisputeRole.POSTER ? POSTER_REASONS : RUNNER_REASONS,
    };
  }

  async checkEligibility(taskPublicId: string, user: User) {
    try {
      const e = await this.eligibility(this.em, taskPublicId, user);
      return { eligible: true, reasons: e.reasons, deadline: e.deadline };
    } catch (e) {
      const body = e instanceof HttpException ? (e.getResponse() as any) : null;
      if (body?.code) {
        return {
          eligible: false,
          code: body.code,
          message: body.message,
          ...(body.reference
            ? { reference: body.reference, disputeId: body.disputeId }
            : {}),
        };
      }
      throw e;
    }
  }

  // ───────────────────────── create ─────────────────────────

  async create(dto: CreateDisputeDto, user: User) {
    const e = await this.eligibility(this.em, dto.taskId, user);
    if (!(e.reasons as DisputeReason[]).includes(dto.reason)) {
      throw err.bad(
        'INVALID_REASON',
        'That reason is not available for your role',
      );
    }
    const escrow = Number(e.payment.totalAmount);
    this.validateRequested(dto.requestedOutcome, dto.requestedAmount, escrow);

    const respondent =
      e.role === DisputeRole.POSTER ? e.task.assignedTo! : e.task.postedBy;
    const prior = await this.s.priorDisputes(this.em, respondent);
    const severity = this.s.computeSeverity({
      amount: escrow,
      reason: dto.reason,
      respondentPriorDisputes: prior,
    });

    let created: Dispute;
    try {
      created = await this.em.transactional(async (tem) => {
        // Freeze the escrow in the same transaction that opens the case.
        await tem.execute('select id from payments where id = ? for update', [
          e.payment.id,
        ]);
        const payment = await tem.findOne(Payment, e.payment.id, {
          refresh: true,
        });
        if (!payment || !IN_ESCROW_STATUSES.includes(payment.status)) {
          throw err.bad(
            'ESCROW_NOT_HOLDABLE',
            'Escrow can no longer be held for this task',
          );
        }
        payment.status = PaymentStatus.ON_HOLD;

        const task = await tem.findOneOrFail(
          Task,
          { publicId: dto.taskId },
          {
            populate: ['postedBy', 'assignedTo'],
          },
        );
        const prevStatus = task.status;
        task.previousStatus = prevStatus;
        task.status = TaskStatusEnum.DISPUTED;
        task.disputeReason = dto.reason;

        const poster = task.postedBy;
        const runner = task.assignedTo!;
        const d = tem.create(Dispute, {
          task,
          payment,
          raisedByRole: e.role,
          raisedByUser: user,
          poster,
          runner,
          reason: dto.reason,
          severity,
          escrowAmount: escrow,
          slaDueAt: this.s.slaDue(severity),
        });
        tem.create(DisputeStatement, {
          dispute: d,
          partyRole: e.role,
          statement: dto.statement.trim(),
          requestedOutcome: dto.requestedOutcome,
          requestedAmount: dto.requestedAmount,
        });
        tem.create(TaskActivity, {
          task,
          type: ActivityType.STATUS_CHANGE,
          actorRole:
            e.role === DisputeRole.POSTER ? ActorRole.POSTER : ActorRole.RUNNER,
          actorId: user.uuid || String(user.id),
          actorName: `${user.firstName} ${user.lastName}`,
          action: 'Task disputed',
          details: `Reason: ${dto.reason}`,
          metadata: {
            previousStatus: prevStatus,
            newStatus: 'DISPUTED',
            escrowOnHold: escrow,
          },
        });
        await tem.flush(); // assigns d.id for the reference

        this.s.addEvent(tem, d, {
          actor: { type: e.role, user },
          kind: DisputeEventKind.OPENED,
          text: `Dispute opened (${dto.reason})`,
          payload: { reason: dto.reason, severity },
          client: 'Dispute opened',
        });
        await tem.flush();
        return d;
      });
    } catch (ex) {
      if (ex instanceof UniqueConstraintViolationException) {
        // Lost a race with another open on the same task.
        const active = await this.em.fork().findOne(Dispute, {
          task: { publicId: dto.taskId },
          status: { $in: ACTIVE_STATUSES },
        });
        if (active) throw err.alreadyOpen(active.reference, active.id);
      }
      throw ex;
    }

    // Post-commit notifications (best-effort).
    const fresh = await this.em.fork().findOneOrFail(Dispute, created.id, {
      populate: ['task', 'poster', 'runner'],
    });
    const raiserRole = e.role;
    const otherRole =
      raiserRole === DisputeRole.POSTER
        ? DisputeRole.RUNNER
        : DisputeRole.POSTER;
    await this.s.notifyParty(
      fresh,
      raiserRole,
      'Dispute submitted',
      `Dispute ${fresh.reference} has been received. The funds are on hold while we review.`,
    );
    await this.s.notifyParty(
      fresh,
      otherRole,
      'A dispute was opened on your task',
      `A dispute (${fresh.reference}) was opened on "${fresh.task.title}". The funds are on hold and you may be asked to respond.`,
    );

    const em = this.em.fork();
    const view = await this.s.clientView(
      em,
      await em.findOneOrFail(Dispute, created.id, {
        populate: ['task', 'poster', 'runner'],
      }),
      raiserRole,
    );
    return {
      ...view,
      expectedResponseHours: this.s.cfg.slaHours[severity],
    };
  }

  private validateRequested(
    outcome: RequestedOutcome,
    amount: number | undefined,
    escrow: number,
  ) {
    if (outcome === RequestedOutcome.PARTIAL_REFUND) {
      if (
        amount == null ||
        toCents(amount) <= 0 ||
        toCents(amount) > toCents(escrow)
      ) {
        throw err.bad(
          'INVALID_REQUESTED_AMOUNT',
          `Requested amount must be between 0 and the escrow (${escrow})`,
        );
      }
    }
  }

  // ───────────────────────── reads ─────────────────────────

  async list(user: User, q: ListMyDisputesQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [rows, total] = await this.em.findAndCount(
      Dispute,
      { $or: [{ poster: user }, { runner: user }] },
      {
        populate: ['task', 'poster', 'runner'],
        orderBy: { openedAt: 'desc', id: 'desc' },
        limit: pageSize,
        offset: (page - 1) * pageSize,
      },
    );
    return {
      items: rows.map((d) => {
        const role = this.s.roleOf(d, user)!;
        const status = this.s.clientStatus(d, role);
        return {
          id: d.id,
          reference: d.reference,
          yourRole: role,
          reason: d.reason,
          status,
          actionNeeded: status === 'ACTION_NEEDED',
          dueAt: status === 'ACTION_NEEDED' ? (d.awaitingDueAt ?? null) : null,
          task: { id: d.task.publicId, title: d.task.title },
          amountOnHold:
            d.status === DisputeStatus.RESOLVED ? 0 : Number(d.escrowAmount),
          openedAt: d.openedAt,
        };
      }),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async get(id: number, user: User) {
    const { d, role } = await this.loadForUser(id, user);
    return this.s.clientView(this.em, d, role);
  }

  // ───────────────────────── respond ─────────────────────────

  async respond(id: number, dto: RespondDisputeDto, user: User) {
    const { d, role } = await this.loadForUser(id, user);
    if (d.status === DisputeStatus.RESOLVED) throw err.resolved();
    if (d.raisedByRole === role) {
      throw err.bad(
        'NOT_RESPONDENT',
        'You raised this dispute; use messages to add information',
      );
    }
    if (
      await this.em.findOne(DisputeStatement, { dispute: d, partyRole: role })
    ) {
      throw err.bad(
        'ALREADY_RESPONDED',
        'You have already submitted your response',
      );
    }
    this.validateRequested(
      dto.requestedOutcome,
      dto.requestedAmount,
      Number(d.escrowAmount),
    );

    try {
      this.em.create(DisputeStatement, {
        dispute: d,
        partyRole: role,
        statement: dto.statement.trim(),
        requestedOutcome: dto.requestedOutcome,
        requestedAmount: dto.requestedAmount,
        acceptsClaim: !!dto.acceptsClaim,
      });
      const before = d.status;
      if (this.s.awaitedRole(d) === role) this.s.leaveAwaiting(d);
      this.s.addEvent(this.em, d, {
        actor: { type: role, user },
        kind: DisputeEventKind.RESPONDED,
        text: `${role === DisputeRole.POSTER ? 'Poster' : 'Runner'} responded${dto.acceptsClaim ? ' (accepts the claim)' : ''}`,
        payload: { acceptsClaim: !!dto.acceptsClaim, before },
        client: 'Response received',
      });
      await this.em.flush();
    } catch (e) {
      if (e instanceof UniqueConstraintViolationException) {
        throw err.bad(
          'ALREADY_RESPONDED',
          'You have already submitted your response',
        );
      }
      throw e;
    }
    this.s.realtime.toBoth(d.id, 'disputeUpdated', () => ({ disputeId: d.id }));
    return this.s.clientView(this.em, d, role);
  }

  // ───────────────────────── evidence ─────────────────────────

  async addEvidence(
    id: number,
    dto: AddEvidenceDto,
    file: Express.Multer.File | undefined,
    user: User,
  ) {
    const { d, role } = await this.loadForUser(id, user);
    if (d.status === DisputeStatus.RESOLVED) throw err.resolved();

    const count = await this.em.count(DisputeEvidence, {
      dispute: d,
      partyRole: role,
    });
    if (count >= this.s.cfg.maxEvidencePerParty) {
      throw err.bad(
        'EVIDENCE_LIMIT',
        `Maximum ${this.s.cfg.maxEvidencePerParty} items per party`,
      );
    }

    let metadata: Record<string, any> | undefined;
    if (dto.metadata) {
      if (dto.metadata.length > 20_000)
        throw err.bad('INVALID_METADATA', 'Metadata too large');
      try {
        const parsed = JSON.parse(dto.metadata);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new Error();
        metadata = parsed;
      } catch {
        throw err.bad('INVALID_METADATA', 'metadata must be a JSON object');
      }
    }

    const structured =
      dto.kind === EvidenceKind.CHAT || dto.kind === EvidenceKind.LOCATION;
    if (!file && !(structured && metadata)) {
      throw err.bad(
        'FILE_REQUIRED',
        'Attach a file (chat and location evidence may send metadata only)',
      );
    }

    let fileFields: Partial<DisputeEvidence> = {};
    let uploaded:
      | { key: string; resourceType: 'image' | 'video' | 'raw' }
      | undefined;
    if (file) {
      if (
        !ALLOWED_EVIDENCE_MIME.includes(file.mimetype) ||
        !sniffMatches(file.mimetype, file.buffer)
      ) {
        throw err.bad('UNSUPPORTED_FILE', 'Unsupported or corrupted file type');
      }
      const limit = file.mimetype.startsWith('video/')
        ? this.s.cfg.maxVideoBytes
        : this.s.cfg.maxFileBytes;
      if (file.size > limit) {
        throw err.bad(
          'FILE_TOO_LARGE',
          `File exceeds ${Math.round(limit / 1048576)} MB`,
        );
      }
      const up = await this.cloudinary.uploadPrivate(
        file,
        `netah/disputes/${d.id}`,
      );
      uploaded = up;
      fileFields = {
        fileKey: up.key,
        mimeType: file.mimetype,
        sizeBytes: file.size,
      };
      metadata = {
        ...(metadata ?? {}),
        resourceType: up.resourceType,
        format: up.format,
      };
    }

    try {
      const ev = this.em.create(DisputeEvidence, {
        dispute: d,
        partyRole: role,
        kind: dto.kind,
        title: dto.title.trim(),
        note: dto.note?.trim(),
        metadata,
        ...fileFields,
      });
      if (this.s.awaitedRole(d) === role) {
        this.s.leaveAwaiting(d);
      }
      this.s.addEvent(this.em, d, {
        actor: { type: role, user },
        kind: DisputeEventKind.EVIDENCE,
        text: `${role === DisputeRole.POSTER ? 'Poster' : 'Runner'} added evidence: ${ev.title}`,
      });
      await this.em.flush();
      this.s.realtime.toParty(d.id, role, 'evidenceAdded', {
        id: ev.id,
        title: ev.title,
        kind: ev.kind,
        mine: true,
      });
      return {
        id: ev.id,
        title: ev.title,
        note: ev.note ?? null,
        kind: ev.kind,
        mine: true,
        url: this.s.signEvidenceUrl(ev),
      };
    } catch (e) {
      if (uploaded)
        await this.cloudinary.deletePrivate(
          uploaded.key,
          uploaded.resourceType,
        );
      throw e;
    }
  }

  // ───────────────────────── messages ─────────────────────────

  async messages(id: number, user: User) {
    const { d, role } = await this.loadForUser(id, user);
    const items = await this.s.clientMessages(this.em, d, role);
    // Mark this party's own admin messages as read.
    const mine = await this.em.find(DisputeMessage, {
      dispute: d,
      senderType: MessageSender.ADMIN,
      audience: role as any,
      isRead: false,
    });
    if (mine.length) {
      mine.forEach((m) => (m.isRead = true));
      await this.em.flush();
    }
    return items;
  }

  async sendMessage(id: number, dto: ClientSendMessageDto, user: User) {
    const { d, role } = await this.loadForUser(id, user);
    if (d.status === DisputeStatus.RESOLVED) throw err.resolved();
    const msg = this.em.create(DisputeMessage, {
      dispute: d,
      senderType: role as unknown as MessageSender,
      senderUser: user,
      body: dto.text.trim(),
    });
    // A message from the awaited party counts as their response.
    if (this.s.awaitedRole(d) === role) {
      this.s.leaveAwaiting(d);
      this.s.addEvent(this.em, d, {
        actor: { type: role, user },
        kind: DisputeEventKind.RESPONDED,
        text: `${role === DisputeRole.POSTER ? 'Poster' : 'Runner'} replied to the information request`,
        client: 'Response received',
      });
    }
    await this.em.flush();
    const out = this.s.clientMessage(msg, role);
    this.s.realtime.toParty(d.id, role, 'newMessage', out);
    return out;
  }

  // ───────────────────────── appeal ─────────────────────────

  async appeal(id: number, dto: AppealDto, user: User) {
    const { d, role } = await this.loadForUser(id, user);
    const resolution = await this.em.findOne(DisputeResolution, {
      dispute: d,
      supersededAt: null,
    });
    if (d.status !== DisputeStatus.RESOLVED || !resolution) {
      throw err.bad('NOT_APPEALABLE', 'Only resolved disputes can be appealed');
    }
    if (d.appealRequestedAt) {
      throw err.bad(
        'APPEAL_ALREADY_REQUESTED',
        'An appeal was already requested for this case',
      );
    }
    const deadline =
      resolution.decidedAt!.getTime() +
      this.s.cfg.appealWindowDays * 86_400_000;
    if (Date.now() > deadline) {
      throw err.bad('APPEAL_WINDOW_CLOSED', 'The appeal window has closed');
    }
    d.appealRequestedAt = new Date();
    d.appealReason = dto.reason.trim();
    d.appealRequestedBy = user;
    this.s.addEvent(this.em, d, {
      actor: { type: role, user },
      kind: DisputeEventKind.APPEAL_REQUESTED,
      text: `${role === DisputeRole.POSTER ? 'Poster' : 'Runner'} requested an appeal: ${dto.reason}`,
      client: 'Review requested',
    });
    await this.em.flush();
    return this.s.clientView(this.em, d, role);
  }
}
