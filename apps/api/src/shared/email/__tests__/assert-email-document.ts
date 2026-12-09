const MARKER = '<!-- suppernote-email-layout:v1 -->';

function hasMeta(html: string, name: string, content: string): boolean {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedContent = content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `<meta\\b(?=[^>]*\\bname=["']${escapedName}["'])(?=[^>]*\\bcontent=["']${escapedContent}["'])[^>]*>`,
    'i',
  ).test(html);
}

/** Fail with an actionable reason when an email no longer matches the shared document contract. */
export function assertEmailDocument(html: string, label: string): void {
  const violations: string[] = [];

  if (!html.startsWith('<!doctype html>')) violations.push('must start with <!doctype html>');
  if (!html.includes('<html lang="fr">')) violations.push('must use <html lang="fr">');
  if (!/^<!doctype html>\s*<html lang="fr">\s*<!-- suppernote-email-layout:v1 -->/.test(html)) {
    violations.push(`must place ${MARKER} immediately after <html lang="fr">`);
  }
  if (!/<meta\b[^>]*\bcharset=["']utf-8["'][^>]*>/i.test(html)) {
    violations.push('must declare UTF-8 charset');
  }
  if (!/<title>[\s\S]*?<\/title>/i.test(html)) violations.push('must include a <title>');
  if (!hasMeta(html, 'viewport', 'width=device-width,initial-scale=1')) {
    violations.push('must declare the responsive viewport');
  }
  if (!hasMeta(html, 'color-scheme', 'light')) {
    violations.push('must declare color-scheme light');
  }
  if (!hasMeta(html, 'supported-color-schemes', 'light')) {
    violations.push('must declare supported-color-schemes light');
  }

  const attributeWidths = /\bwidth\s*=\s*["']\s*(\d+(?:\.\d+)?)\s*["']/gi;
  for (const match of html.matchAll(attributeWidths)) {
    if (Number(match[1]) > 480) violations.push(`fixed width attribute ${match[1]} is over 480px`);
  }

  const cssWidths = /(?<!max-)\bwidth\s*:\s*(\d+(?:\.\d+)?)\s*px/gi;
  for (const match of html.matchAll(cssWidths)) {
    if (Number(match[1]) > 480) violations.push(`fixed CSS width ${match[1]}px is over 480px`);
  }
  if (/\bmin-width\s*:/i.test(html)) violations.push('must not declare min-width');

  const fontSizes = /font-size\s*:\s*(\d+(?:\.\d+)?)\s*px/gi;
  for (const match of html.matchAll(fontSizes)) {
    const size = Number(match[1]);
    if (size === 0) {
      const tagStart = html.lastIndexOf('<', match.index);
      const tagEnd = html.indexOf('>', match.index);
      const tag = tagStart >= 0 && tagEnd >= 0 ? html.slice(tagStart, tagEnd + 1) : '';
      if (!/^<td\b/i.test(tag) || !/line-height\s*:\s*0(?:px)?(?:\s*;|\s*"|\s*$)/i.test(tag)) {
        violations.push('font-size:0 is allowed only on spacer cells with line-height:0');
      }
    } else if (size < 14) {
      violations.push(`font-size ${size}px is below 14px`);
    }
  }

  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt\s*=/i.test(match[0])) violations.push('every <img> must have an alt attribute');
  }

  if (violations.length > 0) throw new Error(`${label}: ${violations.join('; ')}`);
}
