import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The native Didit SDK version is pinned in several places that CocoaPods and
 * Gradle read independently. When they drift apart, `pod install` fails for
 * every consumer with "CocoaPods could not find compatible versions for pod
 * DiditSDK/..." (issues #19 and #28), so every pin is asserted here against the
 * single declared source of truth in package.json.
 */

const repoRoot = join(__dirname, '..', '..');

const read = (relativePath: string) =>
  readFileSync(join(repoRoot, relativePath), 'utf8');

const pkg = JSON.parse(read('package.json'));
const declaredIosVersion: string = pkg.diditNativeSdkVersions?.ios;
const declaredAndroidVersion: string = pkg.diditNativeSdkVersions?.android;

const PODSPEC_URL_PATTERN =
  /raw\.githubusercontent\.com\/didit-protocol\/sdk-ios\/([^/'"\s]+)\/DiditSDK\.podspec/g;

const podspecUrlRefs = (contents: string): string[] =>
  Array.from(contents.matchAll(PODSPEC_URL_PATTERN), (match) =>
    String(match[1])
  );

const lockedPods = (app: string) =>
  read(`${app}/ios/Podfile.lock`)
    .split('\n')
    .filter((line) => /^ {2}- (Didit|SdkReactNative)/.test(line));

const SEMVER = /^\d+\.\d+\.\d+$/;

const EXPO_PODFILE = [
  "require 'json'",
  "target 'App' do",
  '  use_expo_modules!',
  'end',
].join('\n');

const BARE_PODFILE = ["target 'App' do", '  use_native_modules!', 'end'].join(
  '\n'
);

async function runPodfileMod(props: object, podfile: string) {
  jest.resetModules();
  jest.doMock('../../package.json', () => ({
    ...pkg,
    diditNativeSdkVersions: {
      ...pkg.diditNativeSdkVersions,
      source: undefined,
    },
  }));
  const withDiditSdk = require('../../app.plugin.js');
  const config = withDiditSdk({ name: 'test', slug: 'test' }, props);
  const result = await config.mods.ios.podfile({
    ...config,
    modResults: { contents: podfile },
    modRequest: {
      projectRoot: repoRoot,
      platformProjectRoot: repoRoot,
      modName: 'podfile',
      platform: 'ios',
      introspect: true,
    },
  });
  return result.modResults.contents as string;
}

describe('declared native SDK versions', () => {
  it('declares an iOS and an Android native SDK version in package.json', () => {
    expect(declaredIosVersion).toMatch(SEMVER);
    expect(declaredAndroidVersion).toMatch(SEMVER);
  });
});

describe('expo config plugin podspec pin', () => {
  it('injects the declared iOS version into an Expo Podfile', async () => {
    const contents = await runPodfileMod({}, EXPO_PODFILE);

    expect(new Set(podspecUrlRefs(contents))).toEqual(
      new Set([declaredIosVersion])
    );
  });

  it('injects the declared iOS version into a bare React Native Podfile', async () => {
    const contents = await runPodfileMod({}, BARE_PODFILE);

    expect(new Set(podspecUrlRefs(contents))).toEqual(
      new Set([declaredIosVersion])
    );
  });

  it('lets a consumer override the podspec URL as an escape hatch', async () => {
    const iosPodspecUrl = 'https://example.com/custom/DiditSDK.podspec';

    const contents = await runPodfileMod({ iosPodspecUrl }, EXPO_PODFILE);

    expect(contents).toContain(`:podspec => '${iosPodspecUrl}'`);
  });

  it('rejects an override that would break the generated Podfile', async () => {
    await expect(
      runPodfileMod(
        { iosPodspecUrl: "https://example.com/'.podspec" },
        EXPO_PODFILE
      )
    ).rejects.toThrow(/iosPodspecUrl/);
  });

  it('does not hardcode a version literal in the plugin source', () => {
    const hardcoded = podspecUrlRefs(read('app.plugin.js')).filter((version) =>
      SEMVER.test(version)
    );

    expect(hardcoded).toEqual([]);
  });
});

describe('SdkReactNative.podspec dependency pin', () => {
  const podspec = read('SdkReactNative.podspec');

  it('derives the DiditSDK dependency version from package.json', () => {
    expect(podspec).toMatch(
      /s\.dependency\s+didit_sdk_subspec\s*,\s*didit_sdk_ios_version/
    );
  });

  it('does not hardcode a version literal for the DiditSDK dependency', () => {
    expect(podspec).not.toMatch(
      /s\.dependency\s+didit_sdk_subspec\s*,\s*["']\d+\.\d+\.\d+["']/
    );
  });
});

describe('swift package manager linkage', () => {
  const podspec = read('SdkReactNative.podspec');

  it('resolves DiditSDK from the sdk-ios git repo', () => {
    expect(podspec).toContain(
      'url: "https://github.com/didit-protocol/sdk-ios.git"'
    );
  });

  it('pins the SPM requirement to the declared iOS version', () => {
    expect(podspec).toMatch(
      /requirement:\s*\{\s*kind:\s*"exactVersion",\s*version:\s*didit_sdk_ios_version\s*\}/
    );
  });

  it('omits the pod declaration entirely when linkage is spm', async () => {
    const contents = await runPodfileMod({ iosLinkage: 'spm' }, EXPO_PODFILE);

    expect(contents).toContain("$DiditSdkIosLinkage = 'spm'");
    expect(contents).not.toContain('pod didit_sdk_subspec');
    expect(podspecUrlRefs(contents)).toEqual([]);
  });

  it('keeps the pod declaration on the default cocoapods linkage', async () => {
    const contents = await runPodfileMod({}, EXPO_PODFILE);

    expect(contents).toContain("$DiditSdkIosLinkage = 'cocoapods'");
    expect(contents).toContain('pod didit_sdk_subspec');
  });

  it('rejects an unknown linkage', async () => {
    await expect(
      runPodfileMod({ iosLinkage: 'carthage' }, EXPO_PODFILE)
    ).rejects.toThrow(/iosLinkage/);
  });
});

describe('Location variants', () => {
  const podspec = read('SdkReactNative.podspec');

  it('declares no separate DiditSDK/Location dependency', () => {
    expect(podspec).not.toContain('"DiditSDK/Location"');
  });

  it.each(['Core-Location', 'NFC-Location', 'All-Location'])(
    'searches the %s framework folder',
    (variant) => {
      expect(podspec).toContain(
        `\${PODS_XCFRAMEWORKS_BUILD_DIR}/DiditSDK/${variant}`
      );
    }
  );

  it('pins no leftover development source', () => {
    expect(pkg.diditNativeSdkVersions.source).toBeUndefined();
  });
});

describe('hand-maintained pins stay in lockstep', () => {
  it.each(['README.md', 'packages/auth-react-native/README.md'])(
    '%s references only the declared iOS version',
    (relativePath) => {
      const refs = podspecUrlRefs(read(relativePath));

      expect(refs.length).toBeGreaterThan(0);
      refs.forEach((version) => expect(version).toBe(declaredIosVersion));
    }
  );

  it('example/ios/Podfile resolves DiditSDK through SwiftPM', () => {
    const podfile = read('example/ios/Podfile');

    expect(podfile).toContain("$DiditSdkIosLinkage = 'spm'");
    expect(podspecUrlRefs(podfile)).toEqual([]);
  });

  it('locks the bare example to the declared SwiftPM release', () => {
    const { pins } = JSON.parse(
      read(
        'example/ios/SdkReactNativeExample.xcworkspace/xcshareddata/swiftpm/Package.resolved'
      )
    );
    expect(pins).toContainEqual(
      expect.objectContaining({
        identity: 'sdk-ios',
        state: expect.objectContaining({ version: declaredIosVersion }),
      })
    );
  });

  it('keeps the generated Expo Podfile and lock on the iOS release', () => {
    const lock = read('example-expo/ios/Podfile.lock');
    expect(podspecUrlRefs(read('example-expo/ios/Podfile'))).toEqual([
      declaredIosVersion,
    ]);
    expect(lockedPods('example-expo')).toContain(
      `  - DiditSDK/All-Location (${declaredIosVersion})`
    );
    expect(new Set(podspecUrlRefs(lock))).toEqual(
      new Set([declaredIosVersion])
    );
  });

  it.each(['example', 'example-expo'])(
    '%s locks the current wrapper version',
    (app) => {
      expect(lockedPods(app)).toContain(`  - SdkReactNative (${pkg.version}):`);
    }
  );

  it('android/build.gradle pins the declared Android version', () => {
    const gradle = read('android/build.gradle');

    expect(gradle).toContain('diditNativeSdkVersions');
    expect(gradle).toContain(
      'me.didit:$diditSdkAndroidArtifact:${nativePins.android}'
    );
  });
});

describe('authentication package pins', () => {
  const authPackage = JSON.parse(
    read('packages/auth-react-native/package.json')
  );

  it('pins the native release the verification package pins', () => {
    // One app can link both packages: Gradle, CocoaPods and SwiftPM each need
    // a single Didit native version.
    expect(authPackage.diditNativeSdkVersions).toEqual({
      ios: declaredIosVersion,
      android: declaredAndroidVersion,
    });
  });

  it('locks the bare example to the authentication wrapper version', () => {
    expect(lockedPods('example')).toContain(
      `  - DiditAuthReactNative (${authPackage.version}):`
    );
  });

  it('derives the DiditSDK/Auth dependency from its package.json', () => {
    const podspec = read(
      'packages/auth-react-native/DiditAuthReactNative.podspec'
    );

    expect(podspec).toContain('package.dig("diditNativeSdkVersions", "ios")');
    expect(podspec).toMatch(
      /s\.dependency\s+"DiditSDK\/Auth"\s*,\s*didit_sdk_ios_version/
    );
    expect(podspec).toMatch(
      /requirement:\s*\{\s*kind:\s*"exactVersion",\s*version:\s*didit_sdk_ios_version\s*\}/
    );
    expect(podspec).toContain('products: ["DiditAuth"]');
    expect(podspec).not.toMatch(/["']\d+\.\d+\.\d+["']/);
  });

  it('depends on me.didit:didit-auth at the declared Android version', () => {
    const gradle = read('packages/auth-react-native/android/build.gradle');

    expect(gradle).toContain(
      'parse(file("../package.json")).diditNativeSdkVersions'
    );
    expect(gradle).toContain('me.didit:didit-auth:${nativePins.android}');
    expect(gradle).toContain('content { includeGroup "me.didit" }');
  });
});

describe('example CocoaPods integration', () => {
  function checksum(app: string, pod: string) {
    const lock = read(`${app}/ios/Podfile.lock`);
    const value = lock.match(
      new RegExp(`^  ${pod}: ([a-f0-9]{40})$`, 'm')
    )?.[1];
    expect(value).toBeDefined();
    return value;
  }

  it.each([
    ['example', 'SdkReactNative', 'SdkReactNative.podspec'],
    ['example-expo', 'SdkReactNative', 'SdkReactNative.podspec'],
    [
      'example',
      'DiditAuthReactNative',
      'packages/auth-react-native/DiditAuthReactNative.podspec',
    ],
  ])(
    '%s locks the evaluated %s spec instead of its Ruby source',
    (app, pod, path) => {
      expect(checksum(app, pod)).not.toBe(
        createHash('sha1').update(read(path)).digest('hex')
      );
    }
  );

  it('distinguishes SwiftPM and CocoaPods wrapper specs', () => {
    expect(checksum('example', 'SdkReactNative')).not.toBe(
      checksum('example-expo', 'SdkReactNative')
    );
  });

  it.each(['DiditSDK', 'OpenSSL'])(
    'embeds %s from the locked Expo variant',
    (framework) => {
      const project = read(
        'example-expo/ios/DiditExpoExample.xcodeproj/project.pbxproj'
      );
      expect(
        project
          .split('\n')
          .filter(
            (line) =>
              line.includes('/DiditSDK/') &&
              line.includes(`/${framework}.framework/`)
          )
          .map((line) => line.trim())
      ).toEqual([
        `"\${PODS_XCFRAMEWORKS_BUILD_DIR}/DiditSDK/All-Location/${framework}.framework/${framework}",`,
      ]);
    }
  );
});
