import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { currentEndpoint, pushSupport, turnOff, turnOn } from '@/lib/push';
import { timeAgo } from '@/lib/time';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellOff, BellRing, Send, X } from 'lucide-react';
import { toast } from 'sonner';

/** Turning notifications on for this device, testing them, and the list of devices. */
export function DeviceNotifications() {
  const queryClient = useQueryClient();
  const support = pushSupport();
  const here = useQuery({ queryKey: ['push-endpoint'], queryFn: currentEndpoint });
  const devices = useQuery({ queryKey: ['push-devices'], queryFn: api.pushDevices });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['push-endpoint'] });
    void queryClient.invalidateQueries({ queryKey: ['push-devices'] });
  };

  const on = useMutation({
    mutationFn: turnOn,
    onSuccess: () => {
      refresh();
      toast('Notifications are on for this device');
    },
    onError: (error) => toast.error(error.message),
  });
  const off = useMutation({
    mutationFn: turnOff,
    onSuccess: () => {
      refresh();
      toast('Notifications are off for this device');
    },
    onError: (error) => toast.error(error.message),
  });
  const test = useMutation({
    mutationFn: (endpoint: string) => api.testPush(endpoint),
    onSuccess: () => toast('Test sent. It should arrive in a few seconds.'),
    onError: (error) => {
      refresh();
      toast.error(error.message);
    },
  });
  const remove = useMutation({
    mutationFn: api.removePushDevice,
    onSuccess: refresh,
    onError: (error) => toast.error(error.message),
  });

  const endpoint = here.data ?? null;
  const known = endpoint !== null && devices.data?.devices.some((d) => d.endpoint === endpoint);
  const others = devices.data?.devices.filter((d) => d.endpoint !== endpoint) ?? [];

  return (
    <div className="space-y-3">
      {support === 'add-to-home-screen' && (
        <p className="text-sm">
          On an iPhone or iPad, notifications work once Email Triage is on the Home Screen: tap
          Share, then “Add to Home Screen,” and open it from there.
        </p>
      )}
      {support === 'unsupported' && (
        <p className="text-sm text-muted-foreground">This browser can’t show notifications.</p>
      )}
      {support === 'supported' && (
        <div className="flex flex-wrap items-center gap-2">
          {known ? (
            <>
              <span className="mr-1 text-sm">On for this device.</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={test.isPending}
                onClick={() => test.mutate(endpoint)}
              >
                <Send /> Send a test
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={off.isPending}
                onClick={() => off.mutate()}
              >
                <BellOff /> Turn off
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={on.isPending || here.isPending}
              onClick={() => on.mutate()}
            >
              <BellRing /> {on.isPending ? 'Turning on…' : 'Notify this device'}
            </Button>
          )}
        </div>
      )}
      {others.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium">Other devices</p>
          <ul className="divide-y">
            {others.map((device) => (
              <li key={device.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {device.name || 'A device'}
                  <span className="text-muted-foreground">
                    {' '}
                    · added {timeAgo(device.createdAt)}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Stop notifying ${device.name || 'this device'}`}
                  onClick={() => remove.mutate(device.endpoint)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
