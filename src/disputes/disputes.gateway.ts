import {
  ConnectedSocket,
  MessageBody,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { corsOriginCheck } from 'src/common/allowed-origins';
import { Namespace, Server, Socket } from 'socket.io';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EntityManager, RequestContext } from '@mikro-orm/postgresql';
import { User } from 'src/users/entities/user.entity';
import { Dispute } from './entities/dispute.entity';
import { DisputeRealtime } from './dispute-realtime';
import { DisputeSupportService } from './dispute-support.service';

interface AuthedSocket extends Socket {
  user?: User;
}

/** Party-facing namespace. Admin tokens are rejected: parties only. */
@WebSocketGateway({ cors: { origin: corsOriginCheck }, namespace: '/disputes' })
export class DisputesGateway implements OnGatewayInit {
  private readonly logger = new Logger(DisputesGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly em: EntityManager,
    private readonly realtime: DisputeRealtime,
    private readonly support: DisputeSupportService,
  ) {}

  afterInit(ns: Namespace) {
    this.realtime.register(ns as unknown as Server);
    ns.use(async (socket: AuthedSocket, next) => {
      try {
        const token =
          socket.handshake.auth?.token ||
          socket.handshake.headers.authorization?.split(' ')[1];
        if (!token) throw new UnauthorizedException('No token provided');
        let payload: any;
        try {
          payload = this.jwt.verify(token);
        } catch {
          throw new UnauthorizedException('Invalid token');
        }
        // Admin tokens carry role=admin and may share the user secret.
        if (payload.role === 'admin')
          throw new UnauthorizedException('Parties only');
        const id = Number(payload.sub);
        if (!Number.isInteger(id) || id <= 0)
          throw new UnauthorizedException('Invalid token');
        const user = await this.em.fork().findOne(User, id);
        if (!user) throw new UnauthorizedException('User not found');
        socket.user = user;
        next();
      } catch (e) {
        this.logger.warn(`Connection rejected: ${e.message}`);
        next(new Error(e.message || 'Unauthorized'));
      }
    });
  }

  @SubscribeMessage('joinDispute')
  handleJoin(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() data: { disputeId: number },
  ) {
    return RequestContext.create(this.em, async () => {
      try {
        const id = Number(data?.disputeId);
        if (!Number.isInteger(id) || id <= 0 || !client.user)
          throw new Error('Invalid dispute');
        const d = await this.em.findOne(
          Dispute,
          { id, $or: [{ poster: client.user }, { runner: client.user }] },
          { populate: ['poster', 'runner'] },
        );
        // Same response as "not found" so existence isn't leaked.
        if (!d) throw new Error('Dispute not found');
        const role = this.support.roleOf(d, client.user)!;
        await client.join(DisputeRealtime.room(id, role));
        client.emit('joinedDispute', { disputeId: id });
      } catch (e) {
        client.emit('error', { message: e.message });
      }
    });
  }

  @SubscribeMessage('leaveDispute')
  async handleLeave(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() data: { disputeId: number },
  ) {
    const id = Number(data?.disputeId);
    await client.leave(DisputeRealtime.room(id, 'POSTER'));
    await client.leave(DisputeRealtime.room(id, 'RUNNER'));
    client.emit('leftDispute', { disputeId: id });
  }
}
