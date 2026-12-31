import { join } from 'path';

/**
 * EVERY DiditSDK Android variant ships didit-sdk-core, and didit-sdk-core pulls
 * Bouncy Castle jdk18on transitively (via reown/foundation and via
 * web3j/utils), while host apps commonly pull the jdk15to18 family (e.g. via
 * expo-updates). Without the plugin's exclusion block in app/build.gradle the
 * release build fails with duplicate classes.
 *
 * Issue #34 reported the block being skipped for `autodetection`; `core` was
 * skipped for the same reason and is covered here too.
 */

const repoRoot = join(__dirname, '..', '..');

const MINIMAL_APP_BUILD_GRADLE = [
  'apply plugin: "com.android.application"',
  '',
  'android {',
  "    namespace 'com.example.app'",
  '    defaultConfig {',
  '        applicationId "com.example.app"',
  '    }',
  '}',
  '',
  'dependencies {',
  '    implementation("com.facebook.react:react-android")',
  '}',
].join('\n');

const EXCLUDED_MODULES = [
  'bcprov-jdk15to18',
  'bcutil-jdk15to18',
  'bcpkix-jdk15to18',
  'bcprov-jdk15on',
];

async function runAppBuildGradleMod(props: object, contents: string) {
  const withDiditSdk = require('../../app.plugin.js');
  const config = withDiditSdk({ name: 'test', slug: 'test' }, props);
  // Variants without the exclusion register no appBuildGradle mod at all,
  // which is equivalent to leaving the file untouched.
  if (!config.mods?.android?.appBuildGradle) {
    return contents;
  }
  const result = await config.mods.android.appBuildGradle({
    ...config,
    modResults: { contents, language: 'groovy', path: '' },
    modRequest: {
      projectRoot: repoRoot,
      platformProjectRoot: repoRoot,
      modName: 'appBuildGradle',
      platform: 'android',
      introspect: true,
    },
  });
  return result.modResults.contents as string;
}

const expectExclusionBlock = (contents: string) => {
  EXCLUDED_MODULES.forEach((module) => {
    expect(contents).toContain(
      `exclude group: 'org.bouncycastle', module: '${module}'`
    );
  });
  expect(contents).toContain("pickFirsts += ['org/bouncycastle/**']");
};

describe('Bouncy Castle packaging exclusion (app/build.gradle)', () => {
  it.each(['all', 'core', 'autodetection', 'nfc'])(
    'injects the exclusion block for the %s variant',
    async (androidVariant) => {
      const contents = await runAppBuildGradleMod(
        { androidVariant },
        MINIMAL_APP_BUILD_GRADLE
      );

      expectExclusionBlock(contents);
    }
  );

  it('injects the exclusion block when no variant is configured (legacy default: all)', async () => {
    const contents = await runAppBuildGradleMod({}, MINIMAL_APP_BUILD_GRADLE);

    expectExclusionBlock(contents);
  });

  // No variant may skip the exclusion, so an unrecognized value must not become
  // an accidental opt-out either -- normalizeVariant folds it back to a
  // supported variant, which still ships didit-sdk-core.
  it('injects the exclusion block for an unrecognized variant', async () => {
    const contents = await runAppBuildGradleMod(
      { androidVariant: 'not-a-real-variant' },
      MINIMAL_APP_BUILD_GRADLE
    );

    expectExclusionBlock(contents);
  });

  it('stays idempotent across repeated prebuilds', async () => {
    const once = await runAppBuildGradleMod(
      { androidVariant: 'autodetection' },
      MINIMAL_APP_BUILD_GRADLE
    );
    const twice = await runAppBuildGradleMod(
      { androidVariant: 'autodetection' },
      once
    );

    expect(twice).toBe(once);
  });
});

describe('Android locale filters', () => {
  it.each(
    [
      [
        'resourceConfigurations += ["en", "b+he", "b+id"]',
        'resourceConfigurations += ["en", "b+he", "b+id", "iw", "in"]',
      ],
      ["resConfigs 'he', 'en'", "resConfigs 'he', 'en', \"iw\""],
      [
        'resourceConfigurations += ["id"]  ',
        'resourceConfigurations += ["id", "in"]  ',
      ],
      ['resourceConfigurations += ["he"]\n            .findAll { false }'],
      ['minSdk 24 /* disabled\nresConfigs "he"\n*/'],
      ['resourceConfigurations += ["he", "iw", "id", "b+in"]'],
      ['resourceConfigurations += ["fr", "en", "hidpi", "he-rIL"]'],
      ['resourceConfigurations += ["he", other]'],
      ['/*\nresConfigs "he"\n*/'],
      ['// resConfigs "he"'],
      [''],
    ].map(
      ([line = '', expected = line]) => [line, expected] as [string, string]
    )
  )(
    'preserves aliases on repeated prebuilds for %s',
    async (line, expected) => {
      const base = await runAppBuildGradleMod({}, MINIMAL_APP_BUILD_GRADLE);
      const input = base.replace(
        'defaultConfig {',
        'defaultConfig {\n        ' + line
      );
      const once = await runAppBuildGradleMod({}, input);
      expect(once).toBe(input.replace(line, expected));
      expect(await runAppBuildGradleMod({}, once)).toBe(once);
    }
  );

  it('only extends localeFilters in androidResources', async () => {
    const custom =
      'tasks.register("custom") {\n    def localeFilters = []\n    localeFilters += ["id"]\n}';
    const input =
      MINIMAL_APP_BUILD_GRADLE.replace(
        'android {',
        'android {\n    androidResources {\n        localeFilters += ["id"]\n    }'
      ) +
      '\n' +
      custom;
    const once = await runAppBuildGradleMod({}, input);
    expect(once).toContain('localeFilters += ["id", "in"]');
    expect(once).toContain(custom);
    expect(await runAppBuildGradleMod({}, once)).toBe(once);
  });

  it('handles Expo appending the same filter again', async () => {
    const filter = '        resourceConfigurations += ["b+he"]\n';
    const input = MINIMAL_APP_BUILD_GRADLE.replace('    }', filter + '    }');
    const once = await runAppBuildGradleMod({}, input);
    const paired = '        resourceConfigurations += ["b+he", "iw"]\n';
    expect(once).toContain(paired);
    expect(
      await runAppBuildGradleMod({}, once.replace(paired, paired + filter))
    ).toBe(once);
  });
});
