import { DateField } from '@/components/ui/date-field';
import { cn } from '@/lib/utils';
import type { Meal, Service } from './campaign';

/** Date et midi ou soir : le service annoncé. */
export function ServicePicker({
  label = 'Date du service',
  min,
  clearable,
  value,
  onChange,
}: {
  label?: string;
  min: string;
  clearable?: boolean;
  value: Service;
  onChange: (next: Service) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="min-w-0 text-sm font-medium">
        {label}
        <DateField
          clearable={clearable}
          min={min}
          value={value.date}
          className="mt-2 h-11 min-w-0 dark:[color-scheme:dark]"
          onChange={(date) => onChange({ ...value, date })}
        />
      </label>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium">Service</legend>
        <div className="flex h-11 rounded-lg border border-border bg-muted/60 px-1">
          {(['midi', 'soir'] as const).map((meal: Meal) => (
            <button
              key={meal}
              type="button"
              aria-pressed={value.service === meal}
              className={cn(
                'flex-1 rounded-md text-sm font-medium transition-all duration-200',
                value.service === meal
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground',
              )}
              onClick={() => onChange({ ...value, service: meal })}
            >
              {meal === 'midi' ? 'Midi' : 'Soir'}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
