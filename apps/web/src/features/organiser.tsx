'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Store, ShoppingBag, Wallet, Plus, Rocket } from 'lucide-react';
import { api, read, useSession, day, money, slot, useAction, useRooms, label } from '../lib/session';
import { Badge, Button, Card, Empty, State, Table, Tabs, Metric } from '../components/ui';
import { Portal } from '../components/portal';

function useOrganiser() {
  const { eventId } = useParams<{ eventId: string }>();
  const params = { path: { eventId } };
  const event = useQuery({ queryKey: ['event', eventId], enabled: !!eventId,
    queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}', { params })) });
  const vendors = useQuery({ queryKey: ['vendors', eventId], enabled: !!eventId,
    queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}/vendor-discovery', { params })) });
  useRooms(eventId && 'event:' + eventId + ':organiser');
  const e = event.data;
  return { eventId, params, event, vendors, e, base: '/organiser/events/' + eventId,
    slug: e && ['PUBLISHED','LIVE'].includes(e.status) ? e.slug : undefined };
}

export function Dashboard() {
  const { eventId, params, event, e, vendors, base, slug } = useOrganiser();
  const dashboard = useQuery({ queryKey: ['dashboard', eventId], queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}/dashboard', { params })) });
  const activity = useQuery({ queryKey: ['activity', eventId], queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}/activity', { params })) });
  const qr = useQuery({ queryKey: ['qr',eventId], enabled: !!slug, queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}/qr', { params })) });
  if (!e) return <State query={event}/>;
  const d = dashboard.data;
  if (!d) return <State query={dashboard}/>;
  const lineup = vendors.data?.filter(v => v.bookings[0]?.status === 'CONFIRMED');
  return <Portal eventId={eventId} slug={slug}>
    <div className="between wrap"><div><div className="row wrap"><h1>{e.name}</h1><Badge tone="good">{label(e.status)}</Badge></div>
      <small>{day(e.startDate)} – {day(e.endDate)} · {e.venueName} · {e.expectedDailyAttendance.toLocaleString('en-IN')} expected attendees</small></div>
      <Link className="btn" href={base + '/vendors'}><Plus/>Book more vendors</Link></div>
    <div className="metrics">
      <Metric icon={<Store/>} label="Confirmed stalls" value={d.confirmedStalls + ' / ' + e.targetVendorCount}
        note={(vendors.data?.filter(v => v.bookings[0]?.status === 'REQUESTED').length ?? '…') + ' requests pending'}/>
      <Metric icon={<ShoppingBag/>} label="Event preorders" value={d.orderCount} note={d.activeCount + ' active orders'}/>
      <Metric icon={<Wallet/>} label="Event food GMV" value={money(d.grossSalesPaise)} note={'Avg order ' + money(d.orderCount ? Math.round(d.grossSalesPaise/d.orderCount) : 0)}/>
      <Metric icon={<Clock/>} label="Peak pickup window" value={d.peakWindow ? slot(d.peakWindow,e.timezone) : '—'} note={d.peakOrders + ' scheduled'}/>
    </div>
    <div className="split"><div className="stack"><Card><h2>Confirmed vendor lineup</h2>
      {!lineup ? <State query={vendors}/> : !lineup.length ? <Empty>No confirmed stalls yet.</Empty> :
        <Table headings={['Vendor','Stall','Orders','Sales','Status']}>{lineup.map(v => {
          const b = v.bookings[0]!;
          const totals = d.lineup.find(l => l.bookingId === b.id);
          return <tr key={v.id}><td><strong>{v.displayName}</strong><small>{v.cuisines.join(' · ')}</small></td><td>{b.stallCode}</td>
            <td>{totals?.orders ?? 0}</td><td>{money(totals?.salesPaise ?? 0)}</td><td><Badge tone="good">Confirmed</Badge></td></tr>;
        })}</Table>}</Card>
      {slug ? qr.data ? <Card className="row"><img width="112" src={qr.data.qrDataUrl} alt="Public event QR code"/>
        <div><h3>Public food page</h3><Link className="accent" href={'/events/' + slug}>{qr.data.url}</Link></div></Card> : <State query={qr}/> :
        <Link className="btn" href={base + '/publish'}>Review & publish</Link>}</div>
      <Card><h2>Live event activity</h2>{!activity.data ? <State query={activity}/> : activity.data.length ? activity.data.map(a =>
        <div className="line" key={a.id}><strong>{a.title}</strong><small>{a.subtitle} {new Date(a.createdAt).toLocaleString('en-IN',{ timeZone:e.timezone })}</small></div>) : <Empty>No activity yet.</Empty>}</Card>
    </div>
  </Portal>;
}

function Partners({ model, review = false }: { model: ReturnType<typeof useOrganiser>; review?: boolean }) {
  const { vendors, params } = model;
  const [filter, select] = useState('All vendors');
  const [q, search] = useState('');
  const action = useAction();
  if (!vendors.data) return <State query={vendors}/>;
  const results = vendors.data.filter(v => review ? ['ACCEPTED','CONFIRMED'].includes(v.bookings[0]?.status || '') :
    [v.displayName,...v.cuisines].join(' ').toLowerCase().includes(q.toLowerCase()) &&
    (filter === 'All vendors' || (filter === 'Pure Veg' ? v.isPureVeg : v.capacityPerHour >= 300)));
  return <div className="stack">{action.feedback}
    {!review && <div className="between wrap"><Tabs labels={['All vendors','High capacity (300+/hr)','Pure Veg']} current={filter} select={select}/>
      <input className="compact" aria-label="Search vendors or cuisine" placeholder="Search vendors or cuisine" value={q} onChange={ev => search(ev.target.value)}/></div>}
    {!results.length && <Empty>{review ? 'No accepted vendors yet.' : 'No matching vendors.'}</Empty>}
    <div className={review ? 'stack confirmations' : 'cards'}>{results.map(v => {
      const b = v.bookings[0];
      const status = b?.status;
      const booking = { path: { bookingId: b?.id || '' } };
      return <Card key={v.id}><div className="between"><h3>{v.displayName}</h3><Badge tone={status === 'CONFIRMED' ? 'good' : ''}>{label(status || 'AVAILABLE')}</Badge></div>
        <small>{review ? v.capacityPerHour + ' plates/hr' : v.cuisines.join(' · ')} · {v.ratingAvg} ★ {v.fssaiVerified && '· Verified'}</small>
        {!review && <div className="line between"><div><small>Capacity</small>{v.capacityPerHour} plates/hr</div>
          <div><small>Avg price</small>{money(v.avgPriceMinPaise)} – {money(v.avgPriceMaxPaise)}</div></div>}
        {b?.stallCode && <strong>Assigned: Stall {b.stallCode} · {b.collectionPoint}</strong>}
        {!b && <Button disabled={action.pending} onClick={() => action.run(() => read(api.POST('/api/v1/organiser/events/{eventId}/bookings',
          { params, body: { vendorId: v.id } })), 'Request sent')}>Send booking request</Button>}
        {status === 'ACCEPTED' && <form className="stack" onSubmit={ev => {
          ev.preventDefault();
          const f = new FormData(ev.currentTarget);
          action.run(() => read(api.POST('/api/v1/organiser/bookings/{bookingId}/confirm', { params: booking,
            body: { stallCode: String(f.get('stall')), collectionPoint: String(f.get('point')) } })), 'Vendor confirmed');
        }}><input required name="stall" aria-label="Stall code" placeholder="Stall code"/><input required name="point" aria-label="Collection point" placeholder="Collection point"/>
          <Button disabled={action.pending}>Confirm vendor</Button></form>}
        {!review && status && ['REQUESTED','ACCEPTED','CONFIRMED'].includes(status) &&
          <Button className="secondary" disabled={action.pending} onClick={() => {
            if (confirm('Cancel this booking? This cannot be undone.')) action.run(() =>
              read(api.POST('/api/v1/organiser/bookings/{bookingId}/cancel', { params: booking })));
          }}>Cancel booking</Button>}
      </Card>;
    })}</div>
  </div>;
}

export function Discovery() {
  const model = useOrganiser();
  if (!model.e) return <State query={model.event}/>;
  return <Portal eventId={model.eventId} slug={model.slug}><div><div className="between wrap"><h1>Discover & book campus vendors</h1>
    {model.vendors.data && <Badge tone="good">{model.vendors.data.filter(v => v.bookings[0]?.status === 'CONFIRMED').length} confirmed</Badge>}</div>
    <small>Compare capacity and menu pricing for {model.e.name}</small></div><Partners model={model}/></Portal>;
}

export function Editor() {
  const model = useOrganiser();
  const { e, eventId, event, params, base, slug } = model;
  const { user } = useSession();
  const action = useAction();
  const router = useRouter();
  const qr = useQuery({ queryKey: ['qr',eventId], enabled: !!slug, queryFn: () => read(api.GET('/api/v1/organiser/events/{eventId}/qr', { params })) });
  if (eventId && !e) return <State query={event}/>;
  const readonly = !!e && e.status !== 'DRAFT';
  return <Portal eventId={eventId} slug={slug}>{action.feedback}
    <div className="between wrap"><h1>Create & publish event</h1>
      {e && !readonly && <Button disabled={action.pending} onClick={() => action.run(async () => {
        await read(api.POST('/api/v1/organiser/events/{eventId}/publish', { params }));
        router.push(base);
      })}><Rocket/>Publish food lineup</Button>}</div>
    <div className="split"><Card><h2>Event details & food requirements</h2>
      <form onSubmit={ev => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        const value = (k: string) => String(f.get(k));
        const body = { name: value('name'), startDate: value('start'), endDate: value('end'), venueName: value('venue'), pickupZone: value('zone'),
          expectedDailyAttendance: Number(value('attendance')), slotIntervalMinutes: Number(value('interval')) as 15 | 20 | 30,
          dailyOpenTime: value('open'), dailyCloseTime: value('close'), requirementsText: value('requirements') };
        action.run(async () => {
          if (e) await read(api.PATCH('/api/v1/organiser/events/{eventId}', { params, body }));
          else {
            const created = await read(api.POST('/api/v1/organiser/events', { body: { ...body, organizationId: value('org') } }));
            router.push('/organiser/events/' + created.id + '/vendors');
          }
        }, 'Event saved');
      }}><fieldset className="stack" disabled={readonly || action.pending}>
        {!e && <label>Organisation<select required name="org">{user?.organizations.map(o => <option key={o.organizationId} value={o.organizationId}>{o.organizationName}</option>)}</select></label>}
        <label>Event name<input required name="name" defaultValue={e?.name}/></label>
        <div className="pair"><label>Start date<input required type="date" name="start" defaultValue={e?.startDate.slice(0,10)}/></label>
          <label>End date<input required type="date" name="end" defaultValue={e?.endDate.slice(0,10)}/></label>
          <label>Campus venue<input required name="venue" defaultValue={e?.venueName}/></label>
          <label>Pickup zone<input required name="zone" defaultValue={e?.pickupZone}/></label>
          <label>Opens<input required type="time" name="open" defaultValue={e?.dailyOpenTime || '10:00'}/></label>
          <label>Closes<input required type="time" name="close" defaultValue={e?.dailyCloseTime || '22:00'}/></label>
          <label>Daily attendance<input required type="number" min="1" name="attendance" defaultValue={e?.expectedDailyAttendance}/></label>
          <label>Pickup interval<select name="interval" defaultValue={e?.slotIntervalMinutes}>{[15,20,30].map(n => <option key={n} value={n}>{n} minutes</option>)}</select></label></div>
        <label>Food stall & cuisine requirements<textarea name="requirements" defaultValue={e?.requirementsText || ''}/></label>
        {!readonly && <Button>Save event details</Button>}
      </fieldset></form></Card>
      <div className="stack"><h2>Vendor confirmations</h2>{e ? <><Link className="accent" href={base + '/vendors'}>Discover vendors →</Link><Partners model={model} review/>
        {slug && (qr.data ? <Card className="tinted"><h3>Public event food page</h3><img width="144" src={qr.data.qrDataUrl} alt="Public event QR code"/>
          <Link className="accent" href={'/events/' + slug}>Preview attendee page →</Link></Card> : <State query={qr}/>)}</> :
        <Empty>Save your event to invite vendors.</Empty>}</div></div>
  </Portal>;
}
