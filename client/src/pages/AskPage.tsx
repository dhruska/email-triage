import { api, type Question } from '@/api';
import { Button } from '@/components/ui/button';
import { stepLabel } from '@/lib/ask';
import { shortTime, timeAgo } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Mail, RefreshCw, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';

/** The longest question the server takes. Matches server/src/ask/store.ts. */
const QUESTION_MAX = 500;

const card = 'overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border';

/**
 * The Ask tab: a question about your mail goes to the worker, which answers it with the local
 * model, searching Gmail and reading emails. Progress shows while it works; the answer links to
 * the emails it came from. Questions and answers are kept for 6 months.
 */
export function AskPage() {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [params] = useSearchParams();
  const opened = Number(params.get('q')) || null;

  const questions = useQuery({
    queryKey: ['questions'],
    queryFn: api.questions,
    // Checks every two seconds while the worker is on a question, and not otherwise.
    refetchInterval: (query) =>
      query.state.data?.questions.some((q) => q.status === 'queued' || q.status === 'working')
        ? 2000
        : false,
  });
  const list = questions.data?.questions ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['questions'] });

  const ask = useMutation({
    mutationFn: api.ask,
    onSuccess: ({ question }) => {
      setText('');
      queryClient.setQueryData<{ questions: Question[] }>(['questions'], (data) => ({
        questions: [question, ...(data?.questions ?? []).filter((q) => q.id !== question.id)],
      }));
    },
    onError: (error) => toast.error(error.message),
  });
  const remove = useMutation({
    mutationFn: api.removeQuestion,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  const clear = useMutation({
    mutationFn: api.clearQuestions,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });

  const submit = () => {
    const question = text.trim();
    if (question && !ask.isPending) ask.mutate(question);
  };

  return (
    <main className="flex-1 space-y-4 pt-4 pb-16">
      <div className="px-4">
        <h1 className="text-lg font-semibold">Ask</h1>
      </div>
      <form
        className="space-y-2 px-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="question" className="sr-only">
          Your question about your mail
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="question"
            rows={2}
            maxLength={QUESTION_MAX}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter asks; Shift+Enter starts a new line.
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="When does my car registration expire?"
            className="min-h-10 w-full min-w-0 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
          />
          <Button type="submit" disabled={!text.trim() || ask.isPending}>
            <Send /> Ask
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The local model on your Mac searches all your mail, archived too, and answers in a minute
          or two. Nothing leaves your Mac except searches to Gmail.
        </p>
      </form>

      {questions.isError && (
        <p role="alert" className="px-4 text-sm text-negative">
          {questions.error.message}
        </p>
      )}

      {list.length > 0 && (
        <section aria-label="Your questions" className="space-y-2">
          <ol className={cn(card, 'divide-y')}>
            {list.map((question) => (
              <QuestionItem
                key={question.id}
                question={question}
                highlighted={question.id === opened}
                onRemove={() => remove.mutate(question.id)}
                onAskAgain={() => ask.mutate(question.question)}
              />
            ))}
          </ol>
          <div className="flex items-center justify-between gap-3 px-4">
            <p className="text-xs text-muted-foreground">Kept for 6 months.</p>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (window.confirm('Remove all your questions and answers?')) clear.mutate();
              }}
            >
              Clear all
            </Button>
          </div>
        </section>
      )}
    </main>
  );
}

function QuestionItem({
  question,
  highlighted,
  onRemove,
  onAskAgain,
}: {
  question: Question;
  highlighted: boolean;
  onRemove: () => void;
  onAskAgain: () => void;
}) {
  const item = useRef<HTMLLIElement>(null);
  const waiting = question.status === 'queued' || question.status === 'working';

  // Opened from a notification: scroll to the answer.
  useEffect(() => {
    if (highlighted) item.current?.scrollIntoView({ block: 'start' });
  }, [highlighted]);

  return (
    <li
      ref={item}
      aria-label={question.question}
      className={cn('space-y-2 px-4 py-3', highlighted && 'bg-accent/40')}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium break-words">{question.question}</p>
        <span className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
          {timeAgo(question.createdAt)}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Remove question"
          title="Remove question"
          onClick={onRemove}
        >
          <X />
        </Button>
      </div>

      {waiting && (
        <div aria-live="polite" className="space-y-1 text-sm text-muted-foreground">
          {question.steps.map((step, index) => (
            <p key={index}>{stepLabel(step)}</p>
          ))}
          <p className="flex items-center gap-2">
            <RefreshCw className="size-3.5 animate-spin" />
            {question.status === 'queued' ? 'Waiting to start…' : 'Working…'}
          </p>
        </div>
      )}

      {question.status === 'answered' && (
        <>
          <p
            className={cn(
              'text-sm whitespace-pre-line',
              question.found === false && 'text-muted-foreground',
            )}
          >
            {question.answer}
          </p>
          {question.sources.length > 0 && (
            <ul aria-label="From these emails" className="space-y-1">
              {question.sources.map((source) => (
                <li key={source.id}>
                  <Link
                    to={`/m/${encodeURIComponent(source.id)}`}
                    className="flex min-w-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm hover:bg-muted"
                  >
                    <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{source.fromName || source.fromAddress}</span>{' '}
                      <span className="text-muted-foreground">
                        · {source.subject || '(no subject)'}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {shortTime(source.receivedAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {question.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="flex flex-1 items-start gap-2 text-sm text-negative">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {question.problem ?? 'This question couldn’t be answered.'}
          </p>
          <Button variant="outline" size="sm" onClick={onAskAgain}>
            Ask again
          </Button>
        </div>
      )}
    </li>
  );
}
