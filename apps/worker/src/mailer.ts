import type { SendEmail } from "@lege/core";
import nodemailer from "nodemailer";
import type { WorkerConfig } from "./config.js";

/** Sender for notification emails, or null when SMTP is not configured. */
export function createNotificationSender(config: Pick<WorkerConfig, "SMTP_URL" | "MAIL_FROM">): SendEmail | null {
  if (!config.SMTP_URL) return null;
  const transport = nodemailer.createTransport(config.SMTP_URL);
  return async (email) => {
    await transport.sendMail({ from: config.MAIL_FROM, to: email.to, subject: email.subject, text: email.text, headers: email.headers });
  };
}
