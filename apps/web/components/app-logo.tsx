import Link from 'next/link';

import { cn } from '@kit/ui/utils';

/**
 * QualityPilot mark: a gauge ring with a needle, drawn with the accent token,
 * next to the product name set in the interface typeface.
 */
function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={cn('size-6 shrink-0', className)}
    >
      <rect width="24" height="24" rx="6" className={'fill-primary'} />
      <circle
        cx="12"
        cy="12"
        r="6"
        fill="none"
        strokeWidth="2"
        className={'stroke-primary-foreground'}
      />
      <path
        d="M12 12 L17.5 17.5"
        strokeWidth="2"
        strokeLinecap="round"
        className={'stroke-primary-foreground'}
      />
    </svg>
  );
}

function LogoImage({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark />
      <span
        className={
          'text-foreground text-base font-semibold tracking-tight group-data-[minimized=true]/sidebar-wrapper:hidden'
        }
      >
        QualityPilot
      </span>
    </span>
  );
}

export function AppLogo({
  href,
  label,
  className,
}: {
  href?: string | null;
  className?: string;
  label?: string;
}) {
  if (href === null) {
    return <LogoImage className={className} />;
  }

  return (
    <Link aria-label={label ?? 'QualityPilot home'} href={href ?? '/home'}>
      <LogoImage className={className} />
    </Link>
  );
}
