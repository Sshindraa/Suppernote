import { describe, expect, it } from 'vitest';
import { widgetStyles } from './widget-colors';
import { buildWidgetPreviewUrl } from './widget-preview-url';

describe('buildWidgetPreviewUrl', () => {
  it('targets the canonical dashboard widget on the current origin', () => {
    expect(buildWidgetPreviewUrl('chez-suppernote-demo', '#0f172a', '#f97316')).toBe(
      '/widget/chez-suppernote-demo?embedded=1&dashboardPreview=1&primary=0f172a&accent=f97316',
    );
  });

  it('encodes the slug and custom colors safely', () => {
    expect(buildWidgetPreviewUrl('chez suppernote', '#112233', '#aabbcc')).toBe(
      '/widget/chez%20suppernote?embedded=1&dashboardPreview=1&primary=112233&accent=aabbcc',
    );
  });
});

describe('Couleurs du formulaire', () => {
  it('adapte le contraste du texte aux deux couleurs du restaurant', () => {
    expect(widgetStyles(new URLSearchParams('primary=ffffee&accent=230211'))).toMatchObject({
      primary: { backgroundColor: '#ffffee', color: 'black' },
      accent: { backgroundColor: '#230211', color: 'white' },
    });
  });
  it('ignore les paramètres mal formés et préserve le thème des anciens scripts', () => {
    for (const query of [
      'primary=ff00ff',
      'primary=ff00ff&accent=12345678',
      'primary=invalid&accent=345566',
      'primary=0f172a&accent=f97316&embedded=1',
    ]) {
      expect(widgetStyles(new URLSearchParams(query))).toEqual({});
    }
  });
});
