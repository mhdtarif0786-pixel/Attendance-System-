import crypto from 'node:crypto';
import { FifoQueue } from './dsa.js';

export type JobStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface BackgroundJob<TPayload = unknown, TResult = unknown> {
  id: string;
  type: string;
  organizationId: string;
  payload: TPayload;
  status: JobStatus;
  result?: TResult;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

type JobHandler<TPayload = any, TResult = any> = (
  payload: TPayload,
  job: BackgroundJob<TPayload, TResult>,
) => Promise<TResult>;

class BackgroundJobManager {
  private readonly queue = new FifoQueue<string>();
  private readonly jobs = new Map<string, BackgroundJob>();
  private readonly handlers = new Map<string, JobHandler>();
  private processing = false;

  registerHandler<TPayload, TResult>(type: string, handler: JobHandler<TPayload, TResult>): void {
    this.handlers.set(type, handler);
  }

  enqueue<TPayload>(type: string, organizationId: string, payload: TPayload): BackgroundJob<TPayload> {
    const job: BackgroundJob<TPayload> = {
      id: crypto.randomUUID(),
      type,
      organizationId,
      payload,
      status: 'QUEUED',
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(job.id, job);
    this.queue.enqueue(job.id);
    // Schedule asynchronous drain so HTTP request returns immediately
    setImmediate(() => {
      void this.drain();
    });
    return job;
  }

  getJob(jobId: string, organizationId: string): BackgroundJob | undefined {
    const job = this.jobs.get(jobId);
    if (!job || job.organizationId !== organizationId) {
      return undefined;
    }
    return job;
  }

  async waitForIdle(): Promise<void> {
    while (this.processing || this.queue.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const jobId = this.queue.dequeue();
        if (!jobId) continue;
        const job = this.jobs.get(jobId);
        if (!job) continue;

        const handler = this.handlers.get(job.type);
        if (!handler) {
          job.status = 'FAILED';
          job.error = `No handler registered for job type ${job.type}`;
          job.completedAt = new Date().toISOString();
          continue;
        }

        job.status = 'PROCESSING';
        try {
          job.result = await handler(job.payload, job);
          job.status = 'COMPLETED';
        } catch (err) {
          job.status = 'FAILED';
          job.error = (err as Error).message;
        } finally {
          job.completedAt = new Date().toISOString();
        }
      }
    } finally {
      this.processing = false;
    }
  }
}

export const jobQueue = new BackgroundJobManager();
