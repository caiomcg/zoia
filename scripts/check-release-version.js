#!/usr/bin/env node
/**
 * Refuses a release tag that disagrees with the package versions, or that
 * has no changelog entry.
 *
 * electron-builder names its artifacts from `desktop/package.json`, not from
 * the git tag. Tagging v0.2.0 while package.json still says 0.1.0 therefore
 * publishes `Zoia-0.1.0-portable.exe` under a release called v0.2.0, and
 * nobody notices until somebody reports the wrong version in a bug report.
 *
 * Deliberately a check rather than a fix: deriving the version from the tag
 * inside CI would mutate package.json and the lockfile mid-build, so the tree
 * the artifact came from would no longer be the tree at the tag. For an
 * unsigned binary people download from the internet, being able to rebuild it
 * from the tag is the only provenance story there is.
 *
 * The changelog entry, `changelog/<version>.md`, is what the release page and
 * the app's post-update notes say about the release. Written and reviewed
 * before tagging, so a release cannot go out with nothing to say about it.
 * Its `summary` line is the sentence the update prompt shows, which the
 * release workflow copies into desktop/updater-manifest.json.
 */

import { existsSync, readFileSync } from 'node:fs';
import { parseEntry } from './lib/changelog.js';

const tag = process.argv[2] ?? '';
const expected = tag.replace(/^v/, '');

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(expected)) {
  console.error(`Not a release tag: "${tag}". Expected vMAJOR.MINOR.PATCH.`);
  process.exit(1);
}

let ok = true;
for (const file of ['package.json', 'desktop/package.json', 'web/package.json']) {
  const { version } = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  if (version !== expected) {
    console.error(`${file} says ${version}, but the tag says ${expected}.`);
    ok = false;
  }
}

if (!ok) {
  console.error(
    `\nBump both, commit, then re-tag:\n` +
      `  npm version ${expected} --no-git-tag-version\n` +
      `  npm version ${expected} --no-git-tag-version --prefix desktop\n` +
      `  npm version ${expected} --no-git-tag-version --prefix web\n`,
  );
  process.exit(1);
}

const changelog = new URL(`../changelog/${expected}.md`, import.meta.url);
if (!existsSync(changelog) || !readFileSync(changelog, 'utf8').trim()) {
  console.error(
    `changelog/${expected}.md is missing or empty.\n\n` +
      `Write the entry for this release (see changelog/README.md), commit it, then re-tag.`,
  );
  process.exit(1);
}

const { summary, body } = parseEntry(readFileSync(changelog, 'utf8'));
if (!summary || !body.trim()) {
  console.error(
    `changelog/${expected}.md needs a summary and a body:\n\n` +
      `  ---\n  summary: One sentence for the update prompt.\n  ---\n\n  ### New\n  ...\n\n` +
      `See changelog/README.md.`,
  );
  process.exit(1);
}

console.log(
  `Version ${expected} agrees across package.json, desktop/package.json and web/package.json.`,
);
console.log(`changelog/${expected}.md is present.`);
