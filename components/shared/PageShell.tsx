import { Header } from '@/components/layout/Header';

interface PageShellProps {
  title: string;
  activePath?: string;
  children: React.ReactNode;
}

export default function PageShell({ children }: PageShellProps) {
  return (
    <div className="ds-page min-h-screen">
      <Header />
      {children}
    </div>
  );
}
