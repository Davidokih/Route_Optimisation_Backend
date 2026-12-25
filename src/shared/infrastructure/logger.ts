import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import pino, { type Logger as Pino, type TransportTargetOptions } from 'pino';

import type { Clock, Logger, LogMeta } from '../application/ports';

export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface LoggerOptions {
  level: LogLevel;
  /** Human-readable coloured output (development). false = one JSON object per line. */
  pretty: boolean;
  /** Optional file that also receives every line as JSON (e.g. logs/backend.log). */
  file?: string;
}

/** Turns `err` values into proper error objects so pino records message + stack. */
function normalize(meta?: LogMeta): LogMeta | undefined {
  if (!meta) return meta;
  const { err, ...rest } = meta;
  if (err === undefined) return meta;
  return { ...rest, err: err instanceof Error ? err : new Error(String(err)) };
}

/** pino adapter for the Logger port. */
export class PinoLogger implements Logger {
  constructor(readonly raw: Pino) {}

  trace(msg: string, meta?: LogMeta) { this.raw.trace(normalize(meta) ?? {}, msg); }
  debug(msg: string, meta?: LogMeta) { this.raw.debug(normalize(meta) ?? {}, msg); }
  info(msg: string, meta?: LogMeta) { this.raw.info(normalize(meta) ?? {}, msg); }
  warn(msg: string, meta?: LogMeta) { this.raw.warn(normalize(meta) ?? {}, msg); }
  error(msg: string, meta?: LogMeta) { this.raw.error(normalize(meta) ?? {}, msg); }
  fatal(msg: string, meta?: LogMeta) { this.raw.fatal(normalize(meta) ?? {}, msg); }
  child(bindings: LogMeta): Logger { return new PinoLogger(this.raw.child(bindings)); }
}

export function createLogger(opts: LoggerOptions): PinoLogger {
  const targets: TransportTargetOptions[] = [
    opts.pretty
      ? {
          target: 'pino-pretty',
          level: opts.level,
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss.l',
            ignore: 'pid,hostname,module,service,req,res,reqId,responseTime',
            messageFormat: '{if module}[{module}] {end}{msg}',
            singleLine: true,
          },
        }
      : { target: 'pino/file', level: opts.level, options: { destination: 1 } },
  ];
  if (opts.file) {
    const path = resolve(opts.file);
    mkdirSync(dirname(path), { recursive: true });
    targets.push({ target: 'pino/file', level: opts.level, options: { destination: path, append: true } });
  }
  const root = pino(
    {
      level: opts.level,
      base: { service: 'backend' },
      timestamp: pino.stdTimeFunctions.isoTime,
      serializers: { err: pino.stdSerializers.err },
      redact: { paths: ['password', '*.password', 'passwordHash', '*.passwordHash', 'token', 'req.headers.authorization'], censor: '[redacted]' },
    },
    pino.transport({ targets }),
  );
  return new PinoLogger(root);
}

/** Logger that drops everything (tests). */
export const silentLogger: Logger = {
  trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {},
  child() { return silentLogger; },
};

export const systemClock: Clock = { now: () => Date.now() };
