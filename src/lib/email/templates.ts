import {
  bulletList,
  button,
  buttonRow,
  callout,
  divider,
  firstName,
  heading,
  paragraph,
  rawParagraph,
  renderEmailLayout,
  renderPlainText,
  reviewRow,
  statRow,
  subheading,
  escapeHtml,
  type CalloutTone,
} from "./theme";
import type { ReviewDigestItem } from "./types";

export interface EmailLinks {
  appUrl: string;
  unsubscribeUrl: string;
  preferencesUrl: string;
}

export interface BuiltEmail {
  subject: string;
  html: string;
  text: string;
}

function dashboardUrl(links: EmailLinks): string {
  return `${links.appUrl}/dashboard`;
}

function settingsUrl(links: EmailLinks): string {
  return `${links.appUrl}/settings`;
}

export function buildWelcomeEmail(input: {
  name: string | null;
  categories: string[];
  links: EmailLinks;
}): BuiltEmail {
  const name = firstName(input.name);
  const categoryText =
    input.categories.length > 0
      ? `You'll get ${input.categories.join(", ")}.`
      : "You can pick exactly what you want in settings.";

  const html = renderEmailLayout({
    title: "You're subscribed to CodeTurtle updates",
    preheader: "Review alerts, product news, and account updates - on your terms.",
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading(`You're all set, ${name}`),
      paragraph("Thanks for opting in. We'll keep it useful and infrequent - no daily noise."),
      callout(categoryText, "success"),
      paragraph("You can change your mind any time from the preferences page or the unsubscribe link at the bottom of every email."),
      buttonRow([
        { href: dashboardUrl(input.links), label: "Open dashboard" },
        { href: settingsUrl(input.links), label: "Email settings", variant: "secondary" },
      ]),
    ].join(""),
  });

  return {
    subject: "You're subscribed to CodeTurtle updates",
    html,
    text: renderPlainText([
      `You're all set, ${name}.`,
      "Thanks for opting in. We'll keep it useful and infrequent.",
      categoryText,
      "Manage preferences: " + input.links.preferencesUrl,
      "Unsubscribe: " + input.links.unsubscribeUrl,
    ]),
  };
}

export function buildReviewDigestEmail(input: {
  name: string | null;
  items: ReviewDigestItem[];
  totalCount: number;
  links: EmailLinks;
}): BuiltEmail {
  const name = firstName(input.name);
  const shown = input.items.slice(0, 6);
  const completed = input.items.filter((item) => item.status === "completed").length;
  const failed = input.items.length - completed;
  const critical = input.items.reduce((sum, item) => sum + item.criticalCount, 0);
  const scored = input.items.filter((item) => typeof item.score === "number");
  const average =
    scored.length > 0
      ? Math.round((scored.reduce((sum, item) => sum + (item.score ?? 0), 0) / scored.length) * 10) / 10
      : null;

  const rows = shown
    .map((item) =>
      reviewRow({
        repoLabel: `${item.owner}/${item.repo} #${item.prNumber}`,
        title: item.prTitle || `Pull request #${item.prNumber}`,
        url: item.prUrl,
        score: item.score,
        issueLabel:
          item.criticalCount > 0
            ? `${item.issueCount} issue${item.issueCount === 1 ? "" : "s"} · ${item.criticalCount} critical`
            : `${item.issueCount} issue${item.issueCount === 1 ? "" : "s"}`,
        tone: item.criticalCount > 0 ? "danger" : item.issueCount > 0 ? "warning" : "success",
      }),
    )
    .join("");

  const tone: CalloutTone = critical > 0 ? "danger" : failed > 0 ? "warning" : "success";
  const headline =
    critical > 0
      ? `${critical} critical finding${critical === 1 ? "" : "s"} need your attention`
      : completed > 0
        ? "Your reviews are ready"
        : "Review status update";

  const extra =
    input.totalCount > shown.length
      ? `<p style="margin:0 0 16px;font-size:13px;color:#5b6b66;">...and ${input.totalCount - shown.length} more on the dashboard.</p>`
      : "";

  const html = renderEmailLayout({
    title: headline,
    preheader:
      critical > 0
        ? `${critical} critical issue${critical === 1 ? "" : "s"} across ${input.totalCount} PR${input.totalCount === 1 ? "" : "s"}.`
        : `${input.totalCount} PR${input.totalCount === 1 ? "" : "s"} reviewed in the last day.`,
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading(headline),
      paragraph(`Hi ${name}, here's what CodeTurtle found on your pull requests.`),
      statRow([
        { label: "PRs", value: String(input.totalCount) },
        { label: "Avg score", value: average === null ? "-" : `${average}/10` },
        { label: "Critical", value: String(critical) },
      ]),
      callout(
        critical > 0
          ? "Critical findings can ship bugs or vulnerabilities. Open the PR to see the exact lines."
          : "No critical findings. Open a PR to read the full review.",
        tone,
      ),
      subheading("Latest reviews"),
      rows,
      extra,
      button(dashboardUrl(input.links), "See all reviews"),
      divider(),
      rawParagraph(
        `<span style="font-size:12px;color:#5b6b66;">Want fewer emails? Switch review updates to a weekly digest in <a href="${escapeHtml(input.links.preferencesUrl)}" style="color:#0f766e;">email preferences</a>.</span>`,
      ),
    ].join(""),
  });

  const text = renderPlainText([
    headline,
    `Hi ${name}, here's what CodeTurtle found on your pull requests.`,
    `PRs: ${input.totalCount} · Average score: ${average === null ? "-" : `${average}/10`} · Critical: ${critical}`,
    ...shown.map(
      (item) =>
        `${item.owner}/${item.repo} #${item.prNumber} - ${item.prTitle || "Pull request"} - ${item.score === null ? "-" : `${item.score}/10`} - ${item.issueCount} issues${item.criticalCount > 0 ? ` (${item.criticalCount} critical)` : ""}\n${item.prUrl || ""}`,
    ),
    "See all reviews: " + dashboardUrl(input.links),
    "Manage preferences: " + input.links.preferencesUrl,
    "Unsubscribe: " + input.links.unsubscribeUrl,
  ]);

  return {
    subject:
      critical > 0
        ? `${critical} critical finding${critical === 1 ? "" : "s"} in your latest reviews`
        : `Your CodeTurtle review digest (${input.totalCount} PR${input.totalCount === 1 ? "" : "s"})`,
    html,
    text,
  };
}

export function buildReviewAlertEmail(input: {
  name: string | null;
  item: ReviewDigestItem;
  links: EmailLinks;
}): BuiltEmail {
  const name = firstName(input.name);
  const label = `${input.item.owner}/${input.item.repo} #${input.item.prNumber}`;
  const title = input.item.prTitle || `Pull request #${input.item.prNumber}`;
  const subject =
    input.item.criticalCount > 0
      ? `Critical issues in ${label}`
      : `Review needs attention: ${label}`;

  const html = renderEmailLayout({
    title: subject,
    preheader: `${title} scored ${input.item.score === null ? "-" : `${input.item.score}/10`}.`,
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading(subject),
      paragraph(`Hi ${name}, CodeTurtle just finished a review that needs a look before merge.`),
      reviewRow({
        repoLabel: label,
        title,
        url: input.item.prUrl,
        score: input.item.score,
        issueLabel: `${input.item.issueCount} issue${input.item.issueCount === 1 ? "" : "s"} · ${input.item.criticalCount} critical`,
        tone: input.item.criticalCount > 0 ? "danger" : "warning",
      }),
      button(input.item.prUrl || dashboardUrl(input.links), "Open the pull request"),
      callout(
        "This is a one-off alert because the review found critical or blocking issues. You can turn review alerts off in email preferences.",
        "warning",
      ),
    ].join(""),
  });

  return {
    subject,
    html,
    text: renderPlainText([
      subject,
      `Hi ${name}, CodeTurtle just finished a review that needs a look before merge.`,
      `${label} - ${title}`,
      `Score: ${input.item.score === null ? "-" : `${input.item.score}/10`} · ${input.item.issueCount} issues · ${input.item.criticalCount} critical`,
      input.item.prUrl || dashboardUrl(input.links),
      "Manage preferences: " + input.links.preferencesUrl,
      "Unsubscribe: " + input.links.unsubscribeUrl,
    ]),
  };
}

export function buildUsageWarningEmail(input: {
  name: string | null;
  planName: string;
  used: number;
  limit: number;
  percent: number;
  resetDate: string | null;
  links: EmailLinks;
}): BuiltEmail {
  const name = firstName(input.name);
  const remaining = Math.max(0, input.limit - input.used);
  const exhausted = remaining === 0;
  const subject = exhausted
    ? "You've used all your CodeTurtle reviews this month"
    : `You've used ${input.percent}% of your CodeTurtle reviews`;

  const html = renderEmailLayout({
    title: subject,
    preheader: exhausted
      ? "Upgrade or wait for your monthly reset to keep reviewing PRs."
      : `${remaining} review${remaining === 1 ? "" : "s"} left on the ${input.planName} plan.`,
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading(subject),
      paragraph(`Hi ${name}, a quick heads-up about your ${input.planName} plan.`),
      statRow([
        { label: "Used", value: `${input.used}` },
        { label: "Limit", value: `${input.limit}` },
        { label: "Left", value: `${remaining}` },
      ]),
      callout(
        exhausted
          ? "New reviews are paused until your allowance resets. You can also add your own API key on a paid plan for unlimited managed volume."
          : `You have ${remaining} review${remaining === 1 ? "" : "s"} left${input.resetDate ? ` before ${input.resetDate}` : " this period"}.`,
        exhausted ? "danger" : "warning",
      ),
      button(`${input.links.appUrl}/billing`, exhausted ? "See plans" : "View usage"),
      paragraph("Review alerts are separate from this billing notice - you can turn them off any time."),
    ].join(""),
  });

  return {
    subject,
    html,
    text: renderPlainText([
      subject,
      `Hi ${name}, you've used ${input.used} of ${input.limit} reviews on the ${input.planName} plan (${remaining} left).`,
      exhausted
        ? "New reviews are paused until your allowance resets."
        : "You can keep reviewing PRs until you hit the limit.",
      `${input.links.appUrl}/billing`,
      "Manage preferences: " + input.links.preferencesUrl,
      "Unsubscribe: " + input.links.unsubscribeUrl,
    ]),
  };
}

export function buildReEngagementEmail(input: {
  name: string | null;
  stage: number;
  repositories: string[];
  lastReviewLabel: string | null;
  links: EmailLinks;
}): BuiltEmail {
  const name = firstName(input.name);
  const repoList = input.repositories.slice(0, 5);

  if (input.stage >= 3) {
    const subject = "Should we stop emailing you?";
    const html = renderEmailLayout({
      title: subject,
      preheader: "No hard feelings - one click and we'll go quiet.",
      preferencesUrl: input.links.preferencesUrl,
      unsubscribeUrl: input.links.unsubscribeUrl,
      content: [
        heading(subject),
        paragraph(`Hi ${name}, we haven't seen a review from you in a while.`),
        paragraph("We'd rather send nothing than clutter your inbox. If CodeTurtle isn't useful right now, pause these nudges - your account and reviews stay exactly where they are."),
        buttonRow([
          { href: input.links.preferencesUrl, label: "Pause re-engagement emails" },
          { href: input.links.unsubscribeUrl, label: "Unsubscribe from everything", variant: "secondary" },
        ]),
        callout("If you still want product news but not nudges, turn off just re-engagement in preferences.", "info"),
      ].join(""),
    });
    return {
      subject,
      html,
      text: renderPlainText([
        subject,
        `Hi ${name}, we haven't seen a review from you in a while.`,
        "If CodeTurtle isn't useful right now, pause these nudges: " + input.links.preferencesUrl,
        "Unsubscribe from everything: " + input.links.unsubscribeUrl,
      ]),
    };
  }

  if (input.stage === 2) {
    const subject = "Since your last review: diagrams, fix PRs, and grounded Q&A";
    const html = renderEmailLayout({
      title: subject,
      preheader: "A few new ways to get more out of CodeTurtle.",
      preferencesUrl: input.links.preferencesUrl,
      unsubscribeUrl: input.links.unsubscribeUrl,
      content: [
        heading("A few new ways to get more out of CodeTurtle"),
        paragraph(`Hi ${name}, here's what you can do from any pull request now.`),
        bulletList([
          "Ask a grounded question in a PR comment - answers cite the changed lines.",
          "Generate a Mermaid architecture diagram of the changes.",
          "Turn review suggestions into a fix PR with one command.",
          "Get a summary or the issue list without leaving the PR.",
        ]),
        button(input.lastReviewLabel ? `${input.links.appUrl}/reviews` : dashboardUrl(input.links), "Try it on a PR"),
        divider(),
        paragraph("Prefer a clean inbox? You can pause these reminders without touching review alerts."),
      ].join(""),
    });
    return {
      subject,
      html,
      text: renderPlainText([
        subject,
        `Hi ${name}, here's what you can do from any pull request now.`,
        "- Ask a grounded question in a PR comment",
        "- Generate a Mermaid architecture diagram",
        "- Turn suggestions into a fix PR",
        "- Get a summary or issue list on demand",
        dashboardUrl(input.links),
        "Manage preferences: " + input.links.preferencesUrl,
        "Unsubscribe: " + input.links.unsubscribeUrl,
      ]),
    };
  }

  const subject =
    repoList.length > 0
      ? `${repoList[0]} is ready for another review`
      : "Your next review is one PR away";
  const html = renderEmailLayout({
    title: subject,
    preheader: input.lastReviewLabel
      ? `Last review: ${input.lastReviewLabel}. Open a PR when you're ready.`
      : "Connect a repository and get your first review.",
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading(subject),
      paragraph(`Hi ${name}, it's been a little while since your last CodeTurtle review.`),
      input.lastReviewLabel
        ? paragraph(`Last review: ${input.lastReviewLabel}.`)
        : paragraph("You haven't run a review yet - it takes one PR to see what it catches."),
      repoList.length > 0
        ? `${subheading("Connected repositories")}${bulletList(repoList)}`
        : "",
      button(dashboardUrl(input.links), repoList.length > 0 ? "Open dashboard" : "Connect a repository"),
      callout("This is a gentle nudge, not a nag. You can turn off re-engagement emails and keep review alerts on.", "info"),
    ].join(""),
  });

  return {
    subject,
    html,
    text: renderPlainText([
      subject,
      `Hi ${name}, it's been a little while since your last CodeTurtle review.`,
      input.lastReviewLabel ? `Last review: ${input.lastReviewLabel}.` : "",
      repoList.length > 0 ? `Repositories: ${repoList.join(", ")}` : "",
      dashboardUrl(input.links),
      "Manage preferences: " + input.links.preferencesUrl,
      "Unsubscribe: " + input.links.unsubscribeUrl,
    ]),
  };
}

export function buildTestEmail(input: { name: string | null; links: EmailLinks }): BuiltEmail {
  const name = firstName(input.name);
  const html = renderEmailLayout({
    title: "Your CodeTurtle email test",
    preheader: "If you can read this, email delivery is working.",
    preferencesUrl: input.links.preferencesUrl,
    unsubscribeUrl: input.links.unsubscribeUrl,
    content: [
      heading("Email delivery is working"),
      paragraph(`Hi ${name}, this is a test from your CodeTurtle email settings.`),
      callout("If you got this, review alerts and updates will reach you at this address.", "success"),
      paragraph("Anything look wrong? Reply to this email and we'll take a look."),
      button(settingsUrl(input.links), "Back to settings"),
    ].join(""),
  });
  return {
    subject: "Your CodeTurtle email test",
    html,
    text: renderPlainText([
      "Email delivery is working",
      `Hi ${name}, this is a test from your CodeTurtle email settings.`,
      "If you got this, review alerts and updates will reach you at this address.",
      "Manage preferences: " + input.links.preferencesUrl,
      "Unsubscribe: " + input.links.unsubscribeUrl,
    ]),
  };
}
