import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import type { Logger } from '../src/app';

export interface Running {
  baseUrl: string;
  close(): Promise<void>;
}

/** Mounts the app on an ephemeral port of the loopback interface. */
export async function start(app: Express): Promise<Running> {
  const server = await new Promise<Server>((resolve, reject) => {
    const listening = app.listen(0, '127.0.0.1', (error) => (error ? reject(error) : resolve(listening)));
  });
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export interface JsonAnswer {
  status: number;
  headers: Headers;
  /** The raw body, to check that nothing secret was sent. */
  text: string;
  body: unknown;
}

export async function getJson(url: string): Promise<JsonAnswer> {
  const response = await fetch(url);
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, body: text ? JSON.parse(text) : null };
}

/** A logger that keeps every line, so a test can check what would have been logged. */
export function collectingLogger(): Logger & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    info: (message) => {
      lines.push(message);
    },
    error: (message) => {
      lines.push(message);
    },
  };
}
