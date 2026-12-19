'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BadgeCheck, Circle, CookingPot, MapPin, Search, Store, Wallet } from 'lucide-react';
import { api, day, label, money, read, slot, useAction, useRooms, useSession } from '../lib/session';
import { Badge, Brand, Button, Card, Empty, State, Tabs } from '../components/ui';

function Header({ back, title, caption, stall }: { back: string; title: string; caption: string; stall?: string | null }) {
  return <header className="row"><Link aria-label="Back" className="icon" href={back}><ArrowLeft/></Link>
    <div><small>{caption}</small><h2>{title}</h2></div>{stall && <Badge>Stall {stall}</Badge>}</header>;
}
function useEvent() {
  const { slug } = useParams<{ slug: string }>();
  return useQuery({ queryKey: ['public', slug], queryFn: () =>
    read(api.GET('/api/v1/events/{slug}/public', { params: { path: { slug } } })) });
}

export function Landing() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useSession();
  const [q, search] = useState('');
  const [filter, setFilter] = useState('All stalls');
  const event = useEvent();
  const e = event.data;
  const catalog = useQuery({ queryKey: ['catalog', slug], queryFn: () =>
    read(api.GET('/api/v1/events/{slug}/catalog', { params: { path: { slug } } })) });
  const active = useQuery({ queryKey: ['active', e?.id], enabled: !!user && !!e, queryFn: () =>
    read(api.GET('/api/v1/me/active-order', { params: { query: { eventId: e!.id } } })) });
  const order = active.data;
  useRooms(e && 'event:' + e.id + ':public', order && 'order:' + order.id || undefined);
  if (!e) return <State query={event}/>;
  const stalls = e.bookings.filter(b => {
    const v = b.vendor;
    const text = [v.displayName, ...v.cuisines, b.stallCode, ...catalog.data?.filter(i => i.vendorBookingId === b.id)
      .map(i => i.menuItem.name) ?? []].join(' ');
    return text.toLowerCase().includes(q.trim().toLowerCase()) &&
      (filter === 'All stalls' || (filter === 'Pure Veg' && v.isPureVeg) ||
       (filter === 'Under 10 min' && v.avgPrepMin < 10) || (filter === 'Beverages' && /tea|chai|coffee|shake|beverage|drink/i.test(text)));
  });
  const close = new Date('2000-01-01T' + e.dailyCloseTime + 'Z').toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
  });
  const track = '/orders/' + order?.orderCode + '?eventId=' + e.id;
  return <div className="phone"><header className="between"><Brand subtitle={e.pickupZone}/>
    {order && <Link href={track}><Badge>#{order.orderCode}</Badge></Link>}</header>
    <main className="stack"><div className="frame"><div className="hero"><Badge>{label(e.status)} · {day(e.startDate)}</Badge>
      <h1>{e.name}</h1></div><div className="row inset"><Store/>{e.bookings.length} confirmed stalls · Until {close}</div></div>
      <label className="search"><Search/><input aria-label="Search dishes or stalls" placeholder="Search dishes or stalls" value={q} onChange={ev => search(ev.target.value)}/></label>
      <Tabs labels={['All stalls','Pure Veg','Under 10 min','Beverages']} current={filter} select={setFilter}/>
      <div className="between"><h2>Participating stalls</h2><small>Pickup at stall</small></div>
      {catalog.error && <State query={catalog}/>}
      {!stalls.length && <Empty>No matching stalls.</Empty>}
      {stalls.map(({ id, vendor: v, collectionPoint, stallCode }) => <Link key={id} href={'/events/' + slug + '/stalls/' + id} className="frame">
        <div className="stall" style={['bombay-frankie-chai','dosa-plaza-campus','wok-and-roll-express','brew-and-chill-bar'].includes(v.slug)
          ? { backgroundImage: 'url(/stitch/' + v.slug + '.jpeg)' } : undefined}><Badge>Stall {stallCode}</Badge></div>
        <div className="inset"><div className="between"><h3>{v.displayName}</h3><Badge tone="good">{v.ratingAvg} ★</Badge></div>
          <small>{v.cuisines.join(' · ')} · {collectionPoint}</small>
          <div className="line between"><span>{v.avgPrepMin} min · {money(v.avgPriceMinPaise)}–{money(v.avgPriceMaxPaise)}</span><b>View menu →</b></div>
        </div></Link>)}
    </main>
    {order && <footer><Link href={track} className="dock"><CookingPot/><div>#{order.orderCode} · {label(order.status)}
      <small>{slot(order.pickupWindow, e.timezone)} · Stall {order.stallCodeSnapshot}</small></div>Track →</Link></footer>}
  </div>;
}

type Basket = Record<string, number>;
function useBasket() {
  const { slug, bookingId } = useParams<{ slug: string; bookingId: string }>();
  const event = useEvent();
  const menu = useQuery({ queryKey: ['menu', slug, bookingId], queryFn: () =>
    read(api.GET('/api/v1/events/{slug}/stalls/{bookingId}/menu', { params: { path: { slug, bookingId } } })) });
  const key = 'occasion:' + event.data?.id + ':' + bookingId;
  const [basket, set] = useState<Basket>({});
  const [loaded, ready] = useState('');
  useRooms('stall:' + bookingId, event.data && 'event:' + event.data.id + ':public');
  useEffect(() => {
    try { set(JSON.parse(localStorage.getItem(key) || '{}') || {}); } catch { set({}); }
    ready(key);
  }, [key]);
  function update(next: Basket) {
    localStorage.setItem(key, JSON.stringify(next));
    set(next);
  }
  const items = menu.data?.eventMenuItems ?? [];
  const lines = items.filter(i => basket[i.id]);
  const total = lines.reduce((sum, i) => sum + i.eventPricePaise * basket[i.id]!, 0);
  const count = lines.reduce((sum, i) => sum + basket[i.id]!, 0);
  const controls = (i: typeof items[number]) => {
    const qty = basket[i.id] || 0;
    const sold = !i.isAvailable || i.stockRemaining === 0;
    const adjust = (n: number) => {
      const next = { ...basket };
      if (n) next[i.id] = n;
      else delete next[i.id];
      update(next);
    };
    return <div className="counter">{qty > 0 && <><button aria-label={'Remove ' + i.menuItem.name} onClick={() => adjust(qty - 1)}>−</button>{qty}</>}
      <button aria-label={'Add ' + i.menuItem.name} disabled={sold || qty >= Math.min(10, i.stockRemaining ?? 10) || (!qty && lines.length >= 20)}
        onClick={() => adjust(qty + 1)}>{qty ? '+' : sold ? 'Unavailable' : 'Add'}</button></div>;
  };
  return { slug, bookingId, event, menu, key, basket, loaded: loaded === key, update, items, lines, total, count, controls,
    base: '/events/' + slug + '/stalls/' + bookingId };
}

export function Menu() {
  const cart = useBasket();
  const [tab, select] = useState('All');
  const { menu, event, items, controls } = cart;
  if (!event.data) return <State query={event}/>;
  if (!menu.data || !cart.loaded) return <State query={menu}/>;
  const { vendor, stallCode, collectionPoint } = menu.data;
  const categories = Array.from(new Set(items.map(i => i.menuItem.category)));
  const shown = items.filter(i => tab === 'All' || i.menuItem.category === tab || (tab === 'Bestsellers' && i.menuItem.isBestseller));
  return <div className="phone"><Header back={'/events/' + cart.slug} caption={event.data.name} title={vendor.displayName} stall={stallCode}/>
    <main className="stack"><Card><div className="between wrap"><Badge tone="good">{vendor.ratingAvg} ★ ({vendor.ratingCount})</Badge>
        <small>{vendor.avgPrepMin} min prep</small><strong className="collection">{collectionPoint}</strong></div><small>{vendor.description}</small></Card>
      <Tabs labels={['All','Bestsellers',...categories]} current={tab} select={select}/>
      <h2>{tab === 'All' ? 'Menu' : tab}</h2>
      {!shown.length && <Empty>No dishes available in this selection.</Empty>}
      {shown.map(i => <Card key={i.id} className="dish"><div>
        <div className="row"><span className={i.menuItem.isVeg ? 'veg' : 'nonveg'}>{i.menuItem.isVeg ? 'Veg' : 'Non-veg'}</span>
          {i.menuItem.isBestseller && <Badge>Bestseller</Badge>}</div><h3>{i.menuItem.name}</h3>
        <strong>{money(i.eventPricePaise)}</strong><small>{i.menuItem.description}</small></div>
        <div>{i.menuItem.name === 'Paneer Tikka Frankie' && <img src="/stitch/bombay-frankie-chai.jpeg" alt="Paneer Tikka Frankie"/>}
          {controls(i)}</div></Card>)}
    </main>{cart.count > 0 && <footer><Link href={cart.base + '/cart'} className="dock primary">
      <div>{cart.count} items · {money(cart.total)}<small>Select pickup window next</small></div>View cart <ArrowRight/></Link></footer>}
  </div>;
}

export function Cart() {
  const cart = useBasket();
  const { event, menu, slug, bookingId, lines, basket, key } = cart;
  const [date, changeDate] = useState('');
  const [windowId, select] = useState('');
  const { payments, user } = useSession();
  const router = useRouter();
  const action = useAction();
  const windows = useQuery({ queryKey: ['windows', bookingId, date], queryFn: async () => {
    const load = (offset: number, serviceDate?: string) => read(api.GET(
      '/api/v1/events/{slug}/stalls/{bookingId}/pickup-windows',
      { params: { path: { slug, bookingId }, query: { date: serviceDate, offset, limit: 50 } } },
    ));
    const first = await load(0, date || undefined);
    const serviceDate = first[0]?.serviceDate;
    if (first.length < 50 || first[49]?.serviceDate !== serviceDate) return first;
    return [...first, ...await load(50, serviceDate?.slice(0, 10))];
  } });
  if (!event.data) return <State query={event}/>;
  if (!menu.data || !cart.loaded) return <State query={menu}/>;
  const e = event.data;
  const amount = cart.total + e.attendeePlatformFeePaise;
  const valid = lines.length && lines.length === Object.keys(basket).length && lines.every(i =>
    i.isAvailable && basket[i.id]! <= (i.stockRemaining ?? 10));
  const chosen = windows.data?.find(w => w.id === windowId && w.status === 'OPEN' && w.reservedCount < w.maxCapacity);
  async function checkout() {
    const body = { eventId: e.id, vendorBookingId: bookingId, pickupWindowId: windowId, paymentMethod: 'SIMULATED_UPI' as const,
      items: lines.map(i => ({ eventMenuItemId: i.id, quantity: basket[i.id]! })) };
    const attempt = key + ':' + user?.id + ':' + JSON.stringify(body);
    const id = localStorage.getItem(attempt) || crypto.randomUUID();
    localStorage.setItem(attempt, id);
    const order = await read(api.POST('/api/v1/orders', { body, params: { header: { 'Idempotency-Key': id } } }));
    cart.update({});
    localStorage.removeItem(attempt);
    router.replace('/orders/' + order.orderCode + '?eventId=' + e.id);
  }
  return <div className="phone"><Header back={cart.base} title="Cart & pickup window" caption={menu.data.vendor.displayName}/>
    <main className="stack">{action.feedback}
      <Card className="row tinted"><MapPin/><div><strong>Pickup at Stall {menu.data.stallCode} · {menu.data.collectionPoint}</strong>
        <small>{e.name} · Self-collection counter</small></div></Card>
      {!lines.length ? <Link className="btn" href={cart.base}>Cart empty · View menu</Link> : <>
        <h2>Select pickup window</h2>
        <input aria-label="Pickup date" type="date" min={e.startDate.slice(0,10)} max={e.endDate.slice(0,10)}
          value={date || windows.data?.[0]?.serviceDate.slice(0,10) || ''} onChange={ev => { changeDate(ev.target.value); select(''); }}/>
        {!windows.data ? <State query={windows}/> : !windows.data.length ? <Empty>No upcoming pickup windows.</Empty> :
          <div className="slots">{windows.data.filter(w => date || w.serviceDate === windows.data[0]?.serviceDate).map(w =>
            <button key={w.id} disabled={w.status !== 'OPEN' || w.reservedCount >= w.maxCapacity} aria-pressed={windowId === w.id}
              onClick={() => select(w.id)}>{slot(w, e.timezone)}<small>{w.status === 'OPEN' ? (w.maxCapacity - w.reservedCount) + ' slots left' : label(w.status)}</small></button>)}</div>}
        <Card><h2>Your items</h2>{lines.map(i => <div className="between line" key={i.id}><span>{i.menuItem.name}
          <small>{money(i.eventPricePaise * basket[i.id]!)}</small></span>{cart.controls(i)}</div>)}
          {!valid && <p role="alert">Availability changed. Adjust quantities or return to the menu.</p>}
          <div className="between line">Item total<span>{money(cart.total)}</span></div>
          <div className="between">Event platform fee<span>{money(e.attendeePlatformFeePaise)}</span></div>
          <h3 className="between">To pay<span>{money(amount)}</span></h3></Card>
        <Card><div className="row"><Wallet/>Swiggy UPI · Simulated</div><small>{payments ? 'Demo checkout · No real charge' : 'Simulated checkout is disabled.'}</small></Card>
        <footer><Button className="dock primary" disabled={!valid || !chosen || action.pending || !payments}
          onClick={() => action.run(checkout)}>Pay {money(amount)} · Confirm pickup order <BadgeCheck/></Button></footer>
      </>}
    </main></div>;
}

export function Tracking() {
  return <Suspense fallback={<Empty>Loading…</Empty>}><Order/></Suspense>;
}
function Order() {
  const { orderCode } = useParams<{ orderCode: string }>();
  const eventId = useSearchParams().get('eventId') || undefined;
  const params = { path: { orderCode }, query: { eventId } };
  const query = useQuery({ queryKey: ['order', orderCode, eventId], queryFn: () => read(api.GET('/api/v1/orders/{orderCode}', { params })) });
  const { demo } = useSession();
  const action = useAction();
  const [pin, setPin] = useState('');
  const o = query.data;
  useRooms(o && 'order:' + o.id);
  if (!o) return <State query={query}/>;
  const steps = ['PLACED','ACCEPTED','PREPARING','READY_FOR_PICKUP','COMPLETED'];
  const current = steps.indexOf(o.status);
  const expectedVersion = o.version;
  const hints = [
    money(o.totalPaise) + ' · Simulated UPI',
    'Pickup ' + slot(o.pickupWindow, o.event.timezone),
    'Kitchen queue · Stall ' + o.stallCodeSnapshot,
    'Collect at ' + o.vendorBooking.collectionPoint,
    'Order handed over',
  ];
  const times = [o.placedAt, o.acceptedAt, o.preparingAt, o.readyAt, o.completedAt];
  return <div className="phone"><Header back={'/events/' + o.event.slug} caption={'#' + o.orderCode} title="Live order status"/>
    <main className="stack">{action.feedback}<Card className={current === 2 ? "tinted preparing" : "tinted"}>
      <div className="between"><Badge><CookingPot/>{label(o.status)}</Badge>{slot(o.pickupWindow, o.event.timezone)}</div>
      <h2>{o.vendorBooking.vendor.displayName}</h2><p>Stall {o.stallCodeSnapshot} · {o.vendorBooking.collectionPoint}</p>
    </Card>
    {o.pickupPin && current >= 0 && current < 4 && <Card className="pin">
      <small>Pickup PIN</small>{o.pickupPin}<small>Show at Stall {o.stallCodeSnapshot} · {o.vendorBooking.collectionPoint}</small>
    </Card>}
    {current >= 0 && <Card><h2>Order progress</h2>{steps.map((s,i) =>
      <div className={'step row ' + (i <= current ? 'done' : '')} key={s}>
        {i > current ? <Circle/> : i === current && i === 2 ? <CookingPot/> : <BadgeCheck/>}
        <div><strong>{label(s)}</strong><small>{hints[i]}{times[i] && ' · ' + new Date(times[i]!).toLocaleTimeString('en-US', {
          hour: 'numeric', minute: '2-digit', timeZone: o.event.timezone,
        })}</small></div>
      </div>)}</Card>}
    <Card><h2>Order details</h2>{o.items.map(i => <div className="between" key={i.eventMenuItemId}>{i.quantity}× {i.itemNameSnapshot}<span>{money(i.lineTotalPaise)}</span></div>)}
      <strong className="line between">{label(o.paymentStatus)}<span>{money(o.totalPaise)}</span></strong></Card>
    {o.pickupPin && current === 0 && <Button className="secondary" disabled={action.pending} onClick={() => action.run(() =>
      read(api.POST('/api/v1/orders/{orderCode}/cancel', { params, body: { expectedVersion } })))}>Cancel order</Button>}
    {demo && o.isDemo && o.pickupPin && current === 3 && <label>Enter pickup PIN for demo handover
      <input inputMode="numeric" maxLength={4} value={pin} onChange={ev => setPin(ev.target.value)}/></label>}
    {demo && o.isDemo && o.pickupPin && current >= 0 && current < 4 && <Button disabled={action.pending || (current === 3 && !/^[0-9]{4}$/.test(pin))} onClick={() => action.run(() =>
      read(api.POST('/api/v1/orders/{orderCode}/demo-advance', { params, body: { expectedVersion, pickupPin: current === 3 ? pin : undefined } })))}>
      Simulate next · Demo</Button>}
    </main></div>;
}
