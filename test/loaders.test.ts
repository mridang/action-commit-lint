/**
 * @file Tests for the cosmiconfig loaders that install configuration dependencies.
 */
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { it, expect } from '@jest/globals';
// eslint-disable-next-line e18e/ban-dependencies -- the action is built on cosmiconfig search and loader semantics, and lilconfig is not a drop-in replacement
import { cosmiconfig } from 'cosmiconfig';
import { stringify } from 'yaml';
import { createLoaders } from '../src/loaders.js';
import { withTemporaryDir } from './helpers/with-temporary-dir.js';

/** The parts of a generated package.json or package-lock.json that the tests read. */
interface GeneratedManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packages?: Record<string, unknown>;
}

/**
 * Reads a generated package.json or package-lock.json.
 * @param file - The path of the JSON file.
 * @returns The parsed manifest.
 */
async function readManifest(file: string): Promise<GeneratedManifest> {
  const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) {
    throw new TypeError(`${file} does not contain a JSON object`);
  }
  return parsed;
}

const baseConfig = {
  branches: ['main'],
  plugins: [
    '@semantic-release/commit-analyzer',
    ['@mridang/semantic-release-peer-version', { repo: 'github/github' }],
  ],
};

describe('createLoaders', () => {
  it.each([
    ['.releaserc.json', true, JSON.stringify(baseConfig, null, 2)],
    ['.releaserc.yaml', true, stringify(baseConfig)],
    ['.releaserc.yml', true, stringify(baseConfig)],
    ['.releaserc', true, stringify(baseConfig)],
    ['release.config.js', false, `module.exports = {};`],
    ['release.config.cjs', false, `module.exports = {};`],
    ['release.config.mjs', false, `export default {};`],
    ['release.config.ts', false, `export default {};`],
  ])(
    'correctly handles %s config with isDeclarative = %s',
    async (filename, isDeclarative, contents) =>
      withTemporaryDir(async ({ tmp }) => {
        const filepath = path.join(tmp, filename);
        await writeFile(filepath, contents);

        if (!isDeclarative) {
          await writeFile(
            path.join(tmp, 'package.json'),
            JSON.stringify(
              {
                name: 'imperative',
                version: '1.0.0',
                devDependencies: {
                  '@semantic-release/commit-analyzer': '*',
                  '@mridang/semantic-release-peer-version': '*',
                },
              },
              null,
              2,
            ),
          );
        }

        const explorer = cosmiconfig('release', {
          stopDir: tmp,
          loaders: createLoaders(),
        });

        const result = await explorer.search(tmp);
        expect(result?.filepath).toBe(filepath);

        const pkgJsonPath = path.join(tmp, 'package.json');
        const pkgLockPath = path.join(tmp, 'package-lock.json');

        await expect(access(pkgJsonPath)).resolves.toBeUndefined();
        await expect(access(pkgLockPath)).resolves.toBeUndefined();

        const pkgJson = await readManifest(pkgJsonPath);
        const deps = pkgJson.dependencies ?? pkgJson.devDependencies;
        expect(deps).toMatchObject({
          '@semantic-release/commit-analyzer': '*',
          '@mridang/semantic-release-peer-version': '*',
        });

        const pkgLock = await readManifest(pkgLockPath);
        expect(pkgLock.packages).toHaveProperty(
          'node_modules/@semantic-release/commit-analyzer',
        );
        expect(pkgLock.packages).toHaveProperty(
          'node_modules/@mridang/semantic-release-peer-version',
        );
      })(),
  );

  it('pins an unversioned @commitlint/* config to the bundled engine major', async () =>
    withTemporaryDir(async ({ tmp }) => {
      const filepath = path.join(tmp, '.commitlintrc.json');
      await writeFile(
        filepath,
        JSON.stringify(
          { extends: ['@commitlint/config-conventional'] },
          null,
          2,
        ),
      );

      const explorer = cosmiconfig('commitlint', {
        stopDir: tmp,
        loaders: createLoaders(),
      });

      const result = await explorer.search(tmp);
      expect(result?.filepath).toBe(filepath);

      const pkgJson = await readManifest(path.join(tmp, 'package.json'));
      const deps = pkgJson.dependencies ?? pkgJson.devDependencies;
      // Must NOT be '*' (which resolves to config-conventional@20, ESM-only and
      // incompatible with the bundled v19 engine — breaks `feat!:` parsing, #37).
      expect(deps?.['@commitlint/config-conventional']).toBe('^19');
    })());
});
