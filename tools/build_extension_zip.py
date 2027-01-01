"""Builds the Chrome Web Store upload: dist/sharekodi-extension-<version>.zip

Only the files the extension needs: no Kodi add-ons, docs, tools or notes.
"""
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, 'extension')
FILES = ['manifest.json', 'background.js', 'i18n.js', 'videosize.js', 'langprefs.js', 'finds.js', 'kodicore.js',
         'popup.html', 'popup.css', 'popup.js',
         'options.html', 'options.css', 'options.js', 'discover.js', 'helpersetup.js']
FOLDERS = ['content', 'icons', '_locales', 'live']
SKIP = {'live/test.html'}  # developer test page


def main():
    with open(os.path.join(EXT, 'manifest.json'), encoding='utf-8') as f:
        version = json.load(f)['version']
    out_dir = os.path.join(ROOT, 'dist')
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, 'sharekodi-extension-%s.zip' % version)
    names = list(FILES)
    for folder in FOLDERS:
        for base, dirs, files in os.walk(os.path.join(EXT, folder)):
            dirs[:] = [d for d in dirs if not d.startswith('.')]  # tool state such as .omc
            for name in files:
                rel = os.path.relpath(os.path.join(base, name), EXT).replace(os.sep, '/')
                if rel not in SKIP:
                    names.append(rel)
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in sorted(names):
            z.write(os.path.join(EXT, name), name)
        z.write(os.path.join(ROOT, 'LICENSE'), 'LICENSE')
    print('built', os.path.relpath(out, ROOT), '(%d files)' % (len(names) + 1))


if __name__ == '__main__':
    main()
