import { api, type Inbox } from '@/api';
import { MoveToSelect } from '@/components/MoveToSelect';
import { Button } from '@/components/ui/button';
import { sortedBecause } from '@/lib/categories';
import { EMAIL_FRAME_SANDBOX, emailDocument, hasRemoteImages } from '@/lib/emailFrame';
import { useArchive } from '@/lib/useArchive';
import { useSetCategory } from '@/lib/useSetCategory';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowLeft, ImageOff, Paperclip } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

/** One email, fetched live from Gmail. Opening it marks it read there. */
export function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Back to the digest or inbox it was opened from; to the inbox when opened from a link.
  const goBack = () => (location.key === 'default' ? navigate('/inbox') : navigate(-1));
  const queryClient = useQueryClient();
  const [loadImages, setLoadImages] = useState(false);
  const archive = useArchive();
  const setCategory = useSetCategory();

  const message = useQuery({
    queryKey: ['message', id],
    queryFn: () => api.message(id),
    // Email content stays only while it's on screen.
    gcTime: 0,
    staleTime: Infinity,
  });
  // The inbox list knows the category; load it if the email was opened from the digest.
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: api.inbox });
  const summary = inbox.data?.messages.find((m) => m.id === id);

  // Opening it marked it read in Gmail; show that in the inbox too.
  useEffect(() => {
    if (!message.isSuccess) return;
    queryClient.setQueryData<Inbox>(
      ['inbox'],
      (inbox) =>
        inbox && {
          ...inbox,
          messages: inbox.messages.map((m) => (m.id === id ? { ...m, unread: false } : m)),
        },
    );
  }, [message.isSuccess, id, queryClient]);

  const data = message.data;
  const remoteImages = data?.html ? hasRemoteImages(data.html) : false;

  return (
    <main className="flex flex-1 flex-col">
      <div className="flex items-center gap-2 border-b bg-card px-2 py-1.5">
        <Button variant="ghost" size="icon-sm" aria-label="Back" title="Back" onClick={goBack}>
          <ArrowLeft />
        </Button>
        {summary && (
          <MoveToSelect
            className="ml-auto"
            label="Category"
            value={summary.category}
            onChange={(category) => setCategory.mutate({ ids: [id], category })}
          />
        )}
        <Button
          variant="outline"
          size="sm"
          className={summary ? '' : 'ml-auto'}
          onClick={() => {
            archive.mutate([id]);
            goBack();
          }}
        >
          <Archive /> Archive
        </Button>
      </div>

      {message.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {message.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {message.error.message}
        </p>
      )}

      {data && (
        <>
          <header className="space-y-1 border-b bg-card px-4 py-3">
            <h1 className="text-lg font-semibold leading-snug">{data.subject || '(no subject)'}</h1>
            <p className="text-sm">
              <span className="font-medium">{data.fromName || data.fromAddress}</span>{' '}
              {data.fromName && (
                <span className="text-muted-foreground">&lt;{data.fromAddress}&gt;</span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {new Date(data.receivedAt).toLocaleString('en-US', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
              {summary && (
                <>
                  {' '}
                  · {sortedBecause(summary.categoryRule, summary.categorySetBy, summary.confidence)}
                </>
              )}
            </p>
            {data.attachments.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                <Paperclip className="size-3.5" />
                {data.attachments.map((file) => (
                  <span key={file.filename}>{file.filename}</span>
                ))}
                <span>Open in Gmail to download attachments.</span>
              </p>
            )}
          </header>

          {(remoteImages || data.hasEmbeddedImages) && !loadImages && (
            <div className="flex items-center gap-2 border-b bg-muted px-4 py-2 text-sm text-muted-foreground">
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

          {data.html !== null ? (
            <iframe
              // A fresh frame when images are allowed, rather than navigating the old one.
              key={loadImages ? 'with-images' : 'without-images'}
              title="Email"
              sandbox={EMAIL_FRAME_SANDBOX}
              srcDoc={emailDocument(data.html, loadImages)}
              referrerPolicy="no-referrer"
              className="min-h-[60svh] w-full flex-1 bg-white"
            />
          ) : (
            <pre className="flex-1 px-4 py-3 font-sans text-[15px] leading-relaxed break-words whitespace-pre-wrap">
              {data.text ?? ''}
            </pre>
          )}
        </>
      )}
    </main>
  );
}
