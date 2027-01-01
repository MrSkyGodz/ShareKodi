"""Builds the Kodi add-ons and the Kodi repository that GitHub Pages serves.

    python tools/build_kodi_zip.py

For every add-on folder under kodi/ (the helper and the repository add-on):
  dist/<id>-<version>.zip                    for "Install from zip file" by hand
  docs/zips/<id>/<id>-<version>.zip          what the repository add-on downloads
Plus:
  docs/addons.xml, docs/addons.xml.md5       the repository index Kodi reads
  docs/repository.sharekodi-<version>.zip    the one zip a user installs to add the repository
  docs/index.html                            plain link list: Kodi's file browser reads
  docs/privacy.html                          copied from site/: the store's privacy policy
                                             the links, people get a short guide

Kodi needs the add-on folder at the top of each zip and forward slashes in the entry
names, so the zips are written with zipfile instead of a Windows archiver.
"""
import hashlib
import os
import re
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KODI = os.path.join(ROOT, 'kodi')
DIST = os.path.join(ROOT, 'dist')
DOCS = os.path.join(ROOT, 'docs')
REPO_ID = 'repository.sharekodi'


def version_of(addon_xml):
    return re.search(r'<addon[^>]*\bversion="([^"]+)"', addon_xml).group(1)


def write_zip(src, addon_id, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for folder, dirs, files in os.walk(src):
            dirs[:] = sorted(d for d in dirs if d != '__pycache__')
            for name in sorted(files):
                if name.endswith('.pyc'):
                    continue
                path = os.path.join(folder, name)
                z.write(path, addon_id + '/' + os.path.relpath(path, src).replace(os.sep, '/'))


def main():
    shutil.rmtree(DOCS, ignore_errors=True)
    os.makedirs(DOCS)
    # static pages (privacy policy) are kept in site/ and copied in
    site = os.path.join(ROOT, 'site')
    if os.path.isdir(site):
        for name in os.listdir(site):
            shutil.copy2(os.path.join(site, name), os.path.join(DOCS, name))
    entries = []
    versions = {}
    for addon_id in sorted(os.listdir(KODI)):
        src = os.path.join(KODI, addon_id)
        if not os.path.isfile(os.path.join(src, 'addon.xml')):
            continue
        shutil.copyfile(os.path.join(ROOT, 'extension', 'icons', 'icon128.png'), os.path.join(src, 'icon.png'))
        with open(os.path.join(src, 'addon.xml'), encoding='utf-8') as f:
            xml = f.read()
        version = versions[addon_id] = version_of(xml)
        name = '%s-%s.zip' % (addon_id, version)

        write_zip(src, addon_id, os.path.join(DIST, name))
        write_zip(src, addon_id, os.path.join(DOCS, 'zips', addon_id, name))
        # the repository also serves each add-on's icon next to its zip
        shutil.copyfile(os.path.join(src, 'icon.png'), os.path.join(DOCS, 'zips', addon_id, 'icon.png'))
        entries.append(re.sub(r'^<\?xml[^>]*\?>\s*', '', xml).strip())
        print('built', name)

    addons_xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<addons>\n%s\n</addons>\n' % '\n'.join(entries)
    with open(os.path.join(DOCS, 'addons.xml'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(addons_xml)
    with open(os.path.join(DOCS, 'addons.xml.md5'), 'w', encoding='ascii', newline='\n') as f:
        f.write(hashlib.md5(addons_xml.encode('utf-8')).hexdigest())

    repo_zip = '%s-%s.zip' % (REPO_ID, versions[REPO_ID])
    shutil.copyfile(os.path.join(DOCS, 'zips', REPO_ID, repo_zip), os.path.join(DOCS, repo_zip))
    with open(os.path.join(DOCS, 'index.html'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(INDEX.format(repo_zip=repo_zip))
    # GitHub Pages: serve the files as they are, no Jekyll processing
    open(os.path.join(DOCS, '.nojekyll'), 'w').close()
    print('docs/ ready:', repo_zip)


# Kodi lists the <a> links of this page as files when it is added as a source,
# so the only link on it is the repository zip.
INDEX = """<!DOCTYPE html>
<html lang="tr">
<head><meta charset="utf-8"><title>ShareKodi Kodi repository</title></head>
<body>
<h1>ShareKodi</h1>
<p>Kodi'de: Ayarlar &rarr; Dosya y&ouml;neticisi &rarr; Kaynak ekle &rarr; bu sayfan&#305;n adresi.
Sonra Eklentiler &rarr; Zip dosyas&#305;ndan y&uuml;kle &rarr; ShareKodi &rarr; a&#351;a&#287;&#305;daki dosya.</p>
<p>In Kodi: Settings &rarr; File manager &rarr; Add source &rarr; this page's address.
Then Add-ons &rarr; Install from zip file &rarr; ShareKodi &rarr; the file below.</p>
<p><a href="{repo_zip}">{repo_zip}</a></p>
</body>
</html>
"""

if __name__ == '__main__':
    main()
