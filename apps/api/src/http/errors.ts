import type { Response } from 'express';
import type { ProblemCode, ProblemDetails } from '@lscs-launchpad/shared';

const STATUS_TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

export class AppError extends Error {
  readonly status: number;
  readonly code: ProblemCode;
  readonly details: unknown;

  constructor(status: number, code: ProblemCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function sendProblem(
  res: Response,
  requestId: string,
  status: number,
  code: ProblemCode,
  detail: string,
  details?: unknown
): void {
  const body: ProblemDetails = {
    type: `https://launchpad.dlsu-lscs.org/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title: STATUS_TITLES[status] ?? 'Error',
    status,
    code,
    detail,
    requestId,
    ...(details !== undefined ? { details } : {}),
  };
  res.status(status).type('application/problem+json').json(body);
}
