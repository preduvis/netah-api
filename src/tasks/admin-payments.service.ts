import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager, raw } from '@mikro-orm/postgresql';
import { Admin } from 'src/admins/entities/admin.entity';
import { User } from 'src/users/entities/user.entity';
import { Dispute } from 'src/disputes/entities/dispute.entity';
import { ACTIVE_STATUSES } from 'src/disputes/dispute.enums';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from './entities/notification.entity';
import {
  IN_ESCROW_STATUSES,
  Payment,
  PaymentStatus,
} from './entities/payment.entity';
import { AdminAuditLog } from './entities/admin-audit-log.entity';
import {
  ActivityType,
  ActorRole,
  TaskActivity,
} from './entities/task-activity.entity';
import {
  ListPaymentsQueryDto,
  PAYMENT_SORT_FIELDS,
  RefundEscrowDto,
  ReleaseEscrowDto,
} from './dto/admin-payment.dto';

const name = (u?: Pick<User, 'firstName' | 'lastName'> | null) =>
  u ? `${u.firstName} ${u.lastName}` : null;
const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

const POPULATE = ['taskBid.task', 'taskBid.createdBy', 'paidBy'] as const;
// Admins must still see payments whose task/bid was soft-deleted.
const NO_SOFT_DELETE = { filters: { softDelete: false } };

@Injectable()
export class AdminPaymentsService {
  constructor(
    private readonly em: EntityManager,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────── views ─────────────────────────

  private async activeDisputes(em: EntityManager, ids: number[]) {
    if (!ids.length) return new Map<number, Dispute>();
    const rows = await em.find(Dispute, {
      payment: { $in: ids },
      status: { $in: ACTIVE_STATUSES },
    });
    return new Map(rows.map((d) => [d.payment.id, d]));
  }

  private row(p: Payment, dispute?: Dispute) {
    const task = p.taskBid?.task;
    const inEscrow = IN_ESCROW_STATUSES.includes(p.status);
    return {
      id: p.id,
      // publicId ("PAY-…") is not populated for any payment yet.
      reference: p.publicId ?? p.paymentReference,
      paymentReference: p.paymentReference,
      task: task
        ? { id: task.publicId, title: task.title, status: task.status }
        : null,
      parties: {
        poster: p.paidBy ? { id: p.paidBy.uuid, name: name(p.paidBy) } : null,
        runner: p.taskBid?.createdBy
          ? { id: p.taskBid.createdBy.uuid, name: name(p.taskBid.createdBy) }
          : null,
      },
      amount: Number(p.totalAmount),
      currency: 'NGN',
      status: p.status,
      updatedAt: p.updatedAt ?? p.createdAt,
      dispute: dispute
        ? { id: dispute.id, reference: dispute.reference }
        : null,
      canRelease: inEscrow,
      canRefund: inEscrow,
    };
  }

  async list(q: ListPaymentsQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const and: any[] = [];
    if (q.status) and.push({ status: q.status });
    if (q.from) and.push({ updatedAt: { $gte: new Date(q.from) } });
    if (q.to) and.push({ updatedAt: { $lte: new Date(q.to) } });

    const search = q.search?.trim();
    if (search) {
      const tokens = search.split(/\s+/).map(like);
      const partyMatch = (rel: any) => ({
        $and: tokens.map((t) => ({
          $or: [
            { [rel]: { firstName: { $ilike: t } } },
            { [rel]: { lastName: { $ilike: t } } },
          ],
        })),
      });
      and.push({
        $or: [
          { paymentReference: { $ilike: like(search) } },
          { publicId: { $ilike: like(search) } },
          { taskBid: { task: { title: { $ilike: like(search) } } } },
          partyMatch('paidBy'),
          { taskBid: partyMatch('createdBy') },
        ],
      });
    }

    let order: any[] = [{ updatedAt: 'desc' }, { id: 'desc' }];
    if (q.sort) {
      const [field, dir] = q.sort.split(':');
      if ((PAYMENT_SORT_FIELDS as readonly string[]).includes(field)) {
        order = [
          { [field]: dir?.toLowerCase() === 'asc' ? 'asc' : 'desc' },
          { id: 'desc' },
        ];
      }
    }

    const [rows, total] = await this.em.findAndCount(
      Payment,
      and.length ? { $and: and } : {},
      {
        populate: [...POPULATE],
        orderBy: order,
        limit: pageSize,
        offset: (page - 1) * pageSize,
        ...NO_SOFT_DELETE,
      },
    );
    const disputes = await this.activeDisputes(
      this.em,
      rows.map((r) => r.id),
    );
    return {
      items: rows.map((r) => this.row(r, disputes.get(r.id))),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async detail(id: number, em: EntityManager = this.em) {
    const p = await em.findOne(Payment, id, {
      populate: [...POPULATE],
      refresh: true,
      ...NO_SOFT_DELETE,
    });
    if (!p) throw new NotFoundException('Payment not found');
    const dispute = (await this.activeDisputes(em, [p.id])).get(p.id);
    const task = p.taskBid?.task;
    const history = task
      ? await em.find(
          TaskActivity,
          { task, type: ActivityType.PAYMENT },
          { orderBy: { timestamp: 'DESC' }, filters: { softDelete: false } },
        )
      : [];
    return {
      ...this.row(p, dispute),
      amounts: {
        bidAmount: Number(p.bidAmount),
        serviceCharge: Number(p.serviceCharge),
        total: Number(p.totalAmount),
        // What each action would move (service charge stays with the platform on release).
        runnerReceivesOnRelease: Number(p.bidAmount),
        posterReceivesOnRefund: Number(p.totalAmount),
      },
      timestamps: {
        createdAt: p.createdAt,
        escrowedAt: p.escrowedAt ?? null,
        completedAt: p.completedAt ?? null,
        releasedAt: p.releasedAt ?? null,
        refundedAt: p.refundedAt ?? null,
        updatedAt: p.updatedAt ?? null,
      },
      releasedBy: p.releasedBy ?? null,
      refundedBy: p.refundedBy ?? null,
      adminNote: p.adminNote ?? null,
      // Why an action is unavailable, for the UI.
      blockedReason: this.blockedReason(p, dispute),
      history: history.map((h) => ({
        id: h.id,
        at: h.timestamp,
        actor: h.actorName,
        action: h.action,
        details: h.details ?? null,
      })),
    };
  }

  private blockedReason(p: Payment, dispute?: Dispute) {
    if (IN_ESCROW_STATUSES.includes(p.status)) return null;
    switch (p.status) {
      case PaymentStatus.ON_HOLD:
        return dispute
          ? `Frozen by dispute ${dispute.reference}. Resolve the dispute instead.`
          : 'Frozen by a dispute.';
      case PaymentStatus.RELEASED:
        return 'Already released to the runner.';
      case PaymentStatus.REFUNDED:
        return 'Already refunded to the poster.';
      default:
        return 'Not in escrow (payment is not confirmed).';
    }
  }

  // ───────────────────────── actions ─────────────────────────

  /**
   * Locks the payment row, re-checks it is in escrow, applies `mutate`, writes
   * the audit + activity trail, and commits. Because of the lock, two admins
   * (or a double click) can never settle the same payment twice.
   */
  private async settle(
    id: number,
    admin: Admin,
    ip: string | undefined,
    kind: 'RELEASE' | 'REFUND',
    note: string,
    extra: Record<string, any>,
  ) {
    const outcome = await this.em.transactional(async (tem) => {
      const locked = await tem.execute(
        'select id from payments where id = ? for update',
        [id],
      );
      if (!locked.length) throw new NotFoundException('Payment not found');
      const p = await tem.findOneOrFail(Payment, id, {
        populate: [...POPULATE],
        refresh: true,
        ...NO_SOFT_DELETE,
      });

      if (!IN_ESCROW_STATUSES.includes(p.status)) {
        const dispute = (await this.activeDisputes(tem, [p.id])).get(p.id);
        throw new ConflictException({
          code:
            p.status === PaymentStatus.ON_HOLD
              ? 'PAYMENT_ON_HOLD'
              : p.status === PaymentStatus.RELEASED ||
                  p.status === PaymentStatus.REFUNDED
                ? 'PAYMENT_ALREADY_SETTLED'
                : 'PAYMENT_NOT_IN_ESCROW',
          message: this.blockedReason(p, dispute),
          status: p.status,
          ...(dispute ? { dispute: dispute.reference } : {}),
        });
      }

      const before = { status: p.status };
      const now = new Date();
      const adminName = name(admin)!;
      const amount =
        kind === 'RELEASE' ? Number(p.bidAmount) : Number(p.totalAmount);
      if (kind === 'RELEASE') {
        p.status = PaymentStatus.RELEASED;
        p.releasedAt = now;
        p.releasedBy = adminName;
      } else {
        p.status = PaymentStatus.REFUNDED;
        p.refundedAt = now;
        p.refundedBy = adminName;
      }
      p.adminNote = note;

      const task = p.taskBid.task;
      tem.create(AdminAuditLog, {
        admin,
        action: kind === 'RELEASE' ? 'PAYMENT_RELEASED' : 'PAYMENT_REFUNDED',
        taskId: task?.publicId,
        note,
        ipAddress: ip,
        beforeState: before,
        afterState: { status: p.status },
        metadata: { paymentId: p.id, amount, ...extra },
      });
      if (task) {
        tem.create(TaskActivity, {
          task,
          type: ActivityType.PAYMENT,
          actorRole: ActorRole.ADMIN,
          actorId: String(admin.id),
          actorName: adminName,
          action:
            kind === 'RELEASE'
              ? 'Payment released to runner'
              : 'Payment refunded to poster',
          details:
            kind === 'REFUND' ? `Reason: ${extra.reason}. ${note}` : note,
          metadata: { paymentId: p.id, amount, ...extra },
        });
      }
      await tem.flush();
      return { p, amount, task };
    });
    return outcome;
  }

  private async notify(
    users: (User | undefined | null)[],
    title: string,
    msg: string[],
    task: any,
  ) {
    for (const [i, u] of users.entries()) {
      if (!u) continue;
      try {
        await this.notifications.createNotification(
          u,
          NotificationType.TASK_STATUS_CHANGED,
          title,
          msg[i],
          task,
        );
      } catch {
        /* never undo a settled payment because a notification failed */
      }
    }
  }

  async release(id: number, dto: ReleaseEscrowDto, admin: Admin, ip?: string) {
    const { p, task } = await this.settle(
      id,
      admin,
      ip,
      'RELEASE',
      dto.note,
      {},
    );
    if (dto.notifyUsers !== false && task) {
      await this.notify(
        [p.taskBid.createdBy, p.paidBy],
        'Payment released',
        [
          `Payment for "${task.title}" has been released to you.`,
          `Payment for "${task.title}" has been released to the runner.`,
        ],
        task,
      );
    }
    return this.detail(id, this.em.fork());
  }

  async refund(id: number, dto: RefundEscrowDto, admin: Admin, ip?: string) {
    const { p, task } = await this.settle(id, admin, ip, 'REFUND', dto.note, {
      reason: dto.reason,
    });
    if (dto.notifyUsers !== false && task) {
      await this.notify(
        [p.paidBy, p.taskBid.createdBy],
        'Payment refunded',
        [
          `Payment for "${task.title}" has been refunded to you.`,
          `Payment for "${task.title}" has been refunded to the poster.`,
        ],
        task,
      );
    }
    return this.detail(id, this.em.fork());
  }
}
