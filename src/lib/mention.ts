/**
 * Mention trigger for PR comment commands.
 *
 * Default `codeturtle-dev`, NOT `@codeturtle`. Override per environment:
 *   CODETURTLE_MENTION=codeturtle-dev   (or @codeturtle-dev; leading @ ignored)
 *   CODETURTLE_MENTION=codeturtle       (production app, if desired)
 */
export const DEFAULT_MENTION_NAME = "codeturtle-dev";

export function getMentionName(): string {
  const raw = (process.env.CODETURTLE_MENTION || DEFAULT_MENTION_NAME).trim();
  return raw.replace(/^@/, "").trim() || DEFAULT_MENTION_NAME;
}

export function getMentionTag(): string {
  return `@${getMentionName()}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `@name` at start or after whitespace, bounded like PR comment mentions. */
export function hasMention(text: string, name: string = getMentionName()): boolean {
  const re = new RegExp(`(^|\\s)@${escapeRegExp(name)}(?=\\s|$|[.,!?;:()])`, "i");
  return re.test(text || "");
}

/** Remove every `@name` occurrence (used before feeding the comment to the model). */
export function stripMention(text: string, name: string = getMentionName()): string {
  const re = new RegExp(`@${escapeRegExp(name)}(?=\\s|$|[.,!?;:()])`, "gi");
  return (text || "").replace(re, "").trim();
}
