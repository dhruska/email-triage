import { api, type Settings } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DeviceNotifications } from '@/components/DeviceNotifications';
import { MoveToSelect } from '@/components/MoveToSelect';
import { CATEGORY_NAMES, type Category } from '@/lib/categories';
import { timeAgo } from '@/lib/time';
import { refreshMail } from '@/lib/useArchive';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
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

const ALERT_SWITCHES = [
  { key: 'alertVip', name: 'VIP senders', help: 'Any email from your VIP senders, below.' },
  {
    key: 'alertSecurity',
    name: 'Security',
    help: 'New sign-ins and password resets. Never verification codes you asked for.',
  },
  { key: 'alertBills', name: 'Bills due soon', help: 'Bills with a due date coming up.' },
  {
    key: 'alertPriority',
    name: 'Marked priority by the model',
    help: 'A real person with a deadline or a direct question.',
  },
  {
    key: 'alertRecruiter',
    name: 'Recruiter match',
    help: 'Recruiter outreach that meets your criteria, below. Off until you set some.',
  },
] as const;

const PUSH_SWITCHES = [
  { key: 'pushVip', name: 'VIP senders' },
  { key: 'pushSecurity', name: 'Security' },
  { key: 'pushBills', name: 'Bills due soon' },
  { key: 'pushPriority', name: 'Marked priority by the model' },
  { key: 'pushRecruiter', name: 'Recruiter match' },
] as const;

/** Digest times, alerts, the model and retention; a form that saves only what changed. */
function SettingsForm({ settings }: { settings: Settings }) {
  const queryClient = useQueryClient();
  const [model, setModel] = useState(settings.model);
  const [threshold, setThreshold] = useState(String(settings.confidenceThreshold));
  const [months, setMonths] = useState(String(settings.retentionMonths));
  const [morning, setMorning] = useState(settings.digestMorning);
  const [evening, setEvening] = useState(settings.digestEvening);
  const [alerts, setAlerts] = useState({
    alertVip: settings.alertVip,
    alertSecurity: settings.alertSecurity,
    alertBills: settings.alertBills,
    alertPriority: settings.alertPriority,
    alertRecruiter: settings.alertRecruiter,
  });
  const [minPay, setMinPay] = useState(settings.recruiterMinPay?.toString() ?? '');
  const [currency, setCurrency] = useState(settings.recruiterCurrency);
  const [places, setPlaces] = useState(settings.recruiterLocations);
  const [newPlace, setNewPlace] = useState('');
  const [remoteOk, setRemoteOk] = useState(settings.recruiterRemoteOk);
  const [pushKinds, setPushKinds] = useState({
    pushVip: settings.pushVip,
    pushSecurity: settings.pushSecurity,
    pushBills: settings.pushBills,
    pushPriority: settings.pushPriority,
    pushRecruiter: settings.pushRecruiter,
  });
  const [quiet, setQuiet] = useState(settings.quietHours);
  const [quietStart, setQuietStart] = useState(settings.quietStart);
  const [quietEnd, setQuietEnd] = useState(settings.quietEnd);

  function addPlace() {
    const place = newPlace.trim();
    if (place && !places.includes(place)) setPlaces([...places, place]);
    setNewPlace('');
  }
  const [billDays, setBillDays] = useState(String(settings.billDueDays));

  const save = useMutation({
    mutationFn: api.saveSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(['settings'], saved);
      refreshMail(queryClient);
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
    if (morning !== settings.digestMorning) changes.digestMorning = morning;
    if (evening !== settings.digestEvening) changes.digestEvening = evening;
    for (const key of Object.keys(alerts) as Array<keyof typeof alerts>) {
      if (alerts[key] !== settings[key]) changes[key] = alerts[key];
    }
    if (Number(billDays) !== settings.billDueDays) changes.billDueDays = Number(billDays);
    const pay = minPay.trim() === '' ? null : Number(minPay);
    if (pay !== settings.recruiterMinPay) changes.recruiterMinPay = pay;
    if (currency.trim().toUpperCase() !== settings.recruiterCurrency) {
      changes.recruiterCurrency = currency.trim().toUpperCase();
    }
    // A place typed but not yet added counts too.
    const allPlaces =
      newPlace.trim() && !places.includes(newPlace.trim()) ? [...places, newPlace.trim()] : places;
    if (allPlaces.join('\n') !== settings.recruiterLocations.join('\n')) {
      changes.recruiterLocations = allPlaces;
    }
    if (remoteOk !== settings.recruiterRemoteOk) changes.recruiterRemoteOk = remoteOk;
    for (const key of Object.keys(pushKinds) as Array<keyof typeof pushKinds>) {
      if (pushKinds[key] !== settings[key]) changes[key] = pushKinds[key];
    }
    if (quiet !== settings.quietHours) changes.quietHours = quiet;
    if (quietStart !== settings.quietStart) changes.quietStart = quietStart;
    if (quietEnd !== settings.quietEnd) changes.quietEnd = quietEnd;
    if (Object.keys(changes).length > 0) save.mutate(changes);
  }

  const status = settings.modelStatus;
  return (
    <form onSubmit={submit} className="space-y-4">
      <Section title="Digest">
        <p className="text-sm text-muted-foreground">
          The morning digest counts mail since the evening one, and the evening digest counts mail
          since the morning. Times are in the Mac’s time zone.
        </p>
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label htmlFor="digest-morning">Morning digest</Label>
            <Input
              id="digest-morning"
              type="time"
              step={60}
              required
              value={morning}
              onChange={(event) => setMorning(event.target.value)}
              className="w-36"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="digest-evening">Evening digest</Label>
            <Input
              id="digest-evening"
              type="time"
              step={60}
              required
              value={evening}
              onChange={(event) => setEvening(event.target.value)}
              className="w-36"
            />
          </div>
        </div>
      </Section>

      <Section title="Priority alerts">
        <p className="text-sm text-muted-foreground">
          Alerts appear at the top of the Digest until the email leaves the inbox or you dismiss
          them.
        </p>
        <div className="space-y-2.5">
          {ALERT_SWITCHES.map(({ key, name, help }) => (
            <label key={key} className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                checked={alerts[key]}
                onChange={(event) =>
                  setAlerts((current) => ({ ...current, [key]: event.target.checked }))
                }
              />
              <span>
                <span className="font-medium">{name}</span>
                <span className="block text-muted-foreground">{help}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="space-y-1">
          <Label htmlFor="bill-days">Days before a bill is due</Label>
          <Input
            id="bill-days"
            type="number"
            inputMode="numeric"
            min={1}
            max={14}
            step={1}
            value={billDays}
            onChange={(event) => setBillDays(event.target.value)}
            className="w-28"
          />
          <p className="text-xs text-muted-foreground">
            From 1 to 14. A bill alerts this many days ahead, until the end of its due date.
          </p>
        </div>
      </Section>

      <Section title="Notifications">
        <p className="text-sm text-muted-foreground">
          Priority alerts can reach your phone even when Email Triage is closed. They come through
          your device’s own push service, encrypted so only the device can read them, and say only
          why and who from, never the subject.
        </p>
        <DeviceNotifications />
        <div className="space-y-2.5">
          <p className="text-sm font-medium">Notify me about</p>
          {PUSH_SWITCHES.map(({ key, name }) => (
            <label key={key} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-[var(--primary)]"
                checked={pushKinds[key]}
                onChange={(event) =>
                  setPushKinds((current) => ({ ...current, [key]: event.target.checked }))
                }
              />
              {name}
            </label>
          ))}
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
            checked={quiet}
            onChange={(event) => setQuiet(event.target.checked)}
          />
          <span>
            <span className="font-medium">Quiet hours</span>
            <span className="block text-muted-foreground">
              Alerts wait, then arrive together when quiet hours end.
            </span>
          </span>
        </label>
        {quiet && (
          <div className="flex flex-wrap gap-4 pl-7">
            <div className="space-y-1">
              <Label htmlFor="quiet-start">From</Label>
              <Input
                id="quiet-start"
                type="time"
                step={60}
                required
                value={quietStart}
                onChange={(event) => setQuietStart(event.target.value)}
                className="w-36"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="quiet-end">Until</Label>
              <Input
                id="quiet-end"
                type="time"
                step={60}
                required
                value={quietEnd}
                onChange={(event) => setQuietEnd(event.target.value)}
                className="w-36"
              />
            </div>
          </div>
        )}
      </Section>

      <Section title="Recruiter criteria">
        <p className="text-sm text-muted-foreground">
          For “Recruiter match” alerts. With none set, recruiter mail never alerts. A match needs
          every criterion you set, and stated pay.{' '}
          <Link to="/recruiters" className="text-foreground underline">
            Open the recruiter log
          </Link>
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="min-pay">Minimum pay per year</Label>
            <Input
              id="min-pay"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="Not set"
              value={minPay}
              onChange={(event) => setMinPay(event.target.value)}
              className="w-40"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="currency">Currency</Label>
            <Input
              id="currency"
              maxLength={3}
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
              className="w-20 uppercase"
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Compared with the top of the range. Hourly pay counts as 2,080 hours a year. Pay in
          another currency counts as not stated.
        </p>
        <div className="space-y-2">
          <Label htmlFor="new-place">Locations that suit</Label>
          <div className="flex gap-2">
            <Input
              id="new-place"
              placeholder="Such as Seattle"
              maxLength={60}
              value={newPlace}
              onChange={(event) => setNewPlace(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addPlace();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addPlace} disabled={!newPlace.trim()}>
              <Plus /> Add
            </Button>
          </div>
          {places.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {places.map((place) => (
                <li
                  key={place}
                  className="flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1 pl-3 text-sm"
                >
                  {place}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${place}`}
                    onClick={() => setPlaces(places.filter((p) => p !== place))}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
            checked={remoteOk}
            onChange={(event) => setRemoteOk(event.target.checked)}
          />
          <span>
            <span className="font-medium">Remote is fine</span>
            <span className="block text-muted-foreground">
              A remote role matches wherever it’s based.
            </span>
          </span>
        </label>
      </Section>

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

/** An address or domain to add, with an optional category, as one small form. */
function AddSender({
  label,
  button,
  pending,
  withCategory,
  onAdd,
}: {
  label: string;
  button: string;
  pending: boolean;
  withCategory?: boolean;
  onAdd: (match: string, category: Category) => Promise<unknown>;
}) {
  const [match, setMatch] = useState('');
  const [category, setCategory] = useState<Category>('needs_you');
  const id = useId();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!match.trim()) return;
        onAdd(match.trim(), category).then(
          () => setMatch(''),
          () => {},
        );
      }}
    >
      <div className="min-w-48 flex-1 space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          value={match}
          onChange={(event) => setMatch(event.target.value)}
          placeholder="name@example.com or @example.com"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="email"
        />
      </div>
      {withCategory && (
        <MoveToSelect
          label="Category for this sender"
          value={category}
          onChange={(next) => next && setCategory(next)}
        />
      )}
      <Button type="submit" variant="outline" disabled={pending || !match.trim()}>
        <Plus /> {button}
      </Button>
    </form>
  );
}

const moved = (count: number, where: string) =>
  count === 0 ? '' : ` ${count === 1 ? '1 email' : `${count} emails`} moved to ${where}.`;

/** VIP senders, sender rules and examples: what decides categories, each removable. */
function Learned() {
  const queryClient = useQueryClient();
  const learned = useQuery({ queryKey: ['learned'], queryFn: api.learned });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['learned'] });
    refreshMail(queryClient);
  };
  const removeRule = useMutation({
    mutationFn: api.removeSenderRule,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });
  const vips = useQuery({ queryKey: ['vip-senders'], queryFn: api.vipSenders });
  const refreshVips = () => {
    void queryClient.invalidateQueries({ queryKey: ['vip-senders'] });
    refreshMail(queryClient);
  };
  const addVip = useMutation({
    mutationFn: api.addVipSender,
    onSuccess: (result) => {
      refreshVips();
      toast(`Added to VIP senders.${moved(result.moved, 'Needs you')}`);
    },
    onError: (error) => toast.error(error.message),
  });
  const removeVip = useMutation({
    mutationFn: api.removeVipSender,
    onSuccess: refreshVips,
    onError: (error) => toast.error(error.message),
  });
  const addRule = useMutation({
    mutationFn: ({ match, category }: { match: string; category: Category }) =>
      api.addSenderRule(match, category),
    onSuccess: (result, { category }) => {
      refresh();
      toast(`Rule added.${moved(result.moved, CATEGORY_NAMES[category])}`);
    },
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
      <Section title="VIP senders">
        <p className="text-sm text-muted-foreground">
          Their mail always goes to Needs you and raises a Priority alert.
        </p>
        <AddSender
          label="Add a VIP"
          button="Add"
          pending={addVip.isPending}
          onAdd={(match) => addVip.mutateAsync(match)}
        />
        {vips.data && vips.data.vipSenders.length === 0 && (
          <p className="text-sm text-muted-foreground">None yet.</p>
        )}
        <ul className="divide-y">
          {vips.data?.vipSenders.map((vip) => (
            <li key={vip.match} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{vip.match}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${vip.match} from VIP senders`}
                onClick={() => removeVip.mutate(vip.match)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Sender rules">
        <AddSender
          label="Add a rule"
          button="Add rule"
          withCategory
          pending={addRule.isPending}
          onAdd={(match, category) => addRule.mutateAsync({ match, category })}
        />
        {data && data.senderRules.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None yet. Add one here, or choose “Always for” after you move an email.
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
