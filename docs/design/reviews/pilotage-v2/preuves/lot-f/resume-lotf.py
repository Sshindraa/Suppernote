import json
from pathlib import Path
import sys

base = Path(__file__).resolve().parent

for mode in ('avant', 'apres'):
    log = json.loads((base / f'revue-{mode}.json').read_text())
    c = log['checks']
    print(f'== revue-{mode}.json ==')
    print('generatedAt:', log.get('generatedAt'))
    print('frames:', len(log['frames']), '| totalFrames:', c.get('totalFrames'))
    print('overflow:', c.get('overflow'))
    print('timeControls:', c.get('timeControls'))
    print('fixtureTextLeak:', c.get('fixtureTextLeak'))
    print('euroIssues:', c.get('euroIssues'))
    print('lowContrastFrames:', [(f['file'], f['count']) for f in c.get('lowContrastFrames', [])])
    print('forbiddenDom:', c.get('forbiddenDom'))
    if mode == 'apres':
        print('reducedMotion:', c.get('reducedMotion'))
    print('bottomBar:', c.get('bottomBar'))
    st = c.get('smallTargetsMobile', [])
    print('smallTargetsMobile frames:', [(f['file'], f['count']) for f in st if f.get('count')][:8])
    print('network:', log.get('network', {}).get('proxyRequests'), 'writes:', log.get('network', {}).get('writes'))
    print()

v = json.loads((base / 'verifs-lotf.json').read_text())
print('== verifs-lotf.json ==')
for row in v['barClearance']:
    print('barClearance', row['viewport'], row['theme'], 'clearance=', row['clearance'], 'atBottom=', row['atBottom'], 'scrollWidth/innerWidth=', row['scrollWidth'], '/', row['innerWidth'])
print('keyboard tabOrder:', {k: v['keyboard']['tabOrder'][k] for k in ('totalStops', 'mainStops', 'withoutVisibleFocusRing')})
print('keyboard timeline:', v['keyboard']['timeline'])
print('keyboard period:', v['keyboard']['period'])
print('keyboard periodRings:', v['keyboard']['periodRings'])
for row in v['stress']:
    print('stress', row['viewport'], row['theme'], 'scrollWidth/innerWidth=', row['scrollWidth'], '/', row['innerWidth'],
          'amounts=', [(a['text'], a['clipped'], a['lines']) for a in row['amounts']])
print()

p = json.loads((base / 'probe-apres.json').read_text())
print('== probe-apres.json ==')
for key in ('mobile-390', 'mobile-375'):
    m = p[key]
    print(key, 'scrollLeft=', m['timeline']['scrollLeft'], 'visibleSlots=', m['visibleSlots'],
          'card=', (m['card']['top'], m['card']['bottom']), 'attentionTitle=', (m['attentionTitle']['top'], m['attentionTitle']['bottom']),
          'headerButtons=', [(b['label'], b['w'], b['h']) for b in m['headerButtons']])
print('desktop cards:', [(c['pLeft'], c['left']) for c in p['desktop']['cards']])
print('journalDesktop closeSize:', p['journalDesktop']['closeSize'], 'children:', [(c['tag'], c['top'], c['bottom']) for c in p['journalDesktop']['children']])
print('journalMobile closeSize:', p['journalMobile']['closeSize'], 'children:', [(c['tag'], c['top'], c['bottom']) for c in p['journalMobile']['children']])
print('ferme:', p['ferme'])
print('avantDejeuner emptyNote:', p['avantDejeuner']['emptyNote'])
print('tresCharge capsules:', [(c['text'], c['opacity'], c['parentOpacity']) for c in p['tresCharge']])
