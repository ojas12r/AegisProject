import type { Metadata } from 'next';
import { Desk } from '@/components/Desk';

export const metadata: Metadata = { title: 'Desk' };
export default function Page() {
  return <Desk />;
}
