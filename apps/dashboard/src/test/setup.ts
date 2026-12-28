import '@testing-library/jest-dom/vitest';

// Les tests de pages saisissent les dates comme dans un champ natif ; le calendrier Suppernote
// a son propre test (components/ui/date-field.test.tsx).
vi.mock('@/components/ui/date-field', async () => {
  const { createElement } = await import('react');
  return {
    DateField: ({
      withTime,
      onChange,
      clearable: _clearable,
      ...props
    }: {
      withTime?: boolean;
      clearable?: boolean;
      onChange: (value: string) => void;
    }) =>
      createElement('input', {
        ...props,
        type: withTime ? 'datetime-local' : 'date',
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      }),
  };
});
