const {
  withProjectBuildGradle,
  withSettingsGradle,
  withAppBuildGradle,
  withGradleProperties,
  withPodfile,
  withPodfileProperties,
  createRunOncePlugin,
} = require('@expo/config-plugins');
const {
  mergeContents,
} = require('@expo/config-plugins/build/utils/generateCode');

const pkg = require('./package.json');

const MAVEN_REPO =
  'https://raw.githubusercontent.com/didit-protocol/sdk-android/main/repository';

/**
 * The repository must be scoped to Didit's own group. Unfiltered, Gradle
 * probes raw.githubusercontent.com for EVERY dependency in the consumer's
 * build; the host rate-limits (429), and Gradle then disables the repository
 * for the rest of the run - failing unrelated dependencies like
 * androidx.autofill or hermes-android (issue #40). With the content filter,
 * only me.didit artifacts are ever requested here, which also makes the
 * injection position relative to google()/mavenCentral() irrelevant: Gradle
 * skips this repository entirely for every other group.
 */
const MAVEN_LINE = [
  '        maven {',
  `            url "${MAVEN_REPO}"`,
  '            content { includeGroup "me.didit" }',
  '        }',
].join('\n');

/**
 * The native iOS SDK is not published to the CocoaPods trunk, so its podspec is
 * fetched straight from the sdk-ios repo at a tagged version.
 *
 * That version MUST be the one `SdkReactNative.podspec` depends on, otherwise
 * CocoaPods sees two incompatible requirements for `DiditSDK` and every
 * `pod install` fails. Both read `diditNativeSdkVersions.ios` from package.json
 * for exactly that reason - a URL hardcoded here silently drifts out of sync on
 * the next release (issues #19 and #28).
 */
const IOS_SDK_VERSION =
  pkg.diditNativeSdkVersions && pkg.diditNativeSdkVersions.ios;

if (!IOS_SDK_VERSION) {
  throw new Error(
    '@didit-protocol/sdk-react-native: missing "diditNativeSdkVersions.ios" in package.json - ' +
      'the Didit iOS SDK podspec URL cannot be resolved.'
  );
}

const DEFAULT_PODSPEC_URL = `https://raw.githubusercontent.com/didit-protocol/sdk-ios/${IOS_SDK_VERSION}/DiditSDK.podspec`;

const VALID_VARIANTS = ['all', 'core', 'autodetection', 'nfc'];
const VALID_LINKAGES = ['cocoapods', 'spm'];
const PODFILE_PROPS_KEY = 'didit.iosVariant';
const POD_BLOCK_TAG = 'didit-sdk-react-native-pod';

function normalizeVariant(value, fallback) {
  if (typeof value !== 'string') {
    return fallback;
  }
  const normalized = value.toLowerCase();
  return VALID_VARIANTS.includes(normalized) ? normalized : fallback;
}

function variantFromBooleans(nfcEnabled, autoDetectionEnabled = true) {
  if (nfcEnabled && autoDetectionEnabled) return 'all';
  if (!nfcEnabled && autoDetectionEnabled) return 'autodetection';
  if (nfcEnabled && !autoDetectionEnabled) return 'nfc';
  return 'core';
}

function normalizeOptions(props = {}) {
  const legacyIosVariant = variantFromBooleans(
    props.iosNfcEnabled !== false,
    props.iosAutoDetectionEnabled !== false
  );
  const legacyAndroidVariant =
    props.androidNfcEnabled === false ? 'core' : 'all';

  return {
    androidVariant: normalizeVariant(
      props.androidVariant,
      legacyAndroidVariant
    ),
    iosVariant: normalizeVariant(props.iosVariant, legacyIosVariant),
    iosLinkage: normalizeLinkage(props.iosLinkage),
    iosPodspecUrl: normalizePodspecUrl(props.iosPodspecUrl),
    iosLocationEnabled: props.iosLocationEnabled === true,
  };
}

/**
 * How CocoaPods gets the native iOS SDK: `spm` resolves it from the sdk-ios
 * repo through SwiftPM (no `pod 'DiditSDK'` line in the Podfile at all),
 * `cocoapods` keeps the raw-podspec flow. See issue #27.
 */
function normalizeLinkage(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return 'cocoapods';
  }

  const linkage = value.trim().toLowerCase();
  if (!VALID_LINKAGES.includes(linkage)) {
    throw new Error(
      `@didit-protocol/sdk-react-native: invalid "iosLinkage" (${value}) - supported values are ${VALID_LINKAGES.join(
        ', '
      )}.`
    );
  }

  return linkage;
}

/**
 * Escape hatch for consumers who need to point CocoaPods at a different
 * DiditSDK podspec (a fork, a mirror, or a prerelease tag).
 */
function normalizePodspecUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return DEFAULT_PODSPEC_URL;
  }

  const url = value.trim();
  if (url.includes("'")) {
    // The URL is emitted inside a single-quoted Ruby string; a stray quote
    // would produce a Podfile that fails to parse rather than a clear error.
    throw new Error(
      `@didit-protocol/sdk-react-native: invalid "iosPodspecUrl" (${url}) - it must not contain a single quote.`
    );
  }

  return url;
}

function diditPodBlock(iosVariant, options, isRubyExpression = false) {
  const variantAssignment = isRubyExpression
    ? `  $DiditSdkIosVariant = ${iosVariant}`
    : `  $DiditSdkIosVariant = '${iosVariant}'`;
  const lines = [
    variantAssignment,
    `  $DiditSdkIosLinkage = '${options.iosLinkage}'`,
    `  $DiditSdkIosLocationEnabled = ${options.iosLocationEnabled}`,
  ];

  if (options.iosLinkage === 'spm' && pkg.diditNativeSdkVersions.source) {
    throw new Error('Native source builds require cocoapods iosLinkage.');
  }

  if (options.iosLinkage === 'spm') {
    // SdkReactNative.podspec declares DiditSDK as a SwiftPM dependency, so the
    // Podfile needs no pod declaration - only the globals it reads.
    return lines.join('\n');
  }

  // Location ships as complete variants: one subspec, never variant + add-on.
  // `autodetection` is deprecated and identical to `core` since native 4.10.0.
  lines.push(
    "  didit_sdk_location_suffix = $DiditSdkIosLocationEnabled ? '-Location' : ''",
    '  didit_sdk_subspec = case $DiditSdkIosVariant',
    '                      when \'all\'           then "DiditSDK/All#{didit_sdk_location_suffix}"',
    "                      when 'core', 'autodetection' then \"DiditSDK/Core#{didit_sdk_location_suffix}\"",
    '                      when \'nfc\'           then "DiditSDK/NFC#{didit_sdk_location_suffix}"',
    '                      else',
    '                        raise "Invalid $DiditSdkIosVariant \'#{$DiditSdkIosVariant}\'. Supported values: all, core, autodetection, nfc."',
    '                      end'
  );

  if (pkg.diditNativeSdkVersions.source) {
    lines.push(
      `  didit_source_script = Pod::Executable.execute_command('node', ['--print', "require.resolve('@didit-protocol/sdk-react-native/native-sdk-source')"]).strip`,
      `  didit_source_path = Pod::Executable.execute_command('node', [didit_source_script, 'ios']).strip`,
      '  pod didit_sdk_subspec, :path => didit_source_path'
    );
  } else {
    lines.push(
      `  pod didit_sdk_subspec, :podspec => '${options.iosPodspecUrl}'`
    );
  }

  return lines.join('\n');
}

// ── Android ──────────────────────────────────────────────────────────────────

/**
 * Injects the Didit Maven repository into android/build.gradle
 * (allprojects.repositories — used by Expo projects).
 */
function withDiditBuildGradle(config) {
  return withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.contents.includes(MAVEN_REPO)) {
      return mod;
    }

    const match = mod.modResults.contents.match(
      /allprojects\s*\{[\s\S]*?repositories\s*\{/
    );

    if (match) {
      mod.modResults.contents = mod.modResults.contents.replace(
        /allprojects\s*\{[\s\S]*?repositories\s*\{/,
        (m) => `${m}\n${MAVEN_LINE}`
      );
    }

    return mod;
  });
}

/**
 * Injects the Didit Maven repository into android/settings.gradle
 * (dependencyResolutionManagement.repositories — used by React Native CLI projects).
 */
function withDiditSettingsGradle(config) {
  return withSettingsGradle(config, (mod) => {
    if (mod.modResults.contents.includes(MAVEN_REPO)) {
      return mod;
    }

    const match = mod.modResults.contents.match(
      /dependencyResolutionManagement\s*\{[^}]*repositories\s*\{/
    );

    if (match) {
      mod.modResults.contents = mod.modResults.contents.replace(
        /dependencyResolutionManagement\s*\{[^}]*repositories\s*\{/,
        (m) => `${m}\n${MAVEN_LINE}`
      );
    }

    return mod;
  });
}

function withDiditNativeSource(config) {
  return withSettingsGradle(config, (mod) => {
    const line = `apply from: new File(providers.exec { commandLine('node', '--print', "require.resolve('@didit-protocol/sdk-react-native/package.json')") }.standardOutput.asText.get().trim()).toPath().resolveSibling('android/native-source.gradle').toFile()`;

    if (!mod.modResults.contents.includes('android/native-source.gradle')) {
      mod.modResults.contents += `\n${line}\n`;
    }

    return mod;
  });
}

/**
 * Adds BouncyCastle dependency exclusions and packaging rules to
 * android/app/build.gradle to avoid duplicate class and META-INF
 * conflicts from BouncyCastle transitive dependencies.
 *
 * The DiditSDK uses jdk18on BouncyCastle modules. Host apps may have
 * other dependencies that pull in older jdk15to18 or jdk15on variants,
 * causing duplicate class errors during Android builds.
 */
const DIDIT_ANDROID_BLOCK = `
    configurations.configureEach {
        exclude group: 'org.bouncycastle', module: 'bcprov-jdk15to18'
        exclude group: 'org.bouncycastle', module: 'bcutil-jdk15to18'
        exclude group: 'org.bouncycastle', module: 'bcpkix-jdk15to18'
        exclude group: 'org.bouncycastle', module: 'bcprov-jdk15on'
    }
    packaging {
        resources {
            pickFirsts += ['org/bouncycastle/**']
            excludes += 'META-INF/versions/9/OSGI-INF/MANIFEST.MF'
        }
    }`;

// Only extend complete, single-line Groovy literal lists. Expo Localization
// also emits BCP 47 resource qualifiers (e.g. b+he).
function extendLocaleFilter(line) {
  const match = line.match(
    /^([ \t]*(?:(?:resourceConfigurations|localeFilters)[ \t]*\+=[ \t]*\[|resConfigs[ \t]+))([^\]]+)(\]?)$/
  );
  if (!match) return line;
  const [, prefix, list, close] = match;
  if (prefix.endsWith('[') !== Boolean(close)) return line;
  const codes = new Set();
  for (const item of list.split(',')) {
    const literal = item.trim().match(/^(['"])([a-zA-Z0-9+-]+)\1$/);
    if (!literal) return line;
    codes.add(literal[2]);
  }
  const has = (code) => codes.has(code) || codes.has(`b+${code}`);
  let aliases = '';
  if (has('he') && !has('iw')) aliases += ', "iw"';
  if (has('id') && !has('in')) aliases += ', "in"';
  return prefix + list + aliases + close;
}

function preserveAndroidLocales(contents) {
  // Track only direct Android DSL blocks. Skip quoted text and comments so
  // braces in buildConfigField values or packaging globs don't change scope.
  const blocks = [];
  const ignored =
    /\/\/.*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/;
  const braces = /^[ \t]*(android|defaultConfig|androidResources)[ \t]*\{|[{}]/;
  const filter =
    /^([ \t]*(?:resourceConfigurations|localeFilters|resConfigs)\b[^\r\n/{}]*)(?:\r?\n|$)(?!\s*\.)/;
  const tokens = new RegExp(
    [ignored.source, braces.source, filter.source].join('|'),
    'gm'
  );
  return contents.replace(tokens, (token, block, body, offset) => {
    if (block || token === '{') blocks.push(block);
    if (token === '}') blocks.pop();
    if (!body || blocks.length !== 2 || blocks[0] !== 'android') return token;

    const scope = body.trimStart().startsWith('localeFilters')
      ? 'androidResources'
      : 'defaultConfig';
    if (blocks[1] !== scope) return token;

    const line = body.trimEnd();
    const updated = extendLocaleFilter(line) + token.slice(line.length);
    // Expo 55 appends the same declaration on each non-clean prebuild.
    if (updated !== token && contents.endsWith('\n' + updated, offset)) {
      return '';
    }
    return updated;
  });
}

/**
 * Applies to EVERY Android variant, because every variant ships
 * `didit-sdk-core`, and `didit-sdk-core` alone already pulls Bouncy Castle
 * jdk18on through two independent chains:
 *
 *   didit-sdk-core -> com.reown:android-core -> com.reown:foundation
 *                       -> org.bouncycastle:bcprov-jdk18on
 *   didit-sdk-core -> com.reown:android-core -> org.web3j:crypto
 *                       -> org.web3j:utils -> org.bouncycastle:bcprov-jdk18on
 *
 * (`didit-sdk-nfc` adds two more via a direct declaration and jmrtd.)
 * That collides with the jdk15to18 family host apps commonly bring in through
 * expo-updates, so release builds fail with duplicate classes. The variant
 * allowlist this replaces covered only `all` and `nfc`, which broke
 * `autodetection` (issue #34) and left `core` exposed to the same failure.
 *
 * Verified by resolving `me.didit:didit-sdk-core:4.5.3` on its own with Gradle:
 * 291 modules resolved, including org.bouncycastle:bcprov-jdk18on:1.78.1.
 */
function withDiditPackagingExclusion(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language === 'groovy') {
      mod.modResults.contents = preserveAndroidLocales(mod.modResults.contents);
    }
    if (mod.modResults.contents.includes('bcprov-jdk15to18')) {
      return mod;
    }

    mod.modResults.contents = mod.modResults.contents.replace(
      /android\s*\{/,
      (m) => `${m}\n${DIDIT_ANDROID_BLOCK}`
    );

    return mod;
  });
}

function withDiditAndroidVariantProperty(config, androidVariant) {
  return withGradleProperties(config, (mod) => {
    mod.modResults = mod.modResults.filter(
      (item) =>
        item.key !== 'diditSdkAndroidVariant' &&
        item.key !== 'diditSdkAndroidNfcEnabled'
    );
    mod.modResults.push({
      type: 'property',
      key: 'diditSdkAndroidVariant',
      value: androidVariant,
    });
    return mod;
  });
}

/**
 * Applies all Android Gradle mods so the plugin works with either project structure.
 */
function withDiditAndroidMaven(config, options) {
  config = withDiditBuildGradle(config);
  config = withDiditSettingsGradle(config);
  config = withDiditNativeSource(config);
  config = withDiditAndroidVariantProperty(config, options.androidVariant);
  config = withDiditPackagingExclusion(config);
  return config;
}

// ── iOS ──────────────────────────────────────────────────────────────────────

function withDiditIosVariantProperty(config, options) {
  return withPodfileProperties(config, (mod) => {
    mod.modResults[PODFILE_PROPS_KEY] = options.iosVariant;
    return mod;
  });
}

/**
 * Injects a single `pod 'DiditSDK', :podspec => ...` block into the host
 * Podfile so CocoaPods knows where to fetch the Didit native iOS SDK from
 * (it isn't published to the trunk).
 *
 * Idempotency, value updates, and the `# @generated begin … sync-…` marker
 * comments are all handled by `mergeContents` — repeated `expo prebuild`
 * runs converge to a stable Podfile and toggling `iosNfcEnabled` rewrites
 * the block in place.
 */
function withDiditIosPodspec(config, options) {
  return withPodfile(config, (mod) => {
    const isExpoPodfile = mod.modResults.contents.includes('use_expo_modules!');
    const newSrc = isExpoPodfile
      ? diditPodBlock(
          `podfile_properties.fetch('${PODFILE_PROPS_KEY}', '${options.iosVariant}')`,
          options,
          true
        )
      : diditPodBlock(options.iosVariant, options);

    const result = mergeContents({
      tag: POD_BLOCK_TAG,
      src: mod.modResults.contents,
      newSrc,
      anchor: isExpoPodfile ? /use_expo_modules!/ : /target\s+'.+'\s+do/,
      offset: isExpoPodfile ? 0 : 1,
      comment: '#',
    });

    if (result.didMerge || result.didClear) {
      mod.modResults.contents = result.contents;
    }

    return mod;
  });
}

// ── Combined Plugin ──────────────────────────────────────────────────────────

/**
 * Expo config plugin for @didit-protocol/sdk-react-native.
 *
 * Automatically configures:
 * - Android: Adds the Didit Maven repository to Gradle, packaging exclusions,
 *   and writes `diditSdkAndroidVariant` to gradle.properties.
 * - iOS: Writes `didit.iosVariant` to Podfile.properties.json and adds
 *   a DiditSDK variant block to the Podfile.
 */
function withDiditSdk(config, props) {
  const options = normalizeOptions(props);
  config = withDiditAndroidMaven(config, options);
  config = withDiditIosVariantProperty(config, options);
  config = withDiditIosPodspec(config, options);
  return config;
}

module.exports = createRunOncePlugin(withDiditSdk, pkg.name, pkg.version);
