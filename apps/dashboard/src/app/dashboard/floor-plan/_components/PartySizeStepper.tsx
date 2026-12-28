import { Minus, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** « − 4 + » au pouce : le groupe change de taille sans clavier. */
export function PartySizeStepper({
  value,
  min = 1,
  max,
  disabled = false,
  onChange,
  className,
  children,
}: {
  value: number;
  min?: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  className?: string;
  /** Ce qui s'affiche entre les deux boutons. */
  children: ReactNode;
}) {
  const step = (delta: number, label: string, Icon: typeof Plus) => (
    <Button
      type="button"
      variant="outline"
      className="size-11 shrink-0 p-0 transition-all duration-200"
      aria-label={label}
      disabled={disabled || value + delta < min || value + delta > max}
      onClick={() => onChange(value + delta)}
    >
      <Icon size={16} aria-hidden="true" />
    </Button>
  );
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {step(-1, 'Une personne de moins', Minus)}
      {children}
      {step(1, 'Une personne de plus', Plus)}
    </div>
  );
}
