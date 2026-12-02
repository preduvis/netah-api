import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';

/**
 * Thin bridge so services can push socket events without depending on the
 * gateway (which depends on the services). The gateway registers its server.
 */
@Injectable()
export class DisputeRealtime {
  private server?: Server;

  register(server: Server) {
    this.server = server;
  }

  /** Room per (dispute, party) so each party only gets its own private data. */
  static room(disputeId: number, role: 'POSTER' | 'RUNNER') {
    return `dispute_${disputeId}_${role}`;
  }

  toParty(
    disputeId: number,
    role: 'POSTER' | 'RUNNER',
    event: string,
    payload: unknown,
  ) {
    try {
      this.server
        ?.to(DisputeRealtime.room(disputeId, role))
        .emit(event, payload);
    } catch {
      /* realtime is best-effort; clients poll as a fallback */
    }
  }

  toBoth(
    disputeId: number,
    event: string,
    payloadFor: (r: 'POSTER' | 'RUNNER') => unknown,
  ) {
    (['POSTER', 'RUNNER'] as const).forEach((r) =>
      this.toParty(disputeId, r, event, payloadFor(r)),
    );
  }
}
