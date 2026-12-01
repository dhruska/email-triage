import { api, type RecruiterDetails, type RecruiterFilters, type RecruiterRow } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { payLabel } from '@/lib/pay';
import { shortTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Search } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';

const card = 'overflow-hidden border-y bg-card sm:mx-4 sm:rounded-lg sm:border';

const TOGGLES: Array<{ key: Exclude<keyof RecruiterFilters, 'q'>; name: string }> = [
  { key: 'match', name: 'Matches your criteria' },
  { key: 'remote', name: 'Remote' },
  { key: 'pay', name: 'Pay stated' },
  { key: 'inbox', name: 'In inbox' },
];

function remoteLabel(remote: boolean | null) {
  return remote === true ? 'Remote' : remote === false ? 'On-site' : null;
}

/** A small form for correcting a row's details by hand. */
function EditDetails({ row, onDone }: { row: RecruiterRow; onDone: () => void }) {
  const queryClient = useQueryClient();
  const id = useId();
  const d = row.details;
  const [company, setCompany] = useState(d.company ?? '');
  const [role, setRole] = useState(d.role ?? '');
  const [level, setLevel] = useState(d.level ?? '');
  const [min, setMin] = useState(d.pay?.min?.toString() ?? '');
  const [max, setMax] = useState(d.pay?.max?.toString() ?? '');
  const [currency, setCurrency] = useState(d.pay?.currency ?? 'USD');
  const [period, setPeriod] = useState(d.pay?.period ?? 'year');
  const [location, setLocation] = useState(d.location ?? '');
  const [remote, setRemote] = useState(d.remote === null ? '' : String(d.remote));

  const save = useMutation({
    mutationFn: (details: RecruiterDetails) => api.saveRecruiterDetails(row.messageId, details),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['recruiters'] });
      void queryClient.invalidateQueries({ queryKey: ['digest'] });
      toast('Details saved');
      onDone();
    },
    onError: (error) => toast.error(error.message),
  });

  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  const number = (value: string) => (value.trim() === '' ? null : Number(value));

  function submit(event: FormEvent) {
    event.preventDefault();
    const low = number(min);
    const high = number(max);
    save.mutate({
      company: text(company),
      role: text(role),
      level: text(level),
      pay:
        low === null && high === null
          ? null
          : { min: low, max: high, currency: currency.trim().toUpperCase(), period },
      location: text(location),
      remote: remote === '' ? null : remote === 'true',
    });
  }

  const field = (label: string, value: string, set: (v: string) => void, key: string) => (
    <div className="space-y-1">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input id={`${id}-${key}`} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <form
      onSubmit={submit}
      aria-label={`Details for ${d.company ?? row.subject}`}
      className="space-y-3 rounded-md bg-muted/60 p-3 text-sm"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {field('Company', company, setCompany, 'company')}
        {field('Role', role, setRole, 'role')}
        {field('Level', level, setLevel, 'level')}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={`${id}-min`}>Pay from</Label>
          <Input
            id={`${id}-min`}
            type="number"
            inputMode="numeric"
            min={0}
            value={min}
            onChange={(e) => setMin(e.target.value)}
            className="w-32"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-max`}>to</Label>
          <Input
            id={`${id}-max`}
            type="number"
            inputMode="numeric"
            min={0}
            value={max}
            onChange={(e) => setMax(e.target.value)}
            className="w-32"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-currency`}>Currency</Label>
          <Input
            id={`${id}-currency`}
            value={currency}
            maxLength={3}
            onChange={(e) => setCurrency(e.target.value)}
            className="w-20 uppercase"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-period`}>Per</Label>
          <select
            id={`${id}-period`}
            className="h-9 rounded-md border border-input bg-card px-2 text-sm max-md:h-10"
            value={period}
            onChange={(e) => setPeriod(e.target.value as typeof period)}
          >
            <option value="year">year</option>
            <option value="month">month</option>
            <option value="hour">hour</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          {field('Location', location, setLocation, 'location')}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-remote`}>Remote</Label>
          <select
            id={`${id}-remote`}
            className="h-9 rounded-md border border-input bg-card px-2 text-sm max-md:h-10"
            value={remote}
            onChange={(e) => setRemote(e.target.value)}
          >
            <option value="">Not stated</option>
            <option value="true">Remote allowed</option>
            <option value="false">On-site only</option>
          </select>
        </div>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          Save details
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function LogRow({ row }: { row: RecruiterRow }) {
  const [editing, setEditing] = useState(false);
  const d = row.details;
  const title = [d.company, d.role].filter(Boolean).join(' · ') || row.subject || '(no subject)';
  const where = [d.location, remoteLabel(d.remote)].filter(Boolean).join(' · ');
  return (
    <li className="space-y-2 px-4 py-3" aria-label={title}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{title}</span>
            {d.level && <span className="text-sm text-muted-foreground">{d.level}</span>}
            {row.match.matches && (
              <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">
                Recruiter match
              </span>
            )}
          </div>
          <div className="text-sm">
            {payLabel(d.pay)}
            {where && <span className="text-muted-foreground"> · {where}</span>}
          </div>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {shortTime(row.receivedAt)}
        </span>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link
          to={`/m/${row.messageId}`}
          className="min-w-0 flex-1 truncate underline-offset-2 hover:underline"
        >
          {row.fromName || row.fromAddress}: {row.subject || '(no subject)'}
          {row.emails > 1 && ` (${row.emails} emails)`}
        </Link>
        {row.reading && <span className="shrink-0 text-xs">Reading details…</span>}
        {!row.inInbox && <span className="shrink-0 text-xs">Archived</span>}
        {!editing && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Edit the details of ${title}`}
            title="Edit details"
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </Button>
        )}
      </div>
      {editing && <EditDetails row={row} onDone={() => setEditing(false)} />}
    </li>
  );
}

/** Every recruiter message, archived ones too, one row per conversation. */
export function RecruitersPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [filters, setFilters] = useState<RecruiterFilters>({});
  const log = useQuery({
    queryKey: ['recruiters', filters],
    queryFn: () => api.recruiters(filters),
    placeholderData: keepPreviousData,
  });
  const data = log.data;

  return (
    <main className="flex-1 space-y-4 pb-16">
      <div className="flex items-center gap-2 border-b bg-card px-2 py-1.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back"
          title="Back"
          onClick={() =>
            location.key === 'default' ? navigate('/inbox?c=recruiter') : navigate(-1)
          }
        >
          <ArrowLeft />
        </Button>
        <h1 className="font-semibold">Recruiter log</h1>
      </div>

      <div className="space-y-3 px-4">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search the recruiter log"
            placeholder="Company or role"
            className="pl-8"
            value={filters.q ?? ''}
            onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {TOGGLES.filter((toggle) => toggle.key !== 'match' || data?.criteriaSet).map((toggle) => (
            <button
              key={toggle.key}
              type="button"
              aria-pressed={filters[toggle.key] === true}
              onClick={() =>
                setFilters((current) => ({ ...current, [toggle.key]: !current[toggle.key] }))
              }
              className={cn(
                'rounded-full border px-3 py-1 text-sm whitespace-nowrap',
                filters[toggle.key]
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card hover:bg-muted',
              )}
            >
              {toggle.name}
            </button>
          ))}
        </div>
        {data && !data.criteriaSet && (
          <p className="text-sm text-muted-foreground">
            To be alerted about roles that suit you, set your{' '}
            <Link to="/settings" className="text-foreground underline">
              recruiter criteria
            </Link>
            .
          </p>
        )}
      </div>

      {log.isPending && <p className="px-4 py-8 text-center text-muted-foreground">Loading…</p>}
      {log.isError && (
        <p role="alert" className="px-4 py-8 text-center text-negative">
          {log.error.message}
        </p>
      )}
      {data &&
        (data.rows.length > 0 ? (
          <ul className={cn(card, 'divide-y')}>
            {data.rows.map((row) => (
              <LogRow key={row.threadId} row={row} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-12 text-center text-muted-foreground">
            {data.total === 0
              ? 'No recruiter messages yet. Mail sorted as Recruiter shows up here, archived or not.'
              : 'Nothing matches these filters.'}
          </p>
        ))}
    </main>
  );
}
