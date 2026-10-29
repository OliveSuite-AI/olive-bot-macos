#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function validateReleaseVersion({tag, packageVersion, projectYml, xcodeProject}) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || !SEMVER.test(tag.slice(1))) {
    throw new Error(`Release tag must use v<semver> format; received ${JSON.stringify(tag)}`);
  }

  const version = tag.slice(1);
  if (packageVersion !== version) {
    throw new Error(`Release tag ${tag} does not match package.json version ${packageVersion}`);
  }

  const projectYmlVersions = [...projectYml.matchAll(/^\s*MARKETING_VERSION:\s*['"]?([^\s'"#]+)['"]?\s*$/gm)]
    .map(match => match[1]);
  if (projectYmlVersions.length !== 1) {
    throw new Error(`Expected exactly one project.yml MARKETING_VERSION setting; found ${projectYmlVersions.length}`);
  }
  if (projectYmlVersions[0] !== version) {
    throw new Error(`Release tag ${tag} does not match project.yml MARKETING_VERSION ${projectYmlVersions[0]}`);
  }

  const xcodeVersions = [...xcodeProject.matchAll(/^\s*MARKETING_VERSION\s*=\s*([^;]+);/gm)]
    .map(match => match[1].trim());
  if (xcodeVersions.length !== 2) {
    throw new Error(`Expected exactly two Xcode MARKETING_VERSION settings; found ${xcodeVersions.length}`);
  }
  if (xcodeVersions.some(xcodeVersion => xcodeVersion !== version)) {
    throw new Error(`Release tag ${tag} does not match Xcode MARKETING_VERSION values: ${xcodeVersions.join(', ')}`);
  }

  return version;
}

function validateRepositoryReleaseVersion(rootDir, tag) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const projectYml = fs.readFileSync(path.join(rootDir, 'project.yml'), 'utf8');
  const xcodeProject = fs.readFileSync(
    path.join(rootDir, 'PocketPal.xcodeproj/project.pbxproj'),
    'utf8',
  );
  return validateReleaseVersion({tag, packageVersion: packageJson.version, projectYml, xcodeProject});
}

if (require.main === module) {
  try {
    const version = validateRepositoryReleaseVersion(path.resolve(__dirname, '..'), process.argv[2]);
    console.log(`Release version ${version} matches package.json, project.yml, and both Xcode configurations.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {validateReleaseVersion, validateRepositoryReleaseVersion};
