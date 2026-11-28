"""Register the two new classic-script assets without changing local version/build."""
from pathlib import Path
import re
import sys

from bump_version import apply

ROOT = Path(__file__).resolve().parents[2]
ANCHOR = 'web/features/infrastructure/obstacle_models.js'
ASSETS = ('web/features/infrastructure/obstacle_batch_meshes.generated.js',
          'web/features/infrastructure/obstacle_batches.js')


def plan(root):
    path = root / 'pubspec.yaml'
    text = path.read_text(encoding='utf-8')
    pattern = re.compile(r'^([ \t]*)- ' + re.escape(ANCHOR) + r'[ \t]*$', re.M)
    matches = list(pattern.finditer(text))
    if len(matches) != 1:
        raise ValueError('Expected exactly one existing obstacle_models.js asset registration.')
    anchor = matches[0]
    missing = [name for name in ASSETS if not re.search(r'^\s*- ' + re.escape(name) + r'\s*$', text, re.M)]
    for name in ASSETS:
        if not (root / name).is_file():
            raise ValueError('Missing patch asset: ' + name)
    if not missing:
        return {}
    return {'pubspec.yaml': text[:anchor.start()] + ''.join(f'{anchor[1]}- {name}\n' for name in missing) + text[anchor.start():]}


if __name__ == '__main__':
    try:
        changes = plan(ROOT)
        apply(ROOT, changes)
        print('Obstacle batch assets registered.' if changes else 'Obstacle batch assets already registered.')
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        raise SystemExit(1)
