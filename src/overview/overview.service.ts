import { ForbiddenException, Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { Admin } from 'src/admins/entities/admin.entity';
import { DisputesService } from 'src/disputes/disputes.service';
import { hasPermission } from 'src/disputes/admin-permissions';
import { DisputePermission } from 'src/disputes/dispute.enums';

export const OVERVIEW_SECTIONS = [
  'disputes',
  'tasks',
  'payments',
  'users',
] as const;
export type OverviewSection = (typeof OVERVIEW_SECTIONS)[number];

export interface StatCard {
  key: string;
  label: string;
  value: number;
  /** Small caption under the value. */
  hint: string;
  format: 'number' | 'currency';
}

const count = (n: number) => `${n} payment${n === 1 ? '' : 's'}`;

const card = (
  key: string,
  label: string,
  value: number,
  hint: string,
  format: StatCard['format'] = 'number',
): StatCard => ({ key, label, value: Number(value) || 0, hint, format });

@Injectable()
export class OverviewService {
  constructor(
    private readonly em: EntityManager,
    private readonly disputes: DisputesService,
  ) {}

  /** One section only: what a single page needs. */
  async section(admin: Admin, name: OverviewSection) {
    switch (name) {
      case 'disputes':
        if (!hasPermission(admin, DisputePermission.READ)) {
          throw new ForbiddenException('You cannot view dispute statistics');
        }
        return this.disputeCards(admin);
      case 'tasks':
        return this.taskCards();
      case 'payments':
        return this.paymentCards();
      case 'users':
        return this.userCards();
    }
  }

  /** Every section at once: for a dashboard page. */
  async overview(admin: Admin) {
    const [disputes, tasks, payments, users] = await Promise.all([
      hasPermission(admin, DisputePermission.READ)
        ? this.disputeCards(admin)
        : null, // not allowed to see disputes: omit rather than 403 the page
      this.taskCards(),
      this.paymentCards(),
      this.userCards(),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      disputes,
      tasks,
      payments,
      users,
    };
  }

  private async disputeCards(admin: Admin) {
    const s = await this.disputes.summary(admin);
    return {
      cards: [
        card('needsTriage', 'Needs triage', s.needsTriage, 'Unassigned cases'),
        card('slaAtRisk', 'SLA at risk', s.slaAtRisk, 'Due in <2h or overdue'),
        card(
          'highSeverity',
          'High severity',
          s.highSeverity,
          'High and critical',
        ),
        card(
          'escrowHeld',
          'Held in escrow',
          s.escrowHeld,
          'Across open disputes',
          'currency',
        ),
        card(
          'openDisputes',
          'Open disputes',
          s.counts.active,
          'Not yet resolved',
        ),
      ],
    };
  }

  private async taskCards() {
    const rows = await this.em.execute(
      `select status, count(*)::int as n from task where deleted_at is null group by status`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.status, r.n]));
    const total = rows.reduce((a, r) => a + r.n, 0);
    return {
      cards: [
        card('total', 'Total tasks', total, 'All time'),
        card('open', 'Open', by.OPEN ?? 0, 'Accepting bids'),
        card(
          'inProgress',
          'In progress',
          by.IN_PROGRESS ?? 0,
          'Runner working',
        ),
        card(
          'pendingApproval',
          'Pending approval',
          by.PENDING_APPROVAL ?? 0,
          'Awaiting poster',
        ),
        card('disputed', 'Disputed', by.DISPUTED ?? 0, 'Under dispute'),
        card('completed', 'Completed', by.COMPLETED ?? 0, 'All time'),
        card('suspended', 'Suspended', by.SUSPENDED ?? 0, 'Held by admins'),
        card('cancelled', 'Cancelled', by.CANCELLED ?? 0, 'All time'),
      ],
    };
  }

  private async paymentCards() {
    const rows = await this.em.execute(
      `select status, count(*)::int as n, coalesce(sum(total_amount), 0)::float8 as total
       from payments group by status`,
    );
    const by = (s: string[]) =>
      rows
        .filter((r) => s.includes(r.status))
        .reduce((a, r) => ({ n: a.n + r.n, total: a.total + r.total }), {
          n: 0,
          total: 0,
        });
    // COMPLETED is what verifyPayment sets for a paid payment, so it counts as in escrow.
    const escrow = by(['ESCROWED', 'COMPLETED']);
    const frozen = by(['ON_HOLD']);
    const pending = by(['PENDING']);
    const [moved] = await this.em.execute(
      `select
         coalesce(sum(bid_amount) filter (where status = 'RELEASED'), 0)::float8 as released,
         coalesce(sum(total_amount) filter (where status = 'REFUNDED'), 0)::float8 as refunded
       from payments`,
    );
    return {
      cards: [
        card(
          'inEscrow',
          'In escrow',
          escrow.total,
          count(escrow.n),
          'currency',
        ),
        card(
          'frozen',
          'Frozen by disputes',
          frozen.total,
          count(frozen.n),
          'currency',
        ),
        card(
          'released',
          'Released',
          moved.released,
          'Paid out to runners, all time',
          'currency',
        ),
        card(
          'refunded',
          'Refunded',
          moved.refunded,
          'Returned to posters, all time',
          'currency',
        ),
        card('pending', 'Awaiting payment', pending.n, 'Not yet paid'),
      ],
    };
  }

  private async userCards() {
    const [r] = await this.em.execute(
      `select count(*)::int as total from "user" where deleted_at is null`,
    );
    return {
      cards: [card('total', 'Total users', r.total, 'All time')],
    };
  }
}
