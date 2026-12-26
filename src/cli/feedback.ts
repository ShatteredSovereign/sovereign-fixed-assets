/**
 * Offline feedback draft builder (sfa feedback).
 * Builds a clean GitHub issue URL with zero telemetry or automatic network calls.
 */
import { ISSUES_URL, STAR_LINKS_FEEDBACK } from './star-links.ts';
import { TOOL_VERSION } from './update-notice.ts';

/** Structured GitHub issue draft returned by sfa feedback. */
export interface FeedbackDraft {
  readonly type: 'bug' | 'feature';
  readonly title: string;
  readonly summary: string;
  readonly issueUrl: string;
}

/** Construct a deterministic GitHub issue draft URL. */
export function buildFeedbackDraft(input: {
  readonly type?: string;
  readonly title?: string;
  readonly summary?: string;
}): FeedbackDraft {
  const type = input.type === 'feature' ? 'feature' : 'bug';
  const title = (input.title ?? '').trim() || (type === 'bug' ? 'Bug report' : 'Feature request');
  const summary = (input.summary ?? '').trim() || 'Describe your scenario here.';
  const body = `Version: ${TOOL_VERSION}\nNode: ${process.version}\n\n${summary}`;
  const params = new URLSearchParams({ title, body, labels: type === 'bug' ? 'bug' : 'enhancement' });
  return {
    type,
    title,
    summary,
    issueUrl: `${ISSUES_URL}/new?${params.toString()}`,
  };
}

/** Format human-readable feedback output. */
export function formatFeedbackText(draft: FeedbackDraft, includeStar: boolean): string {
  const lines = [
    `Feedback draft (${draft.type}): ${draft.title}`,
    `Open in browser: ${draft.issueUrl}`,
  ];
  if (includeStar) lines.push(STAR_LINKS_FEEDBACK);
  return lines.join('\n');
}
