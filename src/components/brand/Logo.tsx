import { cn } from '@/lib/utils';

interface LogoProps {
  size?: 'sm' | 'md';
  className?: string;
  /** Classes for the wordmark, such as hiding it on a narrow screen. */
  wordClassName?: string;
}

const SIZES = {
  sm: { mark: 'h-7 w-7', icon: 'h-4 w-4', text: 'text-base' },
  md: { mark: 'h-8 w-8', icon: 'h-5 w-5', text: 'text-lg' },
};

/**
 * FinnDraw's lockup, in the same style as the logistics frontend's logo: a primary-coloured
 * mark and the wordmark with the product name in the primary colour.
 */
export function Logo({ size = 'md', className, wordClassName }: LogoProps) {
  const dims = SIZES[size];
  return (
    <span className={cn('inline-flex items-center gap-2.5 font-bold tracking-tight', className)}>
      <span className={cn('inline-flex items-center justify-center rounded-[10px] bg-primary text-primary-foreground', dims.mark)} aria-hidden>
        <svg className={dims.icon} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 21V9l9-6 9 6v12" />
          <path d="M7 21v-8h10v8M7 17h10" />
        </svg>
      </span>
      <span className={cn(dims.text, 'leading-none text-foreground', wordClassName)}>
        Finn<span className="text-primary">Draw</span>
      </span>
    </span>
  );
}
