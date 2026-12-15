from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import sync_dev_catalog as catalog
sys.path.pop(0)


class DevCatalog(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.dest = Path(work.name) / 'static/apps-catalog/candidates'
        self.repo = Path(work.name) / 'apps'
        self.repo.mkdir()
        self.git('init', '-q', '-b', 'dev')
        self.src = self.repo / 'apps/demo/src'
        self.src.mkdir(parents=True)
        catalog.save_json(self.src / 'app.json', {
            'schema_version': 1, 'sdk_version': 1, 'data_schema_version': 1, 'requires_app_keys': 4,
            'id': 'f8f1c78b-6c03-4ed8-9d65-8237803d09e9', 'name': 'Demo', 'version': '1.0.0',
            'entry': 'index.html', 'icon': 'icon.svg', 'capabilities': {'controls': True}})
        (self.src / 'index.html').write_text('hello')
        (self.src / 'icon.svg').write_text('<svg/>')
        (self.src.parent / 'CHANGELOG.md').write_text('## 1.0.0\n\nDemo.\n')
        catalog.save_json(self.repo / 'catalog/stable.json', {'schemaVersion': 1, 'apps': {}})
        catalog.save_json(self.repo / 'catalog/presentation.json', {'schemaVersion': 1,
            'categories': [{'id': 'tools', 'label': 'Tools'}], 'apps': {'demo': {'category': 'tools'}}})
        self.git('add', '.')
        self.git('commit', '-qm', 'demo')
        self.sha = self.git('rev-parse', 'HEAD')
        self.pointer = self.dest / 'current.json'

    def git(self, *args):
        return subprocess.check_output(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org',
                                        *args], cwd=self.repo, text=True).strip()

    def sync(self, *commits):
        # Only GitHub and its run status are substituted. Use git and the actual candidate builder.
        run = subprocess.run
        def local(args, **kwargs):
            if args[:2] == ['git', 'clone']:
                args = [*args[:-2], str(self.repo), args[-1]]
            return run(args, **kwargs)
        with mock.patch.object(catalog, 'checked_head', side_effect=commits), \
             mock.patch.object(subprocess, 'run', side_effect=local):
            catalog.sync(self.dest, self.repo)

    def test_publish_and_repeat(self):
        self.sync(None)
        self.assertFalse(self.pointer.exists())
        self.sync(self.sha, self.sha)
        self.assertEqual(catalog.read_json(self.pointer)['sourceCommit'], self.sha)
        package = next((self.dest / self.sha).rglob('*.vrchapp'))
        self.assertTrue(package.stat().st_mode & 4)
        with mock.patch.object(catalog, 'build_candidates', side_effect=AssertionError):
            self.sync(self.sha)
        self.git('commit', '--allow-empty', '-qm', 'tools')
        new = self.git('rev-parse', 'HEAD')
        self.sync(new, new)
        self.assertTrue(package.samefile(next((self.dest / new).rglob('*.vrchapp'))))
        self.assertEqual(catalog.read_json(self.pointer)['sourceCommit'], new)

    def test_superseded_or_corrupt_build_keeps_pointer(self):
        old = '0' * 40
        catalog.save_json(self.pointer, {'sourceCommit': old})
        self.sync(self.sha, None)
        self.assertEqual(catalog.read_json(self.pointer)['sourceCommit'], old)
        next((self.dest / self.sha).rglob('*.vrchapp')).write_bytes(b'broken')
        with self.assertRaisesRegex(ValueError, 'Damaged package'):
            self.sync(self.sha)
        self.assertEqual(catalog.read_json(self.pointer)['sourceCommit'], old)
