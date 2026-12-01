import { api, type Settings } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CATEGORY_NAMES } from '@/lib/categories';
import { timeAgo } from '@/lib/time';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, X } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="space-y-3 border-y bg-card p-4 sm:mx-4 sm:rounded-lg sm:border"
    >
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** The model, its confidence threshold and retention; a form that saves only what changed. */
function SettingsForm({ settings }: { settings: Settings }) {
  const queryClient = useQueryClient();
  const [model, setModel] = useState(settings.model);
  const [threshold, setThreshold] = useState(String(settings.confidenceThreshold));
  const [months, setMonths] = useState(String(settings.retentionMonths));

  const save = useMutation({
    mutationFn: api.saveSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(['settings'], saved);
      void queryClient.invalidateQueries({ queryKey: ['inbox'] });
      toast('Settings saved');
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const changes: Parameters<typeof api.saveSettings>[0] = {};
    if (model.trim() !== settings.model) changes.model = model.trim();
    if (Number(threshold) !== settings.confidenceThreshold)
      changes.confidenceThreshold = Number(threshold);
    if (Number(months) !== settings.retentionMonths) changes.retentionMonths = Number(months);
    if (Object.keys(changes).length > 0) save.mutate(changes);
  }

  const status = settings.modelStatus;
  return (
    <form onSubmit={submit} className="space-y-4">
      <Section title="Local model">
        <p className="text-sm text-muted-foreground">
          Sorts new mail on the Mac running Email Triage. Email text never leaves that Mac.
        </p>
        <p role="status" className="text-sm">
          {status.problem ? (
            <span className="text-warning">{status.problem.message}</span>
          ) : status.ready ? (
            <>
              Ready: {status.ready}
              {status.checkedAt && (
                <span className="text-muted-foreground">
                  {' '}
                  · checked {timeAgo(status.checkedAt)}
                </span>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">Not checked yet.</span>
          )}
        </p>
        <div className="space-y-1">
          <Label htmlFor="model">Ollama model</Label>
          <Input
            id="model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <p className="text-xs text-muted-foreground">
            Download it on the Mac first, such as <code>ollama pull {model || 'qwen3.6:35b'}</code>.
            A new model sorts new mail; mail already sorted stays as it is.
          </p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="threshold">Confidence needed</Label>
          <Input
            id="threshold"
            type="number"
            inputMode="decimal"
            min={0.5}
            max={0.95}
            step={0.05}
            value={threshold}
            onChange={(event) => setThreshold(event.target.value)}
            className="w-28"
          />
          <p className="text-xs text-muted-foreground">
            From 0.5 to 0.95. When the model is less sure than this, mail stays in Unsorted with its
            guess, or keeps its rule category.
          </p>
        </div>
      </Section>

      <Section title="Keeping old mail">
        <div className="space-y-1">
          <Label htmlFor="retention">Clear summaries after (months)</Label>
          <Input
            id="retention"
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            step={1}
            value={months}
            onChange={(event) => setMonths(event.target.value)}
            className="w-28"
          />
          <p className="text-xs text-muted-foreground">
            The summary and preview of archived mail are cleared this long after it leaves the
            inbox. Senders, subjects and categories stay.
          </p>
        </div>
      </Section>

      <div className="flex items-center gap-3 px-4">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save settings'}
        </Button>
        {save.isError && (
          <p role="alert" className="text-sm text-negative">
            {save.error.message}
          </p>
        )}
      </div>
    </form>
  );
}

/** What the app learned from moves by hand, each removable. */
function Learned() {
  const queryClient = useQueryClient();
  const learned = useQuery({ queryKey: ['learned'], queryFn: api.learned });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['learned'] });
    void queryClient.invalidateQueries({ queryKey: ['inbox'] });
  };
  const removeRule = useMutation({
    mutationFn: api.removeSenderRule,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  const removeExample = useMutation({
    mutationFn: api.removeExample,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });

  const data = learned.data;
  return (
    <>
      <Section title="Sender rules">
        {data && data.senderRules.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None yet. After you move an email, choose “Always for” to add one.
          </p>
        )}
        <ul className="divide-y">
          {data?.senderRules.map((rule) => (
            <li key={rule.match} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {rule.match} → {CATEGORY_NAMES[rule.category]}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove the rule for ${rule.match}`}
                onClick={() => removeRule.mutate(rule.match)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Examples for the model">
        {data && data.examples.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None yet. After you move an email, choose “Learn from this email.” Examples keep the
            sender, subject and preview, never the whole email.
          </p>
        )}
        <ul className="divide-y">
          {data?.examples.map((example) => (
            <li key={example.id} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{example.subject || '(no subject)'}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {example.fromName || example.fromAddress} → {CATEGORY_NAMES[example.category]}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove the example “${example.subject || '(no subject)'}”`}
                onClick={() => removeExample.mutate(example.id)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

export function SettingsPage() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: api.settings });
  return (
    <main className="flex-1 space-y-4 pb-16">
      <div className="flex items-center gap-2 border-b bg-card px-2 py-1.5">
        <Button variant="ghost" size="icon-sm" asChild>
          <Link to="/" aria-label="Back to inbox">
            <ArrowLeft />
          </Link>
        </Button>
        <h1 className="font-semibold">Settings</h1>
      </div>
      {settings.isError && (
        <p role="alert" className="px-4 text-negative">
          {settings.error.message}
        </p>
      )}
      {settings.data && <SettingsForm settings={settings.data} />}
      <Learned />
    </main>
  );
}
