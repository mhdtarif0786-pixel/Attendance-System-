import nodemailer from 'nodemailer';
import { EmailDeliveryStatus, NotificationChannel, Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { getPrisma } from '../db/prisma.js';
import { jobQueue } from '../infrastructure/queue.js';

interface EmailJobPayload {
  notificationId?: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
}

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (transporter) return transporter;
  if (!env.SMTP_HOST) return null;

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER
      ? {
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
        }
      : undefined,
  });
  return transporter;
}

export function registerNotificationHandlers(): void {
  jobQueue.registerHandler<EmailJobPayload, { delivered: boolean }>('SEND_EMAIL', async (payload) => {
    const mailer = getTransporter();
    if (!mailer) {
      if (payload.notificationId) {
        await getPrisma().notification.update({
          where: { id: payload.notificationId },
          data: { emailStatus: EmailDeliveryStatus.SKIPPED },
        });
      }
      return { delivered: false };
    }

    try {
      await mailer.sendMail({
        from: env.SMTP_FROM,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });
      if (payload.notificationId) {
        await getPrisma().notification.update({
          where: { id: payload.notificationId },
          data: { emailStatus: EmailDeliveryStatus.SENT },
        });
      }
      return { delivered: true };
    } catch {
      if (payload.notificationId) {
        await getPrisma().notification.update({
          where: { id: payload.notificationId },
          data: { emailStatus: EmailDeliveryStatus.FAILED },
        });
      }
      return { delivered: false };
    }
  });
}

export async function createNotification(params: {
  organizationId: string;
  userId: string;
  userEmail?: string;
  type: string;
  title: string;
  message: string;
  sendEmail?: boolean;
  metadata?: Record<string, unknown>;
  tx?: Prisma.TransactionClient;
}): Promise<void> {
  const db = params.tx ?? getPrisma();
  const channel = params.sendEmail ? NotificationChannel.BOTH : NotificationChannel.IN_APP;

  const notification = await db.notification.create({
    data: {
      organizationId: params.organizationId,
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      channel,
      emailStatus: params.sendEmail ? EmailDeliveryStatus.PENDING : EmailDeliveryStatus.SKIPPED,
      metadata: params.metadata ? (params.metadata as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });

  if (params.sendEmail && params.userEmail) {
    jobQueue.enqueue<EmailJobPayload>('SEND_EMAIL', params.organizationId, {
      notificationId: notification.id,
      to: params.userEmail,
      subject: `[AttendPulse] ${params.title}`,
      text: params.message,
    });
  }
}

export function enqueueStandaloneEmail(
  organizationId: string,
  to: string,
  subject: string,
  text: string,
): void {
  jobQueue.enqueue<EmailJobPayload>('SEND_EMAIL', organizationId, {
    to,
    subject,
    text,
  });
}
