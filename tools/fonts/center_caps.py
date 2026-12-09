# Overpass puts its capitals ~0.1 em above the middle of the line, so every label needed extra padding on top to look centred.
# This rewrites the vertical metrics (same total height) so capitals sit exactly in the middle of the line box in every browser.
# It also fixes the middle dot (·): the font files class it as an accent mark, so it took no room ("63 ·Clerk").
# Run: pip install fonttools brotli; python3 tools/fonts/center_caps.py assets/fonts/overpass-*.woff2 (safe to run twice)
import sys
from fontTools.ttLib import TTFont
for fn in sys.argv[1:]:
    f = TTFont(fn); h, o = f['hhea'], f['OS/2']
    total = h.ascent - h.descent + h.lineGap   # 2532 for Overpass (em 2000)
    asc = round((total + o.sCapHeight) / 2)   # cap middle = line middle: asc - cap/2 = total/2
    desc = asc - total
    h.ascent, h.descent, h.lineGap = asc, desc, 0
    o.sTypoAscender, o.sTypoDescender, o.sTypoLineGap = asc, desc, 0
    gdef = f['GDEF'].table if 'GDEF' in f else None
    if gdef and gdef.GlyphClassDef and gdef.GlyphClassDef.classDefs.get('periodcentered') == 3: gdef.GlyphClassDef.classDefs['periodcentered'] = 1
    f.save(fn); print(fn, 'ascent', asc, 'descent', desc)
