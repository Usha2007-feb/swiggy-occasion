'use client';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LayoutDashboard, Store, CalendarPlus, QrCode, ClipboardList, Utensils, Wallet } from 'lucide-react';
import { Brand } from './ui';
import { useSession } from '../lib/session';

export function Portal({ children, eventId, slug, vendor, bookingId, vendorId }: {
  children: ReactNode; eventId?: string; slug?: string; vendor?: string; bookingId?: string; vendorId?: string;
}) {
  const path = usePathname();
  const { user } = useSession();
  const base = '/organiser/events/' + eventId;
  const query = '?vendorId=' + vendorId + (bookingId ? '&bookingId=' + bookingId : '');
  const links = vendorId ? [
    { text: 'Live orders', href: bookingId && '/vendor/events/' + bookingId + '/orders' + query, icon: ClipboardList },
    { text: 'Menu & requests', href: '/vendor/menu-requests' + query, icon: Utensils },
    { text: 'Profile & payouts', href: '/vendor/profile-settlement' + query, icon: Wallet },
  ] : [
    { text: 'Event overview', href: eventId ? base : '/', icon: LayoutDashboard },
    { text: 'Vendor discovery', href: eventId && base + '/vendors', icon: Store },
    { text: 'Create & publish', href: eventId ? base + '/publish' : '/organiser/events/new', icon: CalendarPlus },
    { text: 'Public food page', href: slug && '/events/' + slug, icon: QrCode },
  ];
  return <div className="portal"><aside>
    <Brand subtitle={vendorId ? 'Vendor Partner' : 'Organiser Portal'} vendor={!!vendorId}/>
    <nav>{links.map(({ href, text, icon: Icon }) => href && <Link key={text} href={href}
      aria-current={path === href.split('?')[0] ? 'page' : undefined}><Icon/>{text}</Link>)}</nav>
    <Link href="/" className="identity"><strong>{vendor || user?.fullName}</strong><small>Switch event or account</small></Link>
  </aside><main className="stack">{children}</main></div>;
}
