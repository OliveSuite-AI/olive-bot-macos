'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {validateReleaseVersion} = require('../scripts/validate-release-version.cjs');

const projectWithVersions = (...versions) => versions
  .map((version, index) => `Configuration ${index} {\n  MARKETING_VERSION = ${version};\n}`)
  .join('\n');
const projectYmlWithVersion = version => `settings:\n  base:\n    MARKETING_VERSION: '${version}'\n`;

test('accepts a stable version that matches both Xcode configurations', () => {
  assert.equal(validateReleaseVersion({
    tag: 'v1.2.3',
    packageVersion: '1.2.3',
    projectYml: projectYmlWithVersion('1.2.3'),
    xcodeProject: projectWithVersions('1.2.3', '1.2.3'),
  }), '1.2.3');
});

test('accepts a matching prerelease version', () => {
  assert.equal(validateReleaseVersion({
    tag: 'v2.0.0-rc.1',
    packageVersion: '2.0.0-rc.1',
    projectYml: projectYmlWithVersion('2.0.0-rc.1'),
    xcodeProject: projectWithVersions('2.0.0-rc.1', '2.0.0-rc.1'),
  }), '2.0.0-rc.1');
});

test('rejects malformed or unprefixed tags', () => {
  for (const tag of ['1.2.3', 'v1.2', 'v01.2.3', 'release-v1.2.3']) {
    assert.throws(() => validateReleaseVersion({
      tag,
      packageVersion: '1.2.3',
      projectYml: projectYmlWithVersion('1.2.3'),
      xcodeProject: projectWithVersions('1.2.3', '1.2.3'),
    }), /v<semver>/);
  }
});

test('rejects a tag that differs from package.json', () => {
  assert.throws(() => validateReleaseVersion({
    tag: 'v1.2.4',
    packageVersion: '1.2.3',
    projectYml: projectYmlWithVersion('1.2.4'),
    xcodeProject: projectWithVersions('1.2.4', '1.2.4'),
  }), /does not match package.json/);
});

test('rejects Xcode version mismatches and missing or duplicate configurations', () => {
  assert.throws(() => validateReleaseVersion({
    tag: 'v1.2.3',
    packageVersion: '1.2.3',
    projectYml: projectYmlWithVersion('1.2.3'),
    xcodeProject: projectWithVersions('1.2.3', '1.2.4'),
  }), /does not match Xcode/);
  assert.throws(() => validateReleaseVersion({
    tag: 'v1.2.3',
    packageVersion: '1.2.3',
    projectYml: projectYmlWithVersion('1.2.3'),
    xcodeProject: projectWithVersions('1.2.3'),
  }), /Expected exactly two/);
  assert.throws(() => validateReleaseVersion({
    tag: 'v1.2.3',
    packageVersion: '1.2.3',
    projectYml: projectYmlWithVersion('1.2.3'),
    xcodeProject: projectWithVersions('1.2.3', '1.2.3', '1.2.3'),
  }), /Expected exactly two/);
});

test('rejects stale XcodeGen version configuration', () => {
  assert.throws(() => validateReleaseVersion({
    tag: 'v1.2.4',
    packageVersion: '1.2.4',
    projectYml: projectYmlWithVersion('1.2.3'),
    xcodeProject: projectWithVersions('1.2.4', '1.2.4'),
  }), /does not match project.yml/);
});
