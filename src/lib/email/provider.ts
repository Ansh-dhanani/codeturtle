import { getEmailConfig } from "./config";
import type { SendEmailInput, SendEmailResult } from "./types";

const EMAIL_TIMEOUT_MS = 10_000;

function sanitizeHeaderValue(value: string): string {
  // Prevent header injection through user-controlled subject lines.
  return value.replace(/[\r\n]+/g, " ").trim();
}

async function sendWithResend(input: SendEmailInput, apiKey: string): Promise<SendEmailResult> {
  const config = getEmailConfig();
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${config.fromName} <${config.from}>`,
      to: [input.to],
      subject: sanitizeHeaderValue(input.subject),
      html: input.html,
      text: input.text,
      reply_to: input.replyTo || config.replyTo || undefined,
      headers: input.headers,
    }),
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return {
      status: "failed",
      provider: "resend",
      error: `Resend ${response.status}: ${body.slice(0, 300)}`,
    };
  }

  const data = (await response.json().catch(() => null)) as { id?: string } | null;
  return { status: "sent", provider: "resend", id: data?.id };
}

async function sendWithBrevo(input: SendEmailInput, apiKey: string): Promise<SendEmailResult> {
  const config = getEmailConfig();
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: config.fromName, email: config.from },
      to: [{ email: input.to }],
      subject: sanitizeHeaderValue(input.subject),
      htmlContent: input.html,
      textContent: input.text,
      replyTo: input.replyTo || config.replyTo
        ? { email: input.replyTo || config.replyTo }
        : undefined,
      headers: input.headers,
    }),
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return {
      status: "failed",
      provider: "brevo",
      error: `Brevo ${response.status}: ${body.slice(0, 300)}`,
    };
  }

  const data = (await response.json().catch(() => null)) as { messageId?: string } | null;
  return { status: "sent", provider: "brevo", id: data?.messageId };
}

/**
 * Send one email through whichever free provider is configured.
 * Never throws - callers get a status they can log and move past.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const config = getEmailConfig();

  if (config.dryRun) {
    return { status: "dry_run", provider: config.provider === "none" ? "dry_run" : config.provider };
  }

  if (!input.to || !input.to.includes("@")) {
    return { status: "skipped", provider: null, error: "Invalid recipient address" };
  }

  try {
    if (config.provider === "resend" && process.env.RESEND_API_KEY) {
      return await sendWithResend(input, process.env.RESEND_API_KEY);
    }
    if (config.provider === "brevo" && process.env.BREVO_API_KEY) {
      return await sendWithBrevo(input, process.env.BREVO_API_KEY);
    }
    return {
      status: "skipped",
      provider: null,
      error: "No email provider configured (set RESEND_API_KEY or BREVO_API_KEY)",
    };
  } catch (error) {
    return {
      status: "failed",
      provider: config.provider === "none" ? null : config.provider,
      error: error instanceof Error ? error.message : "Unknown email provider error",
    };
  }
}
