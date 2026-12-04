import type { MessageSummary } from '@/api';

/**
 * What an email is about, under its subject in a list. The model's summary is short (one
 * sentence, at most 200 characters), so it's shown whole. Gmail's snippet, shown until the model
 * has read the email, is cut to two lines.
 */
export function MessagePreview({
  message,
}: {
  message: Pick<MessageSummary, 'summary' | 'snippet'>;
}) {
  return message.summary ? (
    <div className="text-sm break-words text-muted-foreground">{message.summary}</div>
  ) : (
    <div className="line-clamp-2 text-sm break-words text-muted-foreground">{message.snippet}</div>
  );
}
