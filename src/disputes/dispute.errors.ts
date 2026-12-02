import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

/** Error bodies carry a stable `code` next to `message` (spec §7.6). */
export const err = {
  notFound: () =>
    new NotFoundException({
      code: 'DISPUTE_NOT_FOUND',
      message: 'Dispute not found',
    }),
  invalidTransition: (msg: string) =>
    new ConflictException({ code: 'INVALID_TRANSITION', message: msg }),
  resolved: () =>
    new ConflictException({
      code: 'DISPUTE_RESOLVED',
      message: 'This dispute is already resolved',
    }),
  notAssigned: () =>
    new ConflictException({
      code: 'NOT_ASSIGNED',
      message: 'Assign the dispute to an admin before deciding it',
    }),
  amountMismatch: (msg = 'posterAmount + runnerAmount must equal escrow') =>
    new UnprocessableEntityException({ code: 'AMOUNT_MISMATCH', message: msg }),
  rationaleShort: () =>
    new UnprocessableEntityException({
      code: 'RATIONALE_TOO_SHORT',
      message: 'Rationale must be at least 20 characters',
    }),
  windowClosed: () =>
    new BadRequestException({
      code: 'DISPUTE_WINDOW_CLOSED',
      message:
        'The dispute window for this task has closed. Please contact support.',
    }),
  alreadyOpen: (reference: string, id: number) =>
    new ConflictException({
      code: 'DISPUTE_ALREADY_OPEN',
      message: 'A dispute is already open for this task',
      reference,
      disputeId: id,
    }),
  alreadyAssigned: (assignee: { id: number; name: string }) =>
    new ConflictException({
      code: 'ALREADY_ASSIGNED',
      message: `This case is already being handled by ${assignee.name}`,
      assignee,
    }),
  bad: (code: string, message: string) =>
    new BadRequestException({ code, message }),
};
