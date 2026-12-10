import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { signInPath } from '@/lib/signIn';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Settings } from 'lucide-react';
import { Link, Navigate, NavLink, Outlet, useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { Mark } from './Mark';
import { StatusStrip } from './StatusStrip';

export function AppLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useQuery({ queryKey: ['session'], queryFn: api.session });
  const sync = useQuery({
    queryKey: ['sync'],
    queryFn: api.syncStatus,
    enabled: session.data?.signedIn === true,
  });
  const signOut = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      navigate('/login', { replace: true });
    },
  });

  if (session.isPending) return null;
  if (!session.data?.signedIn) return <Navigate to={signInPath()} replace />;

  return (
    <div className="mx-auto flex min-h-svh max-w-3xl flex-col bg-background">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b bg-card/95 px-4 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur">
        <Link to="/" className="flex min-w-0 items-center gap-2.5">
          <Mark className="size-7 shrink-0" />
          <span className="font-semibold tracking-tight">Email Triage</span>
        </Link>
        {sync.data?.account && (
          <span className="min-w-0 truncate text-xs text-muted-foreground max-sm:hidden">
            {sync.data.account}
          </span>
        )}
        <Button variant="ghost" size="icon-sm" className="ml-auto" asChild>
          <Link to="/settings" aria-label="Settings" title="Settings">
            <Settings />
          </Link>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Sign out"
          title="Sign out"
          onClick={() => signOut.mutate()}
        >
          <LogOut />
        </Button>
      </header>
      <nav aria-label="Main" className="flex border-b bg-card px-2">
        {[
          { to: '/', name: 'Today' },
          { to: '/inbox', name: 'Inbox' },
          { to: '/unsubscribe', name: 'Unsubscribe' },
          { to: '/ask', name: 'Ask' },
        ].map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end
            className={({ isActive }) =>
              cn(
                '-mb-px border-b-2 px-4 py-2 text-sm font-medium',
                isActive
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {tab.name}
          </NavLink>
        ))}
      </nav>
      <StatusStrip />
      <Outlet />
    </div>
  );
}
