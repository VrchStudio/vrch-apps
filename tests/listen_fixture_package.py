import pathlib,sys,zipfile
root,slug=pathlib.Path(sys.argv[1]),sys.argv[2]
package,=(root/'dist'/slug).glob('*.vrchapp')
with zipfile.ZipFile(package) as z:
    files={name:z.read(name) for name in z.namelist()}
assert 'tracker.mjs' in files
files['tracker.mjs']=pathlib.Path('tests/listen_tracker_fixture.mjs').read_bytes()
with zipfile.ZipFile(package,'w',zipfile.ZIP_DEFLATED) as z:
    for name,data in files.items():z.writestr(name,data)
