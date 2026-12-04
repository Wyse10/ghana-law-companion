import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import nodemailer, { Transporter } from "nodemailer";

@Injectable()
export class EmailService {
  private get origin(): string {
    const port = process.env.PORT || "3000";
    return (process.env.APP_ORIGIN || `http://localhost:${port}`).replace(/\/$/, "");
  }

  private getTransporter(): Transporter {
    const host = process.env.SMTP_HOST;
    const from = process.env.SMTP_FROM;
    if (!host || !from) {
      throw new ServiceUnavailableException(
        "Email delivery is not configured. Set SMTP_HOST and SMTP_FROM.",
      );
    }
    return nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === "true",
      auth:
        process.env.SMTP_USER && process.env.SMTP_PASSWORD
          ? {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASSWORD,
            }
          : undefined,
    });
  }

  assertConfigured(): void {
    this.getTransporter();
  }

  async sendVerification(email: string, token: string): Promise<void> {
    const transporter = this.getTransporter();
    const link = `${this.origin}/?verify=${encodeURIComponent(token)}`;
    await transporter.sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: "Verify your Ghana Law Companion account",
      text: `Verify your email address: ${link}`,
      html: `<p>Verify your email address to finish creating your account.</p><p><a href="${link}">Verify email</a></p>`,
    });
  }

  async sendPasswordReset(email: string, token: string): Promise<void> {
    const transporter = this.getTransporter();
    const link = `${this.origin}/?reset=${encodeURIComponent(token)}`;
    await transporter.sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: "Reset your Ghana Law Companion password",
      text: `Reset your password: ${link}`,
      html: `<p>Use this link to reset your password. It expires in one hour.</p><p><a href="${link}">Reset password</a></p>`,
    });
  }
}
