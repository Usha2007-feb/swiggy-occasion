'use client';
import { Suspense, useState } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Wallet, Percent, Landmark, Gauge } from 'lucide-react';
import { api, read, money, label, day, slot, useRooms, useSession, useAction } from '../lib/session';
import { Portal } from '../components/portal';
import { Card, Button, Badge, Table, Tabs, State, Metric, Empty } from '../components/ui';

type View = 'queue' | 'stock' | 'profile';
export function Queue() { return <Suspense><Vendor view="queue"/></Suspense>; }
export function Stock() { return <Suspense><Vendor view="stock"/></Suspense>; }
export function Profile() { return <Suspense><Vendor view="profile"/></Suspense>; }

function useVendor(view: View) {
  const search = useSearchParams();
  const route = useParams<{ bookingId?: string }>();
  const { user } = useSession();
  const vendorId = search.get('vendorId') || user?.vendors[0]?.vendorId;
  const query = { vendorId };
  const profile = useQuery({ queryKey: ['profile',vendorId], queryFn: () => read(api.GET('/api/v1/vendor/profile', { params: { query } })) });
  const bookings = useQuery({ queryKey: ['bookings',vendorId], queryFn: () => read(api.GET('/api/v1/vendor/bookings', { params: { query } })) });
  const confirmed = bookings.data?.filter(b => b.status === 'CONFIRMED') || [];
  const bookingId = route.bookingId || search.get('bookingId') || confirmed[0]?.id || '';
  const booking = confirmed.find(b => b.id === bookingId);
  const params = { path: { bookingId } };
  const settlement = useQuery({ queryKey: ['settlement', bookingId], enabled: !!booking && view !== 'stock',
    queryFn: () => read(api.GET('/api/v1/vendor/bookings/{bookingId}/settlement', { params })) });
  const items = useQuery({ queryKey: ['stock',bookingId], enabled: !!booking && view !== 'queue',
    queryFn: () => read(api.GET('/api/v1/vendor/bookings/{bookingId}/menu-stock', { params })) });
  useRooms(vendorId && 'vendor:' + vendorId + ':ops', booking && 'stall:' + bookingId);
  return { booking, bookingId, vendorId, confirmed, params, profile, bookings, settlement, items };
}
type Model = ReturnType<typeof useVendor>;

function Vendor({ view }: { view: View }) {
  const model = useVendor(view);
  const { booking, bookingId, confirmed, bookings, profile, vendorId } = model;
  const router = useRouter();
  if (!profile.data) return <State query={profile}/>;
  if (!bookings.data) return <State query={bookings}/>;
  const v = profile.data;
  return <Portal vendor={v.displayName} vendorId={vendorId} bookingId={bookingId}>
    <div className="between wrap"><div><h1>{{ queue: 'Live order queue', stock: 'Menu availability & event requests', profile: 'Vendor profile & settlement summary' }[view]}</h1>
      <small>{v.displayName} {view === 'stock' && '· ' + v.capacityPerHour + ' plates/hr'} {booking && '· Stall ' + booking.stallCode + ' · ' + booking.collectionPoint}</small></div>
      {confirmed.length > 0 && <select className="compact" aria-label="Vendor event" value={bookingId} onChange={ev => {
        const id = ev.target.value;
        router.push((view === 'queue' ? '/vendor/events/' + id + '/orders' : location.pathname) + '?vendorId=' + vendorId + '&bookingId=' + id);
      }}>{confirmed.map(b => <option key={b.id} value={b.id}>{b.event.name}</option>)}</select>}</div>
    {!booking && <Empty>No confirmed stall selected.</Empty>}
    {view === 'queue' && booking && <Orders model={model}/>}
    {view === 'stock' && <div className="split"><Inventory model={model}/><Requests model={model}/></div>}
    {view === 'profile' && <Business model={model}/>}
  </Portal>;
}

function Orders({ model }: { model: Model }) {
  const { params, bookingId, settlement } = model;
  const action = useAction();
  const labels = ['Active queue','Ready for pickup','Completed'];
  const [tab, select] = useState('Active queue');
  const [handover, show] = useState('');
  const orders = useQuery({ queryKey: ['queue',bookingId,tab], queryFn: () => read(api.GET('/api/v1/vendor/bookings/{bookingId}/orders',
    { params: { ...params, query: { tab: tab === 'Active queue' ? 'active' : tab === 'Completed' ? 'completed' : 'ready' } } })) });
  return <>{action.feedback}<div className="between wrap"><Tabs labels={labels} current={tab} select={select}/>
    {settlement.data ? <strong>Event sales · {money(settlement.data.grossSalesPaise)} ({settlement.data.orderCount} orders)</strong> : <State query={settlement}/>}</div>
    <div className="queue">{!orders.data ? <State query={orders}/> : !orders.data.length ? <Empty>No orders in this queue.</Empty> :
      orders.data.map(o => {
        const ready = o.status === 'READY_FOR_PICKUP';
        const next = o.status === 'PREPARING' ? 'READY_FOR_PICKUP' : 'PREPARING';
        function move(toStatus: 'PREPARING' | 'READY_FOR_PICKUP' | 'COMPLETED' | 'CANCELLED', pickupPin?: string, pinOverrideReason?: string) {
          action.run(async () => {
            await read(api.POST('/api/v1/vendor/orders/{orderId}/transition', { params: { path: { orderId: o.id } },
              body: { expectedVersion: o.version, toStatus, pickupPin, pinOverrideReason } }));
            show('');
          }, 'Order updated');
        }
        return <Card key={o.id} className="ticket"><div className="between"><div><h2>#{o.orderCode} · {o.customerNameSnapshot}</h2>
          <small>Pickup window: {slot(o.pickupWindow,o.event.timezone)}</small></div>
          <Badge tone={ready ? 'good' : ''}>{label(o.status)}</Badge></div>
          <div className="line between wrap"><div>{o.items.map(i => <p key={i.eventMenuItemId}>{i.quantity}× {i.itemNameSnapshot}</p>)}</div>
            <strong>{money(o.totalPaise)} · Simulated UPI</strong></div>
          {o.status !== 'COMPLETED' && <div className="row wrap">
            {['ACCEPTED','PLACED'].includes(o.status) && <Button className="secondary" disabled={action.pending} onClick={() => {
              if (confirm('Cancel and refund this order?')) move('CANCELLED');
            }}>Cancel</Button>}
            {ready ? handover === o.id ? <form className="row wrap" onSubmit={ev => {
              ev.preventDefault();
              const value = String(new FormData(ev.currentTarget).get('verification'));
              move('COMPLETED', o.pinLockedAt ? undefined : value, o.pinLockedAt ? value : undefined);
            }}><input className="compact" name="verification" required key={String(o.pinLockedAt)} pattern={o.pinLockedAt ? undefined : '[0-9]{4}'}
              aria-label={o.pinLockedAt ? 'Owner override reason' : '4-digit pickup PIN'} placeholder={o.pinLockedAt ? 'Owner override reason' : '4-digit pickup PIN'} autoComplete="off" inputMode={o.pinLockedAt ? 'text' : 'numeric'}/>
              <Button disabled={action.pending}>{o.pinLockedAt ? 'Audit override' : 'Verify & complete'}</Button></form> :
              <Button onClick={() => show(o.id)}>Hand over</Button> :
              <Button disabled={action.pending} onClick={() => move(next)}>{next === 'READY_FOR_PICKUP' ? 'Mark ready for pickup' :
                o.status === 'PLACED' ? 'Accept & start preparing' : 'Start preparing'}</Button>}
          </div>}
        </Card>;
      })}</div></>;
}

function Requests({ model }: { model: Model }) {
  const action = useAction();
  const requests = model.bookings.data?.filter(b => b.status === 'REQUESTED') || [];
  return <Card>{action.feedback}<h2>Event booking requests</h2>
    {!requests.length && <Empty>No pending requests.</Empty>}
    {requests.map(b => <div key={b.id} className="line stack"><div><h3>{b.event.name}</h3>
      <small>{day(b.event.startDate)} · {b.event.expectedDailyAttendance} attendees</small></div>
      <p>{b.requestNote || b.event.requirementsText}</p>
      <div className="row wrap">{(['ACCEPTED','DECLINED'] as const).map(status =>
        <Button key={status} className={status === 'DECLINED' ? 'secondary' : ''} disabled={action.pending} onClick={() =>
          action.run(() => read(api.POST('/api/v1/vendor/bookings/{bookingId}/respond', {
            params: { path: { bookingId: b.id } }, body: { status },
          })), label(status))}>{status === 'ACCEPTED' ? 'Accept request' : 'Decline'}</Button>)}</div>
    </div>)}</Card>;
}

function Inventory({ model, pricing = false }: { model: Model; pricing?: boolean }) {
  const { items, bookingId, params, booking } = model;
  const action = useAction();
  const performance = useQuery({ queryKey: ['performance', bookingId], enabled: pricing && !!booking,
    queryFn: () => read(api.GET('/api/v1/vendor/bookings/{bookingId}/item-performance', { params })) });
  if (!booking) return <Empty>Menu appears after confirmation.</Empty>;
  if (!items.data) return <State query={items}/>;
  if (pricing && !performance.data) return <State query={performance}/>;
  return <Card>{action.feedback}<h2>{pricing ? 'Menu pricing & item performance' : 'Event menu & stock'}</h2>
    {!items.data.length ? <Empty>No menu items for this stall.</Empty> :
      <Table headings={pricing ? ['Dish','Unit price (₹)','Gross revenue'] : ['Item','Price','Sold','Availability']}>
        {items.data.map(i => {
          const update = (changes: { isAvailable?: boolean; stockRemaining?: number | null; eventPricePaise?: number }) =>
            action.run(() => read(api.PATCH('/api/v1/vendor/bookings/{bookingId}/menu-items/{eventMenuItemId}', {
              params: { path: { bookingId, eventMenuItemId: i.id } }, body: { expectedVersion: i.version, ...changes },
            })), 'Menu updated');
          const available = i.isAvailable && i.stockRemaining !== 0;
          return <tr key={i.id + ':' + i.version}><td><strong>{i.menuItem.name}</strong><small>{i.menuItem.category} · {i.menuItem.isVeg ? 'Veg' : 'Non-veg'}</small></td>
            {pricing ? <><td><form className="row" onSubmit={ev => {
              ev.preventDefault();
              update({ eventPricePaise: Math.round(Number(new FormData(ev.currentTarget).get('price')) * 100) });
            }}><input required aria-label={'Price for ' + i.menuItem.name} type="number" name="price" min="0.01" step="0.01" defaultValue={i.eventPricePaise/100}/>
              <button disabled={action.pending}>Save</button></form></td><td>{money(performance.data?.find(row => row.eventMenuItemId === i.id)?.grossSalesPaise ?? 0)}</td></> :
              <><td>{money(i.eventPricePaise)}</td><td>{i.soldCount}</td><td>
                <button className={'toggle ' + (available ? 'on' : '')} disabled={action.pending || i.stockRemaining === 0}
                  onClick={() => update({ isAvailable: !i.isAvailable })}>{available ? 'In stock' : 'Sold out'}</button>
                <details><summary>{i.stockRemaining ?? 'Unlimited'} · Edit stock</summary>
                  <form className="row" onSubmit={ev => {
                    ev.preventDefault();
                    const value = new FormData(ev.currentTarget).get('stock');
                    update({ stockRemaining: value === '' ? null : Number(value), isAvailable: value === '' || Number(value) > 0 });
                  }}><input aria-label="Stock remaining" name="stock" type="number" min="0" placeholder="Unlimited" defaultValue={i.stockRemaining ?? ''}/>
                    <button disabled={action.pending}>Save</button></form></details>
              </td></>}
          </tr>;
        })}
      </Table>}
  </Card>;
}

function Business({ model }: { model: Model }) {
  const { settlement, booking, vendorId } = model;
  const v = model.profile.data!;
  const action = useAction();
  const s = settlement.data;
  return <>{action.feedback}{booking && (s ? <div className="metrics">
    <Metric label="Gross fest sales" value={money(s.grossSalesPaise)} note={s.orderCount + ' orders'} icon={<Wallet/>}/>
    <Metric label={'Platform fee (' + booking.event.vendorCommissionBps/100 + '%)'} value={money(s.commissionPaise)} note="Swiggy Occasion commission" icon={<Percent/>}/>
    <Metric label="Net settlement" value={money(s.netSettlementPaise)} note={<><span>{s.label}</span>{v.payoutAccountLabel && <small>{v.payoutAccountLabel}</small>}</>} icon={<Landmark/>}/>
    <Metric label="Serving capacity" value={v.capacityPerHour + ' / hr'} icon={<Gauge/>}
      note={(booking.slotCapacityOverride ?? Math.max(1, Math.floor(v.capacityPerHour * booking.event.slotIntervalMinutes / 60))) + ' orders per window'}/>
  </div> : <State query={settlement}/>)}
    <div className="split reverse"><Card><h2>Business & capacity</h2>{v.fssaiVerified && <Badge tone="good">FSSAI verified</Badge>}
      <form className="stack" onSubmit={ev => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        action.run(() => read(api.PATCH('/api/v1/vendor/profile', { params: { query: { vendorId } }, body: {
          displayName: String(f.get('name')), cuisines: String(f.get('cuisines')).split(',').map(c => c.trim()),
          capacityPerHour: Number(f.get('capacity')), avgPrepMin: Number(f.get('prep')),
        } })), 'Profile saved');
      }}><label>Vendor display name<input name="name" required defaultValue={v.displayName}/></label>
        <label>Food categories<input name="cuisines" required defaultValue={v.cuisines.join(', ')}/></label>
        <div className="pair"><label>Plates / hour<input name="capacity" required min="1" type="number" defaultValue={v.capacityPerHour}/></label>
          <label>Avg prep (min)<input name="prep" required min="1" type="number" defaultValue={v.avgPrepMin}/></label></div>
        {booking && <div className="assigned">Assigned: Stall {booking.stallCode} · {booking.collectionPoint}</div>}
        <Button disabled={action.pending}>Save profile & capacity</Button></form></Card>
      <Inventory model={model} pricing/></div></>;
}
