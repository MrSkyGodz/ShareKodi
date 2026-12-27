"""Builds dist/plugin.video.sharekodi-<version>.zip, installable with Kodi's "Install from zip file".

Kodi needs the add-on folder at the top of the zip and forward slashes in the entry names,
so the zip is written here with zipfile instead of a Windows archiver.

    python tools/build_kodi_zip.py
"""
import os
import re
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADDON = 'plugin.video.sharekodi'
SRC = os.path.join(ROOT, 'kodi', ADDON)


def main():
    shutil.copyfile(os.path.join(ROOT, 'icons', 'icon128.png'), os.path.join(SRC, 'icon.png'))
    with open(os.path.join(SRC, 'addon.xml'), encoding='utf-8') as f:
        version = re.search(r'<addon[^>]*\bversion="([^"]+)"', f.read()).group(1)

    os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
    out = os.path.join(ROOT, 'dist', '%s-%s.zip' % (ADDON, version))
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for folder, dirs, files in os.walk(SRC):
            dirs[:] = [d for d in dirs if d != '__pycache__']
            for name in files:
                if name.endswith('.pyc'):
                    continue
                path = os.path.join(folder, name)
                arc = ADDON + '/' + os.path.relpath(path, SRC).replace(os.sep, '/')
                z.write(path, arc)
    print(out)
    with zipfile.ZipFile(out) as z:
        for n in z.namelist():
            print('  ' + n)


if __name__ == '__main__':
    main()
