import { useState, type ReactNode } from 'react';
import { Section } from '../../../ui';

/** A group of a side panel, open until the person folds it. */
export function Fold({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return <Section title={title} open={open} onToggle={setOpen} className="fb-fold">{children}</Section>;
}
