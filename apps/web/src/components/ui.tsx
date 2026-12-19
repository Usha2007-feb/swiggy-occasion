'use client';

import Link from 'next/link';
import { Check, CircleAlert, Tent, Store } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function Button({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={'btn ' + className} {...props} />;
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{children}</section>;
}

export function Badge({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={'badge ' + tone}>{tone === 'good' ? <Check/> : tone === 'bad' ? <CircleAlert/> : <i/>}{children}</span>;
}

export function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="scroll"><table><thead><tr>{headings.map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{children}</tbody></table></div>;
}

export function Tabs({ labels, current, select }: { labels: string[]; current: string; select: (v: string) => void }) {
  return <div className="tabs">{labels.map(label => <button key={label} aria-pressed={current === label}
    onClick={() => select(label)}>{label}</button>)}</div>;
}

export function Brand({ subtitle, vendor }: { subtitle: string; vendor?: boolean }) {
  return <Link className="brand" href="/"><span>{vendor ? <Store/> : <Tent/>}</span>
    <div><strong>Swiggy Occasion</strong><small>{subtitle}</small></div></Link>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function State({ query }: { query: { error: Error | null; refetch: () => unknown } }) {
  return query.error ? <div role="alert">{query.error.message} <button onClick={() => query.refetch()}>Retry</button></div>
    : <p role="status" className="empty">Loading…</p>;
}

export function Metric({ label, value, note, icon }: { label: string; value: ReactNode; note: ReactNode; icon: ReactNode }) {
  return <Card><div className="between"><strong>{label}</strong>{icon}</div><h2>{value}</h2><small>{note}</small></Card>;
}
