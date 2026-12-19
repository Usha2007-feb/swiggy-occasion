'use client';

import { createApiClient, formatINRFromPaise } from '@swiggy-occasion/shared';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, useRef, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { State } from '../components/ui';

const origin = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/(\/api\/v1)?\/?$/, '');
let refreshing: Promise<boolean> | undefined;
const apiOptions = { baseUrl: origin, headers: { 'X-Requested-With': 'SwiggyOccasion' } };
const sessions = createApiClient(apiOptions);
function renew() {
  refreshing ??= sessions.POST('/api/v1/auth/refresh', {}).then(r => r.response.ok)
    .finally(() => { refreshing = undefined; });
  return refreshing;
}
export const api = createApiClient({
  ...apiOptions,
  fetch: async request => {
    const retry = request.clone();
    const result = await fetch(request, { cache: 'no-store' });
    if (result.status !== 401 || request.url.endsWith('/login')) return result;
    if (await renew()) return fetch(retry, { cache: 'no-store' });
    if (!request.url.endsWith('/auth/me')) window.location.assign('/login');
    return result;
  },
});

export async function read<T>(request: Promise<{ data?: { data: T }; error?: { detail: string } }>): Promise<T> {
  const result = await request;
  if (!result.data) throw new Error(result.error?.detail || 'Unable to load data.');
  return result.data.data;
}

const identify = async () => {
  const response = await api.GET('/api/v1/auth/me');
  if (response.response.status === 401) return null;
  return read(Promise.resolve(response));
};
type User = Awaited<ReturnType<typeof identify>>;
const Context = createContext<{ user: User; demo: boolean; payments: boolean }>({ user: null, demo: false, payments: false });
export const useSession = () => useContext(Context);
export const money = formatINRFromPaise;
export const label = (status: string) => status.charAt(0) + status.slice(1).toLowerCase().replaceAll('_', ' ');
export const day = (date: string) => new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function slot(window: { startsAt: string; endsAt: string }, timeZone: string) {
  const time = (date: string) => new Date(date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  return time(window.startsAt) + ' – ' + time(window.endsAt);
}

export function useAction() {
  const cache = useQueryClient();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const busy = useRef(false);
  async function run(work: () => Promise<unknown>, success = '') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setMessage('');
    try {
      await work();
      setMessage(success);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Please try again.');
    } finally {
      await cache.invalidateQueries({ predicate: q => q.queryKey[0] !== 'session' });
      busy.current = false;
      setPending(false);
    }
  }
  const feedback = message ? <div role="status" className="notice">{message}<button aria-label="Dismiss" onClick={() => setMessage('')}>×</button></div> : null;
  return { run, pending, feedback };
}

export function useRooms(...names: (string | false | undefined)[]) {
  const { user } = useSession();
  const client = useQueryClient();
  const key = names.filter(Boolean).join(',');
  useEffect(() => {
    if (!user || !key) return;
    const socket = io(origin, { withCredentials: true });
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => client.invalidateQueries({ predicate: q => q.queryKey[0] !== 'session' }), 150);
    };
    socket.on('connect', () => {
      for (const room of key.split(',')) socket.emit('join_room', { room }, update);
      update();
    });
    socket.onAny(update);
    socket.on('connect_error', async () => {
      if (!socket.active && await renew() && !disposed) socket.connect();
    });
    return () => { disposed = true; clearTimeout(timer); socket.disconnect(); };
  }, [user, key, client]);
}

function Session({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const action = useAction();
  const auth = useQuery({ queryKey: ['session','me'], queryFn: identify, staleTime: 60000 });
  const health = useQuery({ queryKey: ['session','health'], queryFn: () => read(api.GET('/api/v1/health/live')) });
  const privateRoute = /^\/(vendor|organiser|orders)\//.test(path) || path.endsWith('/cart');
  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if (event.key === 'occasion-session-change') location.reload();
    };
    window.addEventListener('storage', syncSession);
    return () => window.removeEventListener('storage', syncSession);
  }, []);
  useEffect(() => {
    if (privateRoute && auth.data === null) router.replace('/login?next=' + encodeURIComponent(path + location.search));
  }, [privateRoute, auth.data, path, router]);
  if (!health.data) return <State query={health}/>;
  if (auth.data === undefined || (privateRoute && !auth.data)) return <State query={auth}/>;
  const user = auth.data;
  const demo = health.data.demoMode;
  return <Context.Provider value={{ user, demo, payments: demo && health.data.simulatedPayments }}>
    <div className="account"><span>{demo ? health.data.simulatedPayments ? 'Demo · Simulated payments' : 'Demo · Payments disabled' : 'Swiggy Occasion'}</span>
      <Link href="/">{user?.fullName || 'Events'}</Link>
      {action.feedback}
      {user ? <button disabled={action.pending} onClick={() => action.run(async () => {
        await read(api.POST('/api/v1/auth/logout'));
        localStorage.setItem('occasion-session-change', crypto.randomUUID());
        location.assign('/');
      })}>Sign out</button> : <Link href={'/login?next=' + encodeURIComponent(path)}>Sign in</Link>}
    </div>{children}
  </Context.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 3000 } } }));
  return <QueryClientProvider client={client}><Session>{children}</Session></QueryClientProvider>;
}
