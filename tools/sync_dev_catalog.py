#!/usr/bin/env python3
"""Publish checked vrch-apps/dev snapshots on the development Playground host."""
import filecmp
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from apps import CANDIDATES, REPOSITORY, read_json, save_json, build_candidates


def checked_head():
    endpoint = f'repos/{REPOSITORY}/actions/workflows/check.yml/runs?branch=dev&event=push&per_page=1'
    runs = json.loads(subprocess.check_output(['gh', 'api', endpoint]))['workflow_runs']
    if runs and runs[0]['conclusion'] == 'success':
        return runs[0]['head_sha']
    return None


def verify(snapshot, commit):
    index = read_json(snapshot / 'catalog/index.json')
    play = read_json(snapshot / 'catalog/playground.json')
    if index['sourceCommit'] != commit or play['sourceCommit'] != commit:
        raise ValueError('Candidate commit mismatch')
    entries = {entry['appId']: entry for entry in play['apps']}
    if not entries or entries.keys() != index['apps'].keys() or len(entries) != len(play['apps']):
        raise ValueError('Incomplete Playground directory')
    base = CANDIDATES + commit + '/'
    for identifier, app in index['apps'].items():
        entry = entries[identifier]
        release = app['versions'][app['latest']]
        if any(entry[k] != release[k] for k in ('version', 'revision', 'packageDigest')):
            raise ValueError('Catalog mismatch for ' + app['slug'])
        package = entry['assets']['package']
        if package['url'] != release['assetUrl'] or package['sha256'] != release['packageDigest']:
            raise ValueError('Package mismatch for ' + app['slug'])
        if package['url'].startswith(base):
            path = snapshot / package['url'][len(base):]
            if path.stat().st_size != release['size'] or hashlib.sha256(path.read_bytes()).hexdigest() != package['sha256']:
                raise ValueError('Damaged package for ' + app['slug'])


def reuse_packages(snapshot, previous):
    # Each URL stays valid for open tabs. Unchanged packages only need one copy.
    for path in snapshot.glob('packages/*/*.vrchapp'):
        old = previous / path.relative_to(snapshot)
        if old.is_file() and filecmp.cmp(old, path, shallow=False):
            path.unlink()
            os.link(old, path)


def sync(dest, reference):
    pointer = dest / 'current.json'
    commit = checked_head()
    current = read_json(pointer)['sourceCommit'] if pointer.exists() else None
    if not commit or current == commit:
        return
    # Use a private clone for the duration of this build. Never switch a developer's branch
    # or run scripts from the incoming commit. The installed builder reads the clone as data.
    dest.mkdir(parents=True, exist_ok=True)
    # Outside the served static tree, on the same filesystem for atomic renames.
    staging = dest.parents[2] / 'tmp'
    staging.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=staging, prefix='apps-build-') as work:
        root = Path(work) / 'source'
        subprocess.run(['git', 'clone', '-q', '--reference-if-able', str(reference),
                        '--branch', 'dev', f'https://github.com/{REPOSITORY}.git', str(root)], check=True)
        if subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip() != commit:
            return  # A new push is still being checked.
        if any(path.is_symlink() for folder in ('apps', 'catalog') for path in [root / folder, *(root / folder).rglob('*')]):
            raise ValueError('Candidate inputs must not contain symlinks')
        target = dest / commit
        if not target.exists():
            snapshot = build_candidates(root)
            verify(snapshot, commit)
            for path in snapshot.rglob('*'):
                path.chmod(0o755 if path.is_dir() else 0o644)
            snapshot.chmod(0o755)
            if current:
                reuse_packages(snapshot, dest / current)
            snapshot.rename(target)
        else:
            verify(target, commit)
        if checked_head() == commit:
            tmp = Path(work) / 'current.json'
            save_json(tmp, {'sourceCommit': commit})
            tmp.chmod(0o644)
            tmp.replace(pointer)
            print('Published dev Playground', commit)


if __name__ == '__main__':
    data = Path.home() / 'data'
    sync(data / 'vrch-web-viewer-pages/static/apps-catalog/candidates', data / 'vrch-apps')
