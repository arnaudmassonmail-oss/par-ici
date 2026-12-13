# Photothèque des thèmes : les photos d'illustration des sorties qui n'ont pas d'image à elles.
#   python3 scripts/theme_photos.py candidates  → cherche des photos libres (Openverse) pour chaque thème et
#       écrit des planches-contacts numérotées dans scripts/theme-candidates/ (pour les choisir à l'œil).
#   python3 scripts/theme_photos.py build       → télécharge les photos retenues dans scripts/theme-choices.json,
#       les recadre (1000 × 667, plus une vignette 240 × 160) dans public/img/themes/ et écrit public/themes.js (fichiers et crédits).
# Lancé par .github/workflows/theme-photos.yml. Demande Pillow.
import io, json, os, sys, time, urllib.parse, urllib.request
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {'User-Agent': 'par-ici/1.0 (https://github.com/arnaudmassonmail-oss/par-ici)'}
# Theme → search words, tried in turn (English gives Openverse far more results).
THEMES = {
    'noel': ['christmas market', 'christmas lights', 'christmas decorations'], 'halloween': ['halloween pumpkins'],
    'fete': ['party celebration', 'festival crowd', 'confetti'], 'chorale': ['choir', 'singers concert'],
    'jazz': ['jazz', 'saxophone'], 'rock': ['rock concert'], 'classique': ['orchestra', 'violin concert', 'classical music'],
    'fanfare': ['brass band', 'trumpet band'], 'danse': ['dancers', 'dance performance', 'ballroom dance'],
    'cirque': ['circus'], 'jeux': ['board game', 'dice', 'playing cards'], 'theatre': ['theatre', 'theater stage', 'actors stage'],
    'lecture': ['books', 'library', 'reading book'], 'atelier': ['crafts', 'handmade', 'workshop'],
    'brocante': ['flea market', 'antiques', 'vintage market'], 'vin': ['wine tasting', 'wine glasses'], 'biere': ['craft beer'],
    'huitres': ['oysters', 'seafood platter'], 'crepes': ['crepes'], 'producteurs': ['farmers market vegetables'],
    'repas': ['dinner table', 'meal friends', 'food table'], 'course': ['running race', 'marathon', 'runners'],
    'rando': ['hiking', 'hikers', 'trail walking'], 'velo': ['cycling', 'bicycle', 'cyclist'], 'piscine': ['swimming pool'],
    'patin': ['ice skating'], 'foot': ['football match'], 'basket': ['basketball'], 'handball': ['handball', 'indoor sport'],
    'rugby': ['rugby'], 'tennis': ['tennis'], 'cheval': ['horse riding'], 'peche': ['fishing river'],
    'photo': ['photography exhibition', 'camera photographer'], 'peinture': ['art gallery paintings', 'painting artist'],
    'champignons': ['mushrooms forest'], 'nature': ['garden flowers', 'nature landscape'], 'oiseaux': ['birds'],
    'ferme': ['farm goats', 'farm animals'], 'astronomie': ['night sky stars'], 'chateau': ['medieval castle'],
    'conference': ['conference', 'lecture hall', 'speaker audience'], 'solidarite': ['volunteers', 'charity'],
    'enfants': ['children playing', 'kids outdoors'], 'cinema': ['cinema theater', 'movie theater'],
    'concert': ['concert crowd', 'concert stage'], 'expo': ['museum', 'exhibition', 'art gallery visitors'],
    'marche': ['street market', 'market stall', 'market'], 'sport': ['sports stadium', 'sport'],
    'spectacle': ['stage performance', 'show stage lights'], 'famille': ['family park', 'family picnic']
}
PER_THEME = 8


def get(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except Exception as e:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def search(queries, want):
    """Wide photos of at least 1000 px, the strictest filters first, without duplicates."""
    out, seen = [], set()
    for strict in ({'size': 'large', 'aspect_ratio': 'wide'}, {'aspect_ratio': 'wide'}, {}):
        for q in queries:
            params = urllib.parse.urlencode({'q': q, 'license': 'cc0,pdm,by,by-sa', 'category': 'photograph', 'mature': 'false', 'page_size': 20, **strict})
            try:
                data = json.loads(get('https://api.openverse.org/v1/images/?' + params))
            except Exception as e:
                print(q, 'recherche impossible :', e)
                continue
            for r in data.get('results', []):
                w, h = r.get('width') or 0, r.get('height') or 0
                key = (w, h, r.get('creator'))
                if w >= 1000 and w > h * 1.15 and r['id'] not in seen and key not in seen:
                    seen.update([r['id'], key])
                    out.append(r)
            time.sleep(1)
            if len(out) >= want:
                return out[:want]
    return out


def candidates():
    out_dir = os.path.join(ROOT, 'scripts/theme-candidates')
    os.makedirs(out_dir, exist_ok=True)
    found = {}
    font = ImageFont.load_default()
    for theme, q in THEMES.items():
        results = search(q, PER_THEME)
        found[theme] = [{k: r.get(k) for k in ('id', 'url', 'title', 'creator', 'license', 'license_version', 'foreign_landing_url', 'width', 'height')} for r in results]
        sheet = Image.new('RGB', (4 * 320, 2 * 230), 'white')
        for i, r in enumerate(results):
            try:
                im = Image.open(io.BytesIO(get(f"https://api.openverse.org/v1/images/{r['id']}/thumb/"))).convert('RGB')
                im = ImageOps.fit(im, (310, 200))
                x, y = (i % 4) * 320 + 5, (i // 4) * 230 + 5
                sheet.paste(im, (x, y))
                d = ImageDraw.Draw(sheet)
                d.rectangle([x, y, x + 26, y + 20], fill='black')
                d.text((x + 8, y + 4), str(i), fill='white', font=font)
                d.text((x, y + 204), f"{(r.get('license') or '').upper()} {r.get('width')}x{r.get('height')}", fill='black', font=font)
            except Exception as e:
                print(theme, i, 'vignette impossible :', e)
            time.sleep(0.5)
        sheet.save(os.path.join(out_dir, f'{theme}.jpg'), quality=70)
        print(theme, len(results), 'candidates')
        time.sleep(1)
    with open(os.path.join(out_dir, 'candidates.json'), 'w') as f:
        json.dump(found, f, ensure_ascii=False, indent=1)


LICENSES = {'cc0': 'CC0', 'pdm': 'domaine public', 'by': 'CC BY', 'by-sa': 'CC BY-SA'}


def build():
    cands = json.load(open(os.path.join(ROOT, 'scripts/theme-candidates/candidates.json')))
    choices = json.load(open(os.path.join(ROOT, 'scripts/theme-choices.json')))
    img_dir = os.path.join(ROOT, 'public/img/themes')
    os.makedirs(img_dir, exist_ok=True)
    themes = {}
    for theme, picks in choices.items():
        for n, i in enumerate(picks):
            r = cands[theme][i]
            try:
                im = Image.open(io.BytesIO(get(r['url']))).convert('RGB')
            except Exception as e:
                print(theme, i, 'téléchargement impossible :', e)
                continue
            im = ImageOps.fit(im, (1000, 667))
            name = f'{theme}-{n + 1}.jpg'
            im.save(os.path.join(img_dir, name), quality=74, optimize=True, progressive=True)
            # A small copy for the list's thumbnails.
            im.resize((240, 160), Image.LANCZOS).save(os.path.join(img_dir, f'{theme}-{n + 1}-s.jpg'), quality=72, optimize=True)
            lic = LICENSES.get(r.get('license'), (r.get('license') or '').upper())
            if r.get('license_version') and r.get('license') in ('by', 'by-sa'):
                lic += ' ' + r['license_version']
            themes.setdefault(theme, []).append({'f': 'img/themes/' + name, 's': 'img/themes/' + name.replace('.jpg', '-s.jpg'), 'by': (r.get('creator') or 'auteur inconnu')[:60], 'lic': lic, 'src': r.get('foreign_landing_url') or ''})
            print('gardée :', name)
    with open(os.path.join(ROOT, 'public/themes.js'), 'w') as f:
        f.write('// Photothèque des thèmes : photos libres (Openverse) choisies à la main, écrites par scripts/theme_photos.py.\n')
        f.write('// Une sortie sans image à elle prend une photo de son thème, affichée comme « photo d\'illustration ».\n')
        f.write('const THEME_PHOTOS = ' + json.dumps(themes, ensure_ascii=False, indent=1) + ';\n')


if __name__ == '__main__':
    {'candidates': candidates, 'build': build}[sys.argv[1]]()
