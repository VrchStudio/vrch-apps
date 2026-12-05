import json,hashlib,sys,zipfile,pathlib
slug=sys.argv[3]
srcdir=pathlib.Path(sys.argv[1]); dest=pathlib.Path(sys.argv[2]);dest.mkdir(exist_ok=True,parents=True)
cat=json.loads(pathlib.Path('catalog/playground.json').read_text())
entry=next(x for x in cat['apps'] if x['slug']==slug)
pkg,=list((srcdir/'dist'/slug).glob('*.vrchapp'))
sha=lambda b:hashlib.sha256(b).hexdigest()
with zipfile.ZipFile(pkg) as z:
    v=json.loads(z.read('app.json'))['version'];bundle=sha(pkg.read_bytes());fake=bundle[:40]
    files=[]
    for path in sorted(z.namelist()):
        b=z.read(path); files.append(dict(path=path,size=len(b),sha256=sha(b)))
        d=dest/'github'/fake/'apps'/slug/'src'/path;d.parent.mkdir(parents=True,exist_ok=True);d.write_bytes(b)
listing=json.loads((pathlib.Path('catalog/assets')/(entry['assets']['files']['sha256']+'.json')).read_text())
revision=entry['revision'] if v in ('0.9.0','0.3.0') else json.loads((srcdir/'dist'/slug/'release.json').read_text())['revision']
listing.update(files=files,version=v,revision=revision,packageDigest=bundle,base=f'https://raw.githubusercontent.com/VrchStudio/vrch-apps/{fake}/apps/{slug}/src/')
listingbytes=json.dumps(listing,separators=(',',':')).encode();h=sha(listingbytes)
assets=dest/'github/main/catalog/assets';assets.mkdir(parents=True,exist_ok=True);(assets/(h+'.json')).write_bytes(listingbytes)
entry.update(version=v,revision=revision,packageDigest=bundle,size=pkg.stat().st_size)
entry['assets']['files'].update(url=f'https://raw.githubusercontent.com/VrchStudio/vrch-apps/main/catalog/assets/{h}.json',sha256=h,size=len(listingbytes))
entry['assets']['package'].update(url=f'https://github.com/VrchStudio/vrch-apps/releases/download/{slug}-v{v}/{pkg.name}',sha256=bundle,size=pkg.stat().st_size)
cat['apps']=[entry];(dest/'github/main/catalog/playground.json').write_text(json.dumps(cat));(dest/'entry.json').write_text(json.dumps(entry))
d=dest/'packages'/f'{slug}-v{v}'/(pkg.stem+'.zip');d.parent.mkdir(parents=True,exist_ok=True);d.write_bytes(pkg.read_bytes())
