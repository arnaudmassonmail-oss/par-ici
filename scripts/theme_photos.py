# Photothèque des thèmes : les photos d'illustration des sorties qui n'ont pas d'image à elles.
#   python3 scripts/theme_photos.py candidates  → cherche des photos libres (Openverse) pour chaque thème et
#       écrit des planches-contacts numérotées dans scripts/theme-candidates/ (pour les choisir à l'œil).
#   python3 scripts/theme_photos.py build       → télécharge les photos retenues dans scripts/theme-choices.json,
#       les recadre (1200 × 800) dans public/img/themes/ et écrit public/themes.js (fichiers et crédits).
# Lancé par .github/workflows/theme-photos.yml. Demande Pillow.
import io, json, os, sys, time, urllib.parse, urllib.request
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {'User-Agent': 'par-ici/1.0 (https://github.com/arnaudmassonmail-oss/par-ici)'}
# Theme → search words (English gives Openverse far more results).
THEMES = {
    'noel': 'christmas market night lights', 'halloween': 'halloween pumpkins', 'fete': 'festival confetti party',
    'chorale': 'choir singing', 'jazz': 'jazz saxophone concert', 'rock': 'rock concert stage lights',
    'classique': 'orchestra concert violin', 'fanfare': 'brass band street', 'danse': 'folk dance festival',
    'cirque': 'circus performance', 'jeux': 'board game dice table', 'theatre': 'theatre stage actors',
    'lecture': 'children books library reading', 'atelier': 'craft workshop hands', 'brocante': 'flea market stall',
    'vin': 'wine tasting glasses', 'biere': 'craft beer glasses', 'huitres': 'oysters platter', 'crepes': 'crepes',
    'producteurs': 'farmers market vegetables', 'repas': 'festive dinner table', 'course': 'running race runners',
    'rando': 'hiking trail countryside', 'velo': 'cycling countryside road', 'piscine': 'swimming pool',
    'patin': 'ice skating rink', 'foot': 'football match', 'basket': 'basketball game', 'handball': 'handball match',
    'rugby': 'rugby match', 'tennis': 'tennis court', 'cheval': 'horse riding', 'peche': 'fishing river',
    'photo': 'photography exhibition', 'peinture': 'art gallery paintings', 'champignons': 'mushrooms forest',
    'nature': 'garden flowers', 'oiseaux': 'birds', 'ferme': 'farm goats', 'astronomie': 'night sky stars',
    'chateau': 'medieval castle', 'conference': 'conference speaker audience', 'solidarite': 'charity volunteers',
    'enfants': 'children playing outdoors', 'cinema': 'cinema theater seats', 'concert': 'concert crowd lights',
    'expo': 'museum exhibition visitors', 'marche': 'market stalls town square', 'sport': 'sports stadium',
    'spectacle': 'stage performance spotlight', 'famille': 'family picnic park'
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


def search(q):
    params = urllib.parse.urlencode({'q': q, 'license': 'cc0,pdm,by,by-sa', 'category': 'photograph', 'aspect_ratio': 'wide',
                                     'size': 'large', 'mature': 'false', 'page_size': 20})
    data = json.loads(get('https://api.openverse.org/v1/images/?' + params))
    return [r for r in data.get('results', []) if (r.get('width') or 0) >= 1000]


def candidates():
    out_dir = os.path.join(ROOT, 'scripts/theme-candidates')
    os.makedirs(out_dir, exist_ok=True)
    found = {}
    font = ImageFont.load_default()
    for theme, q in THEMES.items():
        try:
            results = search(q)[:PER_THEME]
        except Exception as e:
            print(theme, 'recherche impossible :', e)
            continue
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
            im = ImageOps.fit(im, (1200, 800))
            name = f'{theme}-{n + 1}.jpg'
            im.save(os.path.join(img_dir, name), quality=78, optimize=True, progressive=True)
            lic = LICENSES.get(r.get('license'), (r.get('license') or '').upper())
            if r.get('license_version') and r.get('license') in ('by', 'by-sa'):
                lic += ' ' + r['license_version']
            themes.setdefault(theme, []).append({'f': 'img/themes/' + name, 'by': (r.get('creator') or 'auteur inconnu')[:60], 'lic': lic, 'src': r.get('foreign_landing_url') or ''})
            print('gardée :', name)
    with open(os.path.join(ROOT, 'public/themes.js'), 'w') as f:
        f.write('// Photothèque des thèmes : photos libres (Openverse) choisies à la main, écrites par scripts/theme_photos.py.\n')
        f.write('// Une sortie sans image à elle prend une photo de son thème, affichée comme « photo d\'illustration ».\n')
        f.write('const THEME_PHOTOS = ' + json.dumps(themes, ensure_ascii=False, indent=1) + ';\n')


if __name__ == '__main__':
    {'candidates': candidates, 'build': build}[sys.argv[1]]()
