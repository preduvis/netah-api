import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EntityManager, RequestContext } from '@mikro-orm/postgresql';
import { Dispute } from './entities/dispute.entity';
import { DisputeSupportService } from './dispute-support.service';
import { DisputesService } from './disputes.service';
import { DisputeEventKind, DisputeStatus } from './dispute.enums';

type After = () => Promise<void>;

/**
 * Background monitors. @nestjs/schedule isn't a dependency, so these are plain
 * timers. Each tick takes a Postgres advisory lock, so running several API
 * instances never double-fires an event or reminder. Jobs never auto-resolve.
 */
@Injectable()
export class DisputesJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DisputesJobsService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = new Set<string>();

  constructor(
    private readonly em: EntityManager,
    private readonly s: DisputeSupportService,
    private readonly disputes: DisputesService,
  ) {}

  onModuleInit() {
    if (process.env.DISPUTE_JOBS_ENABLED === 'false') return;
    const min = 60_000;
    this.every('sla-monitor', 1, 5 * min, (tem) => this.slaMonitor(tem));
    this.every('response-deadline', 2, 5 * min, (tem) =>
      this.responseDeadlines(tem),
    );
    this.every('reminders', 3, 15 * min, (tem) => this.reminders(tem));
    this.every('orphan-holds', 4, 24 * 60 * min, (tem) =>
      this.orphanHolds(tem),
    );
  }

  onModuleDestroy() {
    this.timers.forEach(clearInterval);
  }

  private every(
    name: string,
    lockId: number,
    ms: number,
    fn: (tem: EntityManager) => Promise<After[]>,
  ) {
    const t = setInterval(() => void this.run(name, lockId, fn), ms);
    t.unref();
    this.timers.push(t);
  }

  async run(
    name: string,
    lockId: number,
    fn: (tem: EntityManager) => Promise<After[]>,
  ) {
    if (this.running.has(name)) return;
    this.running.add(name);
    try {
      await RequestContext.create(this.em, async () => {
        let afters: After[] = [];
        await this.em.transactional(async (tem) => {
          const [row] = await tem.execute(
            'select pg_try_advisory_xact_lock(?, ?) as locked',
            [7301, lockId],
          );
          if (!row?.locked) return; // another instance holds this tick
          afters = await fn(tem);
        });
        for (const a of afters) {
          try {
            await a();
          } catch (e) {
            this.logger.warn(`${name} follow-up failed: ${e.message}`);
          }
        }
      });
    } catch (e) {
      this.logger.error(`${name} failed: ${e.message}`, e.stack);
    } finally {
      this.running.delete(name);
    }
  }

  // Paused (AWAITING_*) cases are skipped: their clock is stopped.
  async slaMonitor(tem: EntityManager): Promise<After[]> {
    const now = new Date();
    const runningStates = [
      DisputeStatus.NEW,
      DisputeStatus.IN_REVIEW,
      DisputeStatus.ESCALATED,
    ];
    const due = await tem.find(
      Dispute,
      {
        status: { $in: runningStates },
        slaDueAt: {
          $lt: new Date(now.getTime() + this.s.cfg.slaAtRiskHours * 3_600_000),
        },
        $or: [{ slaBreachedAt: null }, { slaAtRiskNotifiedAt: null }],
      },
      { populate: ['task', 'assignee'] },
    );
    for (const d of due) {
      if (d.slaDueAt <= now && !d.slaBreachedAt) {
        d.slaBreachedAt = now;
        this.s.addEvent(tem, d, {
          actor: { type: 'SYSTEM' },
          kind: DisputeEventKind.SLA_BREACHED,
          text: `SLA breached (${d.severity})`,
          payload: { owner: d.assignee?.id ?? null },
        });
        this.logger.warn(
          `SLA breached: ${d.reference} owner=${d.assignee?.id ?? 'none'}`,
        );
      } else if (d.slaDueAt > now && !d.slaAtRiskNotifiedAt) {
        d.slaAtRiskNotifiedAt = now;
        this.s.addEvent(tem, d, {
          actor: { type: 'SYSTEM' },
          kind: DisputeEventKind.SLA_AT_RISK,
          text: `SLA at risk: under ${this.s.cfg.slaAtRiskHours}h left`,
        });
      }
    }
    return [];
  }

  async responseDeadlines(tem: EntityManager): Promise<After[]> {
    const now = new Date();
    const late = await tem.find(
      Dispute,
      {
        status: {
          $in: [DisputeStatus.AWAITING_POSTER, DisputeStatus.AWAITING_RUNNER],
        },
        awaitingDueAt: { $lt: now },
      },
      { populate: ['task', 'poster', 'runner', 'assignee'] },
    );
    const afters: After[] = [];
    for (const d of late) {
      const role = this.s.awaitedRole(d)!;
      this.s.leaveAwaiting(d, now);
      this.s.addEvent(tem, d, {
        actor: { type: 'SYSTEM' },
        kind: DisputeEventKind.AUTO_RESPONSE_TIMEOUT,
        text: `No response from the ${role.toLowerCase()} before the deadline; back to review`,
        client:
          'The response deadline passed. The case team will decide with the information available',
      });
      this.logger.log(
        `Response timeout: ${d.reference} owner=${d.assignee?.id ?? 'none'}`,
      );
      afters.push(() => this.disputes.pushUpdate(d));
    }
    return afters;
  }

  async reminders(tem: EntityManager): Promise<After[]> {
    const now = Date.now();
    const awaiting = await tem.find(
      Dispute,
      {
        status: {
          $in: [DisputeStatus.AWAITING_POSTER, DisputeStatus.AWAITING_RUNNER],
        },
        awaitingDueAt: { $ne: null },
        awaitingSince: { $ne: null },
      },
      { populate: ['task', 'poster', 'runner'] },
    );
    const afters: After[] = [];
    for (const d of awaiting) {
      const start = d.awaitingSince!.getTime();
      const end = d.awaitingDueAt!.getTime();
      if (end <= start) continue;
      const elapsed = (now - start) / (end - start);
      const role = this.s.awaitedRole(d)!;
      const send = (pct: number) =>
        afters.push(() =>
          this.s.notifyParty(
            d,
            role,
            'Reminder: action needed on your dispute',
            `${pct}% of the response time for dispute ${d.reference} has passed. Please respond by ${d.awaitingDueAt!.toISOString()}.`,
          ),
        );
      if (elapsed >= 0.9 && !d.reminded90At) {
        d.reminded90At = new Date();
        d.reminded50At ??= d.reminded90At; // don't send a stale 50% afterwards
        send(90);
      } else if (elapsed >= 0.5 && !d.reminded50At) {
        d.reminded50At = new Date();
        send(50);
      }
    }
    return afters;
  }

  /** Alert on any frozen escrow with no active dispute behind it. */
  async orphanHolds(tem: EntityManager): Promise<After[]> {
    const rows = await tem.execute(
      `select p.id from payments p
       where p.status = 'ON_HOLD'
         and not exists (
           select 1 from dispute d
           where d.payment_id = p.id and d.status <> 'RESOLVED')`,
    );
    if (rows.length) {
      this.logger.error(
        `ORPHAN ESCROW HOLDS: payments ${rows.map((r) => r.id).join(', ')} are ON_HOLD with no active dispute`,
      );
    }
    return [];
  }
}
