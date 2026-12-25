import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings } from 'lucide-react';

interface TopNavBarProps {
  activePage: number;
  onSelectPage: (index: number) => void;
  pageLabels: string[];
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export default function TopNavBar({ activePage, onSelectPage, pageLabels }: TopNavBarProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timeout = window.setTimeout(tick, 1000 - (Date.now() % 1000));
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(timeout);
      window.clearInterval(interval);
    };
  }, []);

  return (
    <header className="relative z-10 flex h-[52px] w-full shrink-0 items-stretch justify-between border-b border-white/15 bg-[#060809]/70 px-3 backdrop-blur-xl text-white">
      <nav aria-label="Dashboard pages" className="flex min-w-0 flex-1 items-stretch gap-1">
        {pageLabels.map((label, index) => {
          const isActive = index === activePage;
          return (
            <button
              key={label}
              type="button"
              onClick={() => onSelectPage(index)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-w-[72px] items-center justify-center rounded-none px-3.5 text-[14px] font-semibold transition-colors duration-fast border-b-2 text-white/75 hover:text-white hover:bg-white/[0.08] active:bg-white/[0.14] ${
                isActive ? 'text-white border-[#04b488]' : 'border-transparent'
              }`}
            >
              {label}
            </button>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-3">
        <div
          className="flex items-center gap-1.5"
          role="status"
          aria-label={`Page ${activePage + 1} of ${Math.max(1, pageLabels.length)}`}
        >
          {pageLabels.map((label, index) => (
            <span
              key={label}
              aria-hidden="true"
              className={`block rounded-full transition-all duration-base ${
                index === activePage ? 'h-2 w-2 bg-[#04b488]' : 'h-1.5 w-1.5 bg-white/30'
              }`}
            />
          ))}
        </div>

        <time
          className="text-white tabular-nums whitespace-nowrap text-[15px] font-semibold"
          dateTime={now.toISOString()}
          aria-live="off"
        >
          {formatClock(now)}
        </time>

        <Link
          to="/admin"
          aria-label="Admin Settings"
          title="Admin Settings"
          className="flex h-11 w-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[12px] border border-white/15 bg-white/[0.08] text-white transition-colors duration-fast hover:bg-white/[0.16]"
        >
          <Settings aria-hidden="true" size={20} strokeWidth={1.9} />
        </Link>
      </div>
    </header>
  );
}
