import type { ApiErrorBody, ApiErrorCode } from '@token-guard/core';
import type { Response } from 'express';

/** Sends the one error shape the web app understands. `message` is English, for developers. */
export function sendError(
  res: Response,
  status: number,
  code: ApiErrorCode,
  message: string,
  extra: Omit<ApiErrorBody['error'], 'code' | 'message'> = {},
): void {
  const body: ApiErrorBody = { error: { code, message, ...extra } };
  res.status(status).json(body);
}
