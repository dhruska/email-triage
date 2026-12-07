import { api, type Inbox, type ThreadEmail } from '@/api';
import { MoveToSelect } from '@/components/MoveToSelect';
import { Button } from '@/components/ui/button';
import { sortedBecause } from '@/lib/categories';
import { EMAIL_FRAME_SANDBOX, emailDocument, hasRemoteImages } from '@/lib/emailFrame';
import { shortTime } from '@/lib/time';
import { appleMailLink, isAppleDevice } from '@/lib/appleMail';
import { useArchive } from '@/lib/useArchive';
import { useSetCategory } from '@/lib/useSetCategory';
import { cn } from '@/lib/utils';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, ImageOff, Mail, Paperclip } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

/**
 * A conversation, fetched live from Gmail: every email in the thread, oldest first, including
 * your replies. The email it was opened from, unread ones and the newest start open; the rest are
 * one line each until tapped. Opening it marks the conversation read there.
 */
export function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Back to Today or the inbox it was opened from; to the inbox when opened from a link.
  const goBack = () => (location.key === 'default' ? navigate('/inbox') : navigate(-1));
  const queryClient = useQueryClient();
  const archive = useArchive();
  const setCategory = useSetCategory();

  const thread = useQuery({
    queryKey: ['thread', id],
    queryFn: () => api.thread(id),
    // Email content stays only while it's on screen.
    gcTime: 0,
    staleTime: Infinity,
  });
  // The inbox list knows the category; load it if the email was opened from Today.
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: api.inbox });
  const summary = inbox.data?.messages.find((m) => m.id === id);

  // Opening it marked the conversation read in Gmail; show that in the inbox too.
  const threadId = thread.data?.threadId;
  useEffect(() => {
    if (!threadId) return;
    queryClient.setQueryData<Inbox>(
      ['inbox'],
      (inbox) =>
        inbox && {
          ...inbox,
          messages: inbox.messages.map((m) =>
            m.threadId === threadId ? { ...m, unread: false } : m,
          ),
        },
    );
  }, [threadId, queryClient]);

  const emails = thread.data?.emails ?? [];
  // Archiving covers the conversation's emails in the inbox; before it loads, the one opened.
  const inboxIds = thread.data ? emails.filter((e) => e.inInbox).map((e) => e.id) : [id];
  const subject = emails[0]?.subject || summary?.subject || '';
  // The email that was opened, in Apple Mail, on Apple devices.
  const openedId = emails.find((email) => email.id === id)?.messageId;
  const mailLink = openedId && isAppleDevice() ? appleMailLink(openedId) : null;

  return (
    <main className="flex flex-1 flex-col">
      <div className="flex items-center gap-2 border-b bg-card px-2 py-1.5">
        <Button variant="ghost" size="icon-sm" aria-label="Back" title="Back" onClick={goBack}>
          <ArrowLeft />
        </Button>
        {mailLink && (
          <Button variant="ghost" size="sm" className="ml-auto" asChild>
            <a href={mailLink} title="Open this email in Apple Mail">
              <Mail /> <span className="max-sm:sr-only">Open in</span> Mail
            </a>
          </Button>
        )}
        {summary && (
          <MoveToSelect
            className={cn('min-w-0 flex-1 sm:flex-none', !mailLink && 'ml-auto')}
            label="Category"
            value={summary.category}
            onChange={(category) => setCategory.mutate({ ids: [id], category })}
          />
        )}
        <Button
          variant="outline"
          size="sm"
          className={summary || mailLink ? '' : 'ml-auto'}
          disabled={inboxIds.length === 0}
          onClick={() => {
            archive.mutate(inboxIds);
            goBack();
          }}
        >
          <Archive /> <span className="max-sm:sr-only">Archive</span>
        </Button>
      </div>

      {thread.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {thread.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {thread.error.message}
        </p>
      )}

      {thread.data && (
        <>
          <header className="space-y-1 border-b bg-card px-4 py-3">
            <h1 className="text-lg font-semibold leading-snug">{subject || '(no subject)'}</h1>
            <p className="text-xs text-muted-foreground">
              {emails.length > 1 && `${emails.length} emails · `}
              {summary
                ? sortedBecause(summary.categoryRule, summary.categorySetBy, summary.confidence)
                : !inboxIds.length && 'Not in the inbox'}
            </p>
          </header>
          <ol aria-label="Emails in this conversation" className="flex flex-1 flex-col">
            {emails.map((email, index) => (
              <EmailItem
                key={email.id}
                email={email}
                opened={email.id === id}
                startOpen={email.id === id || email.unread || index === emails.length - 1}
                only={emails.length === 1}
              />
            ))}
          </ol>
        </>
      )}
    </main>
  );
}

function EmailItem({
  email,
  opened,
  startOpen,
  only,
}: {
  email: ThreadEmail;
  /** The email the conversation was opened from, scrolled to. */
  opened: boolean;
  startOpen: boolean;
  /** The conversation's only email, which can't be closed. */
  only: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [loadImages, setLoadImages] = useState(false);
  const item = useRef<HTMLLIElement>(null);
  const remoteImages = email.html ? hasRemoteImages(email.html) : false;
  const from = email.sent ? 'You' : email.fromName || email.fromAddress;

  useEffect(() => {
    if (opened && !only) item.current?.scrollIntoView({ block: 'start' });
  }, [opened, only]);

  const heading = (
    <div className="flex items-baseline gap-2">
      <span className="truncate font-medium">{from}</span>
      {open && !email.sent && email.fromName && (
        <span className="truncate text-sm text-muted-foreground">&lt;{email.fromAddress}&gt;</span>
      )}
      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
        {open
          ? new Date(email.receivedAt).toLocaleString('en-US', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          : shortTime(email.receivedAt)}
      </span>
    </div>
  );

  return (
    <li
      ref={item}
      aria-label={`${from}, ${shortTime(email.receivedAt)}`}
      className={cn('flex flex-col border-b', open && 'flex-1')}
    >
      {only ? (
        <div className="bg-card px-4 py-3">{heading}</div>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          className="bg-card px-4 py-3 text-left hover:bg-muted"
          onClick={() => setOpen(!open)}
        >
          {heading}
          {!open && <p className="truncate text-sm text-muted-foreground">{email.snippet}</p>}
        </button>
      )}

      {open && (
        <>
          {email.attachments.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-3 bg-card px-4 pb-2 text-xs text-muted-foreground">
              <Paperclip className="size-3.5" />
              {email.attachments.map((file) => (
                <span key={file.filename}>{file.filename}</span>
              ))}
              <span>Open in Gmail to download attachments.</span>
            </p>
          )}

          {(remoteImages || email.hasEmbeddedImages) && !loadImages && (
            <div className="flex items-center gap-2 border-t bg-muted px-4 py-2 text-sm text-muted-foreground">
              <ImageOff className="size-4 shrink-0" />
              <span>
                {remoteImages
                  ? 'Images from the internet are blocked, so senders can’t tell you opened this.'
                  : 'Images inside this email aren’t shown yet.'}
              </span>
              {remoteImages && (
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto"
                  onClick={() => setLoadImages(true)}
                >
                  Load images
                </Button>
              )}
            </div>
          )}

          {email.html !== null ? (
            <iframe
              // A fresh frame when images are allowed, rather than navigating the old one.
              key={loadImages ? 'with-images' : 'without-images'}
              title={`Email from ${from}`}
              sandbox={EMAIL_FRAME_SANDBOX}
              srcDoc={emailDocument(email.html, loadImages)}
              referrerPolicy="no-referrer"
              className="min-h-[60svh] w-full flex-1 bg-white"
            />
          ) : (
            <pre className="flex-1 px-4 py-3 font-sans text-[15px] leading-relaxed break-words whitespace-pre-wrap">
              {email.text ?? ''}
            </pre>
          )}
        </>
      )}
    </li>
  );
}
