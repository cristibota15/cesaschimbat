import { Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";
import { API_CONFIG, type ApiConfig } from "./config.js";

/**
 * Sends sign-in links. Without SMTP_URL the link is logged instead; outside
 * production it is also returned to the caller so the flow works locally.
 */
@Injectable()
export class Mailer {
  private readonly logger = new Logger("Mailer");
  private readonly transport: Transporter | null;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.transport = config.SMTP_URL ? nodemailer.createTransport(config.SMTP_URL) : null;
  }

  async sendSignInLink(email: string, link: string): Promise<{ devLink?: string }> {
    if (!this.transport) {
      if (this.config.NODE_ENV === "production") throw new ServiceUnavailableException({ error: "EMAIL_UNAVAILABLE" });
      this.logger.warn(`SMTP not configured; sign-in link for ${email}: ${link}`);
      return { devLink: link };
    }
    await this.transport.sendMail({
      from: this.config.MAIL_FROM,
      to: email,
      subject: "Link de autentificare",
      text: [
        "Bună ziua,",
        "",
        "Folosiți linkul de mai jos pentru a vă autentifica. Linkul este valabil 30 de minute și poate fi folosit o singură dată.",
        "",
        link,
        "",
        "Dacă nu ați cerut acest link, ignorați mesajul.",
      ].join("\n"),
    });
    return {};
  }
}
