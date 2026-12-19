import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { getEnv } from '../../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface OutboxEnqueueInput {
  aggregateType: string;
  aggregateId: string;
  eventName: string;
  rooms: string[];
  payload: Prisma.InputJsonValue;
}

interface OutboxRow {
  id: string;
  event_name: string;
  rooms: string[];
  payload_json: unknown;
  attempts: number;
}

const MAX_OUTBOX_ATTEMPTS = 5;

/**
 * Transactional Outbox Service (PLAN.md §4.3, ADR-06).
 * Persists realtime events inside the same DB transaction as business mutations
 * and drains committed rows via an in-process poller using FOR UPDATE SKIP LOCKED.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private timer: NodeJS.Timeout | null = null;
  private isPolling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  onModuleInit(): void {
    const intervalMs = getEnv().OUTBOX_POLL_INTERVAL_MS;
    if (intervalMs <= 0) return;

    this.timer = setInterval(() => {
      void this.processPendingBatch();
    }, intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async enqueue(tx: Prisma.TransactionClient, input: OutboxEnqueueInput): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventName: input.eventName,
        rooms: input.rooms,
        payloadJson: input.payload,
      },
    });
  }

  async processPendingBatch(limit = 50): Promise<number> {
    if (this.isPolling) return 0;
    this.isPolling = true;
    let processedCount = 0;

    try {
      processedCount = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<OutboxRow[]>`
          SELECT id, event_name, rooms, payload_json, attempts
          FROM outbox_events
          WHERE processed_at IS NULL
            AND next_attempt_at <= now()
            AND attempts < ${MAX_OUTBOX_ATTEMPTS}
          ORDER BY created_at ASC
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        `;

        for (const row of rows) {
          try {
            this.realtime.emitToRooms(row.rooms, row.event_name, row.payload_json);
            await tx.outboxEvent.update({
              where: { id: row.id },
              data: {
                processedAt: new Date(),
                attempts: row.attempts + 1,
              },
            });
          } catch (err) {
            const nextAttempts = row.attempts + 1;
            const backoffMs = Math.min(30_000, 1000 * Math.pow(2, nextAttempts));
            await tx.outboxEvent.update({
              where: { id: row.id },
              data: {
                attempts: nextAttempts,
                nextAttemptAt: new Date(Date.now() + backoffMs),
              },
            });
            this.logger.warn(
              `Outbox dispatch failed id=${row.id} attempt=${nextAttempts}: ${err instanceof Error ? err.message : 'unknown'}`,
            );
          }
        }

        return rows.length;
      });
    } catch (err) {
      this.logger.error(
        `Outbox poll error: ${err instanceof Error ? err.message : 'unknown'}`,
      );
    } finally {
      this.isPolling = false;
    }

    return processedCount;
  }
}
