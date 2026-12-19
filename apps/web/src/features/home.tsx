'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, MapPin } from 'lucide-react';
import { api, day, read, useAction, useSession } from '../lib/session';
import { Badge, Brand, Button, Card, Empty, State } from '../components/ui';

function enter() {
  localStorage.setItem('occasion-session-change', crypto.randomUUID());
  const next = new URLSearchParams(location.search).get('next');
  location.assign(next && /^\/(events|orders|vendor|organiser)\//.test(next) ? next : '/');
}

function Personas() {
  const action = useAction();
  const people = useQuery({ queryKey: ['personas'], queryFn: () => read(api.GET('/api/v1/auth/demo-personas')) });
  if (!people.data) return <State query={people}/>;
  return <Card><h2>Demo sign-in</h2>{action.feedback}
    {people.data.map(p => <button className="line between" key={p.key} disabled={action.pending} onClick={() => action.run(async () => {
      const persona = p.key as import('@swiggy-occasion/shared').components['schemas']['DemoLoginDto']['persona'];
      await read(api.POST('/api/v1/auth/demo-login', { body: { persona } }));
      enter();
    })}><span><strong>{p.label}</strong><small>{p.roleSummary}</small></span><ArrowRight/></button>)}</Card>;
}

export function Login() {
  const { demo } = useSession();
  const action = useAction();
  return <main className="login stack"><Brand subtitle="Sign in"/><Card><h1>Sign in</h1>
    <form className="stack" onSubmit={e => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      action.run(async () => {
        await read(api.POST('/api/v1/auth/login', { body: { email: String(form.get('email')), password: String(form.get('password')) } }));
        enter();
      });
    }}>
      <label>Email<input name="email" type="email" autoComplete="email" required/></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
      <Button disabled={action.pending}>Sign in</Button>
    </form>{action.feedback}</Card>{demo && <Personas/>}</main>;
}

export function Home() {
  const { user, demo } = useSession();
  const events = useQuery({ queryKey: ['events'], queryFn: () => read(api.GET('/api/v1/events')) });
  const org = useQuery({ queryKey: ['managed'], enabled: !!user?.organizations.length,
    queryFn: async () => (await Promise.all(user!.organizations.map(m => read(api.GET('/api/v1/organiser/events',
      { params: { query: { organizationId: m.organizationId } } }))))).flat() });
  const orders = useQuery({ queryKey: ['mine'], enabled: !!user, queryFn: () => read(api.GET('/api/v1/orders/mine')) });
  return <main className="home stack"><Brand subtitle="Campus food & pickup"/><div className="split">
    <div className="stack">
      {!!user?.organizations.length && <Card><div className="between"><h2>Organiser portal</h2><Link className="btn" href="/organiser/events/new">Create event</Link></div>
        {org.data ? org.data.map(e => <Link key={e.id} className="line between" href={'/organiser/events/' + e.id}>{e.name}<Badge>{e.status}</Badge></Link>) : <State query={org}/>}</Card>}
      {user?.vendors.map(v => <Link key={v.vendorId} className="card between" href={'/vendor/menu-requests?vendorId=' + v.vendorId}>
        <div><small>Vendor partner</small><h2>{v.vendorName}</h2></div><ArrowRight/></Link>)}
      <h1>Find your event</h1>
      {events.data ? events.data.length ? events.data.map(e => <Link className="hero" key={e.id} href={'/events/' + e.slug}>
        <Badge>{e.isDemo && 'Demo · '}{e.status}</Badge><h2>{e.name}</h2><span className="row"><MapPin/>{e.venueName} · {day(e.startDate)}</span>
      </Link>) : <Empty>No published events yet.</Empty> : <State query={events}/>}
      {orders.data && orders.data.length > 0 && <Card><h2>Your orders</h2>{orders.data.map(o => <Link key={o.id} className="line between"
        href={'/orders/' + o.orderCode + '?eventId=' + o.eventId}>#{o.orderCode} · {o.vendorBooking.vendor.displayName}<Badge>{o.status}</Badge></Link>)}</Card>}
    </div>{demo ? <Personas/> : !user && <Link href="/login" className="btn">Sign in</Link>}
  </div></main>;
}
