export type WidgetColors = { primary: string; accent: string };
export const defaultColors: WidgetColors = { primary: '#1c1917', accent: '#746657' };

export function validColors(colors: unknown): colors is WidgetColors {
  if (!colors || typeof colors !== 'object' || !('primary' in colors) || !('accent' in colors))
    return false;
  return [colors.primary, colors.accent].every(
    (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
  );
}

// Contraste maximal entre les deux couleurs de texte possibles.
export function colorStyle(backgroundColor: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(backgroundColor.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
  return {
    backgroundColor,
    borderColor: backgroundColor,
    color: luminance > 0.179 ? 'black' : 'white',
  };
}

export function widgetStyles(params: URLSearchParams) {
  const primary = '#' + params.get('primary');
  const accent = '#' + params.get('accent');
  // Ces valeurs étaient envoyées systématiquement par les anciens scripts et ignorées.
  if (
    !validColors({ primary, accent }) ||
    (params.get('embedded') === '1' &&
      params.get('dashboardPreview') !== '1' &&
      primary === '#0f172a' &&
      accent === '#f97316')
  )
    return {};
  return { primary: colorStyle(primary), accent: colorStyle(accent) };
}
