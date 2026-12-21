import {
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository, EntityManager } from '@mikro-orm/postgresql';
import {
  SupportTicket,
  TicketStatus,
  TicketPriority,
} from './entities/support-ticket.entity';
import { SupportMessage, SenderType } from './entities/support-message.entity';
import { User } from 'src/users/entities/user.entity';
import { Admin } from 'src/admins/entities/admin.entity';
import { CreateTicketDto } from './dto/create-ticket.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { UpdateTicketDto } from './dto/update-ticket.dto';

@Injectable()
export class SupportService {
  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketRepo: EntityRepository<SupportTicket>,
    @InjectRepository(SupportMessage)
    private readonly messageRepo: EntityRepository<SupportMessage>,
    private readonly em: EntityManager,
  ) {}

  async createTicket(
    createTicketDto: CreateTicketDto,
    user: User,
  ): Promise<any> {
    const ticket = this.ticketRepo.create({
      subject: createTicketDto.topic,
      description: createTicketDto.message,
      priority: createTicketDto.priority || TicketPriority.MEDIUM,
      createdBy: user,
      lastUpdatedBy: user,
      status: TicketStatus.OPEN,
    });
    await this.em.persistAndFlush(ticket);

    return {
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        profileImage: user.profileImage,
      },
      assignedTo: null,
      lastUpdatedBy: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        profileImage: user.profileImage,
      },
    };
  }

  async getUserTickets(userId: number): Promise<any[]> {
    const tickets = await this.ticketRepo.find(
      { createdBy: userId },
      {
        populate: ['assignedTo', 'createdBy', 'lastUpdatedBy'],
        orderBy: { createdAt: 'DESC' },
      },
    );

    return tickets.map((ticket) => ({
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: ticket.createdBy.id,
        firstName: ticket.createdBy.firstName,
        lastName: ticket.createdBy.lastName,
        profileImage: ticket.createdBy.profileImage,
      },
      assignedTo: ticket.assignedTo
        ? {
            id: ticket.assignedTo.id,
            firstName: ticket.assignedTo.firstName,
            lastName: ticket.assignedTo.lastName,
          }
        : null,
    }));
  }

  async getAllTickets(filters?: {
    status?: TicketStatus;
    assignedTo?: number | null;
  }): Promise<any[]> {
    const where: any = {};

    if (filters?.status) {
      where.status = filters.status;
    }

    // number = that admin, null = unassigned queue
    if (filters && filters.assignedTo !== undefined) {
      where.assignedTo = filters.assignedTo;
    }

    const tickets = await this.ticketRepo.find(where, {
      populate: ['createdBy', 'assignedTo', 'lastUpdatedBy'],
      orderBy: { createdAt: 'DESC' },
    });

    return tickets.map((ticket) => ({
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: ticket.createdBy.id,
        firstName: ticket.createdBy.firstName,
        lastName: ticket.createdBy.lastName,
        email: ticket.createdBy.email,
        profileImage: ticket.createdBy.profileImage,
      },
      assignedTo: ticket.assignedTo
        ? {
            id: ticket.assignedTo.id,
            firstName: ticket.assignedTo.firstName,
            lastName: ticket.assignedTo.lastName,
          }
        : null,
      lastUpdatedBy: ticket.lastUpdatedBy
        ? {
            id: ticket.lastUpdatedBy.id,
            firstName: ticket.lastUpdatedBy.firstName,
            lastName: ticket.lastUpdatedBy.lastName,
            profileImage: ticket.lastUpdatedBy.profileImage,
          }
        : null,
    }));
  }

  async getTicket(ticketId: number, user?: User): Promise<any> {
    const ticket = await this.ticketRepo.findOne(
      { id: ticketId },
      { populate: ['createdBy', 'assignedTo', 'lastUpdatedBy'] },
    );

    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    // Check if user owns this ticket
    if (user && ticket.createdBy.id !== user.id) {
      throw new ForbiddenException('Access denied');
    }

    // Get messages separately to avoid circular reference
    const messages = await this.messageRepo.find(
      { ticket: ticketId },
      {
        populate: ['user', 'admin'],
        orderBy: { createdAt: 'ASC' },
      },
    );

    // Format response to avoid circular references
    return {
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: ticket.createdBy.id,
        firstName: ticket.createdBy.firstName,
        lastName: ticket.createdBy.lastName,
        email: ticket.createdBy.email,
        profileImage: ticket.createdBy.profileImage,
      },
      assignedTo: ticket.assignedTo
        ? {
            id: ticket.assignedTo.id,
            firstName: ticket.assignedTo.firstName,
            lastName: ticket.assignedTo.lastName,
          }
        : null,
      lastUpdatedBy: ticket.lastUpdatedBy
        ? {
            id: ticket.lastUpdatedBy.id,
            firstName: ticket.lastUpdatedBy.firstName,
            lastName: ticket.lastUpdatedBy.lastName,
            profileImage: ticket.lastUpdatedBy.profileImage,
          }
        : null,
      messages: messages.map((msg) => ({
        id: msg.id,
        message: msg.message,
        senderType: msg.senderType,
        isRead: msg.isRead,
        createdAt: msg.createdAt,
        sender: msg.user
          ? {
              id: msg.user.id,
              firstName: msg.user.firstName,
              lastName: msg.user.lastName,
              profileImage: msg.user.profileImage,
            }
          : msg.admin
            ? {
                id: msg.admin.id,
                firstName: msg.admin.firstName,
                lastName: msg.admin.lastName,
              }
            : null,
      })),
    };
  }

  /**
   * "Assign to me". The ticket row is locked, so of two simultaneous clicks
   * exactly one wins and the other gets 409 ALREADY_ASSIGNED. Taking a ticket
   * you already own is a no-op. Closed/resolved tickets can't be taken.
   */
  async assignTicket(ticketId: number, admin: Admin): Promise<any> {
    const ticket = await this.em.transactional(async (tem) => {
      const locked = await tem.execute(
        'select id from support_ticket where id = ? for update',
        [ticketId],
      );
      const t = locked.length
        ? await tem.findOne(
            SupportTicket,
            { id: ticketId },
            {
              populate: ['createdBy', 'lastUpdatedBy', 'assignedTo'],
              refresh: true,
            },
          )
        : null;
      if (!t) throw new NotFoundException('Ticket not found');

      if (
        t.status === TicketStatus.RESOLVED ||
        t.status === TicketStatus.CLOSED
      ) {
        throw new ConflictException({
          code: 'TICKET_CLOSED',
          message: `A ${t.status.toLowerCase()} ticket can't be assigned`,
        });
      }
      if (t.assignedTo && t.assignedTo.id !== admin.id) {
        throw new ConflictException({
          code: 'ALREADY_ASSIGNED',
          message: `This ticket is already being handled by ${t.assignedTo.firstName} ${t.assignedTo.lastName}`,
          assignee: {
            id: t.assignedTo.id,
            name: `${t.assignedTo.firstName} ${t.assignedTo.lastName}`,
          },
        });
      }
      if (t.assignedTo?.id !== admin.id) {
        t.assignedTo = admin;
        t.status = TicketStatus.IN_PROGRESS;
        await tem.flush();
      }
      return t;
    });

    return {
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: ticket.createdBy.id,
        firstName: ticket.createdBy.firstName,
        lastName: ticket.createdBy.lastName,
        email: ticket.createdBy.email,
        profileImage: ticket.createdBy.profileImage,
      },
      assignedTo: {
        id: admin.id,
        firstName: admin.firstName,
        lastName: admin.lastName,
      },
      lastUpdatedBy: ticket.lastUpdatedBy
        ? {
            id: ticket.lastUpdatedBy.id,
            firstName: ticket.lastUpdatedBy.firstName,
            lastName: ticket.lastUpdatedBy.lastName,
            profileImage: ticket.lastUpdatedBy.profileImage,
          }
        : null,
    };
  }

  /** Give a ticket back to the queue. Only its current owner can do this. */
  async unassignTicket(ticketId: number, admin: Admin) {
    await this.em.transactional(async (tem) => {
      await tem.execute(
        'select id from support_ticket where id = ? for update',
        [ticketId],
      );
      const t = await tem.findOne(
        SupportTicket,
        { id: ticketId },
        { populate: ['assignedTo'], refresh: true },
      );
      if (!t) throw new NotFoundException('Ticket not found');
      if (!t.assignedTo) return; // already in the queue
      if (t.assignedTo.id !== admin.id) {
        throw new ConflictException({
          code: 'NOT_ASSIGNEE',
          message: 'Only the assigned admin can unassign this ticket',
        });
      }
      t.assignedTo = undefined;
      if (t.status === TicketStatus.IN_PROGRESS) t.status = TicketStatus.OPEN;
      await tem.flush();
    });
    return this.getTicket(ticketId);
  }

  async updateTicket(
    ticketId: number,
    updateDto: UpdateTicketDto,
    admin: Admin,
  ): Promise<any> {
    const ticket = await this.ticketRepo.findOne(
      { id: ticketId },
      { populate: ['createdBy', 'assignedTo', 'lastUpdatedBy'] },
    );

    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    if (updateDto.status) {
      ticket.status = updateDto.status;

      if (
        updateDto.status === TicketStatus.CLOSED ||
        updateDto.status === TicketStatus.RESOLVED
      ) {
        ticket.closedAt = new Date();
      }
    }

    if (updateDto.priority) {
      ticket.priority = updateDto.priority;
    }

    await this.em.flush();

    return {
      id: ticket.id,
      subject: ticket.subject,
      description: ticket.description,
      status: ticket.status,
      priority: ticket.priority,
      createdAt: ticket.createdAt,
      updatedAt: ticket.updatedAt,
      closedAt: ticket.closedAt,
      createdBy: {
        id: ticket.createdBy.id,
        firstName: ticket.createdBy.firstName,
        lastName: ticket.createdBy.lastName,
        email: ticket.createdBy.email,
        profileImage: ticket.createdBy.profileImage,
      },
      assignedTo: ticket.assignedTo
        ? {
            id: ticket.assignedTo.id,
            firstName: ticket.assignedTo.firstName,
            lastName: ticket.assignedTo.lastName,
          }
        : null,
      lastUpdatedBy: ticket.lastUpdatedBy
        ? {
            id: ticket.lastUpdatedBy.id,
            firstName: ticket.lastUpdatedBy.firstName,
            lastName: ticket.lastUpdatedBy.lastName,
            profileImage: ticket.lastUpdatedBy.profileImage,
          }
        : null,
    };
  }

  async sendMessage(
    ticketId: number,
    messageDto: SendMessageDto,
    sender: User | Admin,
    senderType: SenderType,
  ): Promise<any> {
    const ticket = await this.ticketRepo.findOne(
      { id: ticketId },
      { populate: ['createdBy'] },
    );

    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    // Check if user owns this ticket (for user messages)
    if (
      senderType === SenderType.USER &&
      ticket.createdBy.id !== (sender as User).id
    ) {
      throw new ForbiddenException('Access denied');
    }

    const message = this.messageRepo.create({
      ticket,
      message: messageDto.message,
      senderType,
      user: senderType === SenderType.USER ? (sender as User) : undefined,
      admin: senderType === SenderType.ADMIN ? (sender as Admin) : undefined,
      isRead: false,
    });

    await this.em.persistAndFlush(message);
    await this.em.populate(message, ['user', 'admin']);

    return {
      id: message.id,
      message: message.message,
      senderType: message.senderType,
      isRead: message.isRead,
      createdAt: message.createdAt,
      sender: message.user
        ? {
            id: message.user.id,
            firstName: message.user.firstName,
            lastName: message.user.lastName,
            profileImage: message.user.profileImage,
          }
        : message.admin
          ? {
              id: message.admin.id,
              firstName: message.admin.firstName,
              lastName: message.admin.lastName,
            }
          : null,
    };
  }

  async getMessages(ticketId: number, user?: User): Promise<any[]> {
    const ticket = await this.ticketRepo.findOne(
      { id: ticketId },
      { populate: ['createdBy'] },
    );

    if (!ticket) {
      throw new NotFoundException('Ticket not found');
    }

    // Check if user owns this ticket
    if (user && ticket.createdBy.id !== user.id) {
      throw new ForbiddenException('Access denied');
    }

    const messages = await this.messageRepo.find(
      { ticket: ticketId },
      {
        populate: ['user', 'admin'],
        orderBy: { createdAt: 'ASC' },
      },
    );

    return messages.map((msg) => ({
      id: msg.id,
      message: msg.message,
      senderType: msg.senderType,
      isRead: msg.isRead,
      createdAt: msg.createdAt,
      sender: msg.user
        ? {
            id: msg.user.id,
            firstName: msg.user.firstName,
            lastName: msg.user.lastName,
            profileImage: msg.user.profileImage,
          }
        : msg.admin
          ? {
              id: msg.admin.id,
              firstName: msg.admin.firstName,
              lastName: msg.admin.lastName,
            }
          : null,
    }));
  }

  async markMessagesAsRead(ticketId: number): Promise<void> {
    const messages = await this.messageRepo.find({
      ticket: ticketId,
      isRead: false,
    });

    messages.forEach((msg) => (msg.isRead = true));
    await this.em.flush();
  }
}
