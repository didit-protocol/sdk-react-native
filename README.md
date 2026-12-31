# DiditSDK for React Native

A React Native wrapper for the Didit Identity Verification SDK. Supports both iOS and Android with a unified TypeScript API built on React Native's New Architecture (TurboModules).

For sign-in, use the separate [authentication package](packages/auth-react-native/README.md).
Both packages pin the same native SDKs. Rebuild your app after updating them.

| React Native package | Version | iOS SDK | Android SDK |
| --- | --- | --- | --- |
| `@didit-protocol/sdk-react-native` | 4.19.0 | 4.19.0 | 4.19.0 |
| `@didit-protocol/auth-react-native` | 0.1.10 | 4.19.0 | 4.19.0 |

## Requirements

- React Native 0.76+ (New Architecture / TurboModules)
- Node.js 20+
- TypeScript 5+

### Platform Requirements

| Platform | Minimum Version | Notes |
|----------|----------------|-------|
| iOS | 13.0+ | NFC passport reading requires iOS 15.0+ |
| Android | API 24+ (7.0) | Kotlin 2.1.10+, Android Gradle Plugin 8.6.0+, Gradle 8.7+, JDK 17 |

## Permissions

The SDK uses the camera, optionally NFC, and location only for the Location verification step (see [Bank and Location verification steps](#bank-and-location-verification-steps)). Native permissions are declared by the underlying native SDKs and merged automatically where the platform supports it.

### iOS

Add the following keys to your app's `Info.plist`:

```xml
<key>NSCameraUsageDescription</key>
<string>Camera access is required to scan your identity documents for verification.</string>
<key>NSMicrophoneUsageDescription</key>
<string>Microphone access is required to record video for liveness verification.</string>
<key>NSPhotoLibraryUsageDescription</key>
<string>Photo library access is required to upload document images.</string>
<key>NFCReaderUsageDescription</key>
<string>NFC is used to read passport chip data for identity verification.</string>
```

Missing required iOS privacy keys will cause iOS to terminate the app as soon as the SDK accesses that protected resource.

#### NFC Configuration (for passport/ID chip reading)

1. **Add NFC Capability** in Xcode:
   - Select your target > Signing & Capabilities > + Capability > Near Field Communication Tag Reading

2. **Add ISO7816 Identifiers** to `Info.plist`:
   ```xml
   <key>com.apple.developer.nfc.readersession.iso7816.select-identifiers</key>
   <array>
       <string>D23300000045737445494420763335</string>
       <string>A0000002471001</string>
       <string>A0000002472001</string>
       <string>00000000000000</string>
   </array>
   ```

3. **Add an entitlements file** with NFC tag reading enabled:
   ```xml
   <key>com.apple.developer.nfc.readersession.formats</key>
   <array>
       <string>TAG</string>
   </array>
   ```

Make sure the app's provisioning profile includes the NFC Tag Reading capability. This NFC configuration is not needed when NFC is disabled.

### Android

The following permissions are declared in the native SDK's `AndroidManifest.xml` and merged automatically:

| Permission | Description |
|------------|-------------|
| `INTERNET` | Network access for API communication |
| `ACCESS_NETWORK_STATE` | Detect network availability |
| `CAMERA` | Document scanning and face verification |
| `NFC` | Read NFC chips in passports/ID cards |

Camera and NFC hardware features are declared as optional (`android:required="false"`), so your app can be installed on devices without these features.

#### Runtime Permissions

The SDK handles Android runtime permission requests automatically. When the user reaches a step that requires camera access:

1. The SDK prompts for camera permission if not already granted
2. If the user **denies** the permission, an error message is displayed with a "Try Again" button
3. If the user **grants** the permission, the verification flow continues

You do not need to request camera permission in your app code before calling `startVerification()` — the SDK manages this internally.

## Bank and Location verification steps

Workflows can include a **Bank** step (the person links a bank account) and a **Location** step (the device position is read once, with the person's consent). Both screens are drawn by the native SDKs, so this package needs no new API: they run inside `startVerification()` / `startVerificationWithWorkflow()`, and the outcome comes back as the same `VerificationResult`.

### Bank Link

Bank Link is the standalone bank product: it opens the connection flow on its own, outside a verification session, and keeps reading balances and transactions for as long as the person allows (or reads once, for a one-time link). Every screen, state and string is native; this package only carries the result and the events, under the same names, events and payload keys as native and the web SDK.

Bank Link is a preview in the native SDKs and is not switched on in this package yet: `diditNativeSdkVersions.bankLink` is `false`, so `presentBankLink` and `resumeBankLink` reject with the code `not_available`. A later release switches it on. When a presentation cannot open (no screen to present from), the promise rejects with the code `bank_link` and the message `Bank Link presentation was declined.`, on both platforms.

Create the link on your backend with `POST /v3/bank/links/` and pass its `client_token` (`blt_...`) to the app. **The API key stays on the server: it never reaches your app.**

```tsx
import {
  presentBankLink,
  onBankLinkEvent,
  type BankLinkResult,
} from '@didit-protocol/sdk-react-native';

const stop = onBankLinkEvent(({ name, payload }) => {
  console.log(name, payload.link_id);
});

try {
  const result: BankLinkResult = await presentBankLink(clientToken);
  if (result.type === 'success') {
    console.log('Linked', result.connectionId);
  } else {
    console.log('Ended', result.reason, result.step);
  }
} finally {
  stop();
}
```

Resume after relaunch, when the person was at their bank while the app was closed:

```tsx
import { resumeBankLink } from '@didit-protocol/sdk-react-native';

const resumed = await resumeBankLink(); // null when nothing is pending
if (resumed?.type === 'success') {
  console.log('Linked', resumed.connectionId, 'resumed:', resumed.resumed);
}
```

If your bank return is an app link or universal link, hand every address the app is opened with to the SDK; it decides whether the address is a link return, and the server decides the screen:

```tsx
import { handleBankLinkReturn } from '@didit-protocol/sdk-react-native';

// onOpenURL / onNewIntent
handleBankLinkReturn(url);
```

`presentBankLink` presents from the current view controller or activity, and `resumeBankLink` takes the same single-link slot, so a second call of either while a link is open rejects instead of replacing the first one's result.

### Bank

No setup. The native SDKs open the bank's page (or a page Didit hosts) in the system browser, so there is no permission, URL scheme or deep link to register.

### Location on iOS

Location ships in the native SDK as complete **Location variants**, not as an add-on: `Core-Location`, `NFC-Location` and `All-Location` for CocoaPods, `DiditSDKCoreLocation`, `DiditSDKNFCLocation` and `DiditSDKLocation` (all with Location) for SwiftPM. Exactly one DiditSDK variant may be declared, so this package picks it for you from your variant: `all` maps to `All-Location`, `core` and `autodetection` map to `Core-Location`, `nfc` maps to `NFC-Location`.

Set `$DiditSdkIosLocationEnabled = true` before `use_native_modules!` (or `DIDIT_SDK_IOS_LOCATION_ENABLED=true`) and keep a single `pod didit_sdk_subspec` line as shown in [React Native CLI](#ios), with the Location mapping. With SwiftPM linkage the same flag selects the Location product and needs no pod line. Expo users set `iosLocationEnabled: true` in this package's plugin options and run prebuild. Without Location enabled, or without `NSLocationWhenInUseUsageDescription`, the step shows no prompt, reports that the device cannot place the person, and the workflow's own rules decide.

Add the purpose strings to `Info.plist`. `NSLocationTemporaryUsageDescriptionDictionary` is optional: it lets the step ask once for precise location when the person granted only an approximate one (iOS 14+), and its key must be exactly `DiditLocationVerification`.

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>Your location is used to confirm where you are for this verification.</string>
<key>NSLocationTemporaryUsageDescriptionDictionary</key>
<dict>
    <key>DiditLocationVerification</key>
    <string>This verification needs your precise location once.</string>
</dict>
```

iOS picks these strings by the device language, not by the SDK's `languageCode`, so translate them in each `<lang>.lproj/InfoPlist.strings`. The precise-location string is translated under its purpose key. For example `es.lproj/InfoPlist.strings`:

```
"NSLocationWhenInUseUsageDescription" = "Tu ubicación se usa para confirmar dónde estás en esta verificación.";
"DiditLocationVerification" = "Esta verificación necesita tu ubicación precisa una vez.";
```

With Expo, set the same keys in `app.json` and translate them with [`locales`](https://docs.expo.dev/guides/localization/#translating-app-metadata):

```json
{
  "expo": {
    "plugins": [
      ["@didit-protocol/sdk-react-native", { "iosLocationEnabled": true }]
    ],
    "ios": {
      "infoPlist": {
        "NSLocationWhenInUseUsageDescription": "Your location is used to confirm where you are for this verification.",
        "NSLocationTemporaryUsageDescriptionDictionary": {
          "DiditLocationVerification": "This verification needs your precise location once."
        }
      }
    },
    "locales": {
      "es": "./locales/es.json"
    }
  }
}
```

where `locales/es.json` is:

```json
{
  "ios": {
    "NSLocationWhenInUseUsageDescription": "Tu ubicación se usa para confirmar dónde estás en esta verificación.",
    "DiditLocationVerification": "Esta verificación necesita tu ubicación precisa una vez."
  }
}
```

Both example apps in this repository declare these strings in English and Spanish.

Once your app links the module, declare **Precise Location** and **Coarse Location** in App Store Connect under **App Functionality**, linked to the user and not used for tracking. The SDK reads one position per attempt, only while the step is on screen, and never in the background.

### Location on Android

The native SDK declares `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION`, plus the location hardware features as optional (`android:required="false"`), and they merge into your app automatically. It asks for them at runtime only when a workflow reaches the step, after a screen that explains why, and the person can grant precise or approximate location. If your app never runs the step, you can remove them from the merged manifest (the `<manifest>` element needs `xmlns:tools="http://schemas.android.com/tools"`):

```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" tools:node="remove" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" tools:node="remove" />
```

A session that still reaches the step then reports the location as unavailable, without a prompt. If you keep them, declare **Approximate location** and **Precise location** as collected data in your Google Play Data safety form.

## Native SDK Variants

NFC is enabled by default on both platforms. Automatic capture is available in every variant.

The React Native plugin can install the same native SDK variants exposed by the iOS and Android SDKs:

| Variant | NFC passport reading | Use when |
|---------|----------------------|----------|
| `all` | Yes | You want the complete SDK (default) |
| `core` | No | You do not need NFC passport reading |
| `nfc` | Yes | You want the NFC variant |
| `autodetection` | No | Deprecated: identical to `core` |

When NFC is disabled, you do not need iOS NFC capabilities, NFC entitlements, Android NFC packaging rules, or NFC-related provisioning setup.

## Installation

### Expo

```sh
npx expo install @didit-protocol/sdk-react-native
```

Then add the config plugin to your `app.json` (or `app.config.js`). The default native variant is `all`:

```json
{
  "expo": {
    "plugins": ["@didit-protocol/sdk-react-native"]
  }
}
```

To choose a smaller native variant:

```json
{
  "expo": {
    "plugins": [
      [
        "@didit-protocol/sdk-react-native",
        {
          "iosVariant": "core",
          "androidVariant": "core"
        }
      ]
    ]
  }
}
```

That's it. The plugin automatically configures both platforms:
- **Android:** Adds the Didit Maven repository to Gradle and writes `diditSdkAndroidVariant`
- **iOS:** Adds the DiditSDK podspec to the Podfile and sets `$DiditSdkIosVariant`

Supported `iosVariant` / `androidVariant` values are `all`, `core`, `autodetection`, and `nfc`. The legacy booleans (`iosNfcEnabled`, `iosAutoDetectionEnabled`, `androidNfcEnabled`) still work, but `iosVariant` / `androidVariant` are preferred for new integrations.

Pass `"iosLinkage": "spm"` to resolve the native iOS SDK through Swift Package Manager instead of CocoaPods - the plugin then writes no `pod 'DiditSDK'` line at all. See [Swift Package Manager](#swift-package-manager-optional) for the caveats. The default is `cocoapods`.

The iOS podspec URL is derived from the native SDK version this package pins (`diditNativeSdkVersions.ios` in its `package.json`), so it always matches the `DiditSDK` version the podspec depends on. To point CocoaPods at a fork, mirror, or prerelease tag instead, pass `iosPodspecUrl`:

```json
[
  "@didit-protocol/sdk-react-native",
  {
    "iosPodspecUrl": "https://raw.githubusercontent.com/didit-protocol/sdk-ios/4.19.0/DiditSDK.podspec"
  }
]
```

> **Note:** This SDK uses native modules (camera, NFC) that are not available in Expo Go. You must use a [development build](https://docs.expo.dev/develop/development-builds/introduction/) or run `npx expo prebuild` to generate the native projects.

### React Native CLI

```sh
npm install @didit-protocol/sdk-react-native
# or
yarn add @didit-protocol/sdk-react-native
```

#### iOS

Add the DiditSDK pod to your `Podfile` (it's not on CocoaPods trunk). The default native variant is `all`:

```ruby
# Pick one: 'all', 'core', 'nfc' ('autodetection' is deprecated and identical to 'core')
$DiditSdkIosVariant = 'all'

def max_ios_version(*versions)
  versions.map(&:to_s).max_by { |version| Gem::Version.new(version) }
end

didit_sdk_ios_deployment_target = ['all', 'nfc'].include?($DiditSdkIosVariant) ? max_ios_version(min_ios_version_supported, '15.0') : min_ios_version_supported
platform :ios, didit_sdk_ios_deployment_target

# Inside your app target:
# Location ships as complete variants (All-Location, Core-Location, NFC-Location)
$DiditSdkIosLocationEnabled = false # true to enable the Location step
didit_sdk_location_suffix = $DiditSdkIosLocationEnabled ? '-Location' : ''
didit_sdk_subspec = case $DiditSdkIosVariant
                    when 'all'           then "DiditSDK/All#{didit_sdk_location_suffix}"
                    when 'core', 'autodetection' then "DiditSDK/Core#{didit_sdk_location_suffix}"
                    when 'nfc'           then "DiditSDK/NFC#{didit_sdk_location_suffix}"
                    else
                      raise "Invalid $DiditSdkIosVariant '#{$DiditSdkIosVariant}'. Supported values: all, core, autodetection, nfc."
                    end
pod didit_sdk_subspec, :podspec => 'https://raw.githubusercontent.com/didit-protocol/sdk-ios/4.19.0/DiditSDK.podspec'
```

##### Swift Package Manager (optional)

On React Native 0.75+ you can skip the `pod` declaration entirely and let SwiftPM resolve the native SDK straight from the `sdk-ios` repo. Set the linkage instead of declaring the pod:

```ruby
# Pick one: 'all', 'core', 'autodetection', 'nfc'
$DiditSdkIosVariant = 'all'
$DiditSdkIosLinkage = 'spm'

def max_ios_version(*versions)
  versions.map(&:to_s).max_by { |version| Gem::Version.new(version) }
end

didit_sdk_ios_deployment_target = ['all', 'nfc'].include?($DiditSdkIosVariant) ? max_ios_version(min_ios_version_supported, '15.0') : min_ios_version_supported
platform :ios, didit_sdk_ios_deployment_target

# No `pod 'DiditSDK'` line needed - SdkReactNative.podspec declares it as a
# SwiftPM dependency on the matching sdk-ios tag.
```

`DIDIT_SDK_IOS_LINKAGE=spm` works too, and Expo users can pass `"iosLinkage": "spm"` to the config plugin. `cocoapods` remains the default.

If you switch an existing project to `spm`, **remove the `pod didit_sdk_subspec, :podspec => ...` line** - leaving both in place links the same framework twice. React Native warns that SwiftPM packages combined with statically linked pods can produce linker errors; if you hit those, build with `USE_FRAMEWORKS=dynamic` ([details](https://github.com/facebook/react-native/pull/44627#issuecomment-2123119711)).

Then install dependencies:

```sh
cd ios
bundle exec pod install
```

To switch variants, clean CocoaPods first so the previous variant is not reused:

```sh
cd ios
rm -rf Pods Podfile.lock

# Edit $DiditSdkIosVariant in your Podfile, then:
bundle exec pod install
```

#### Android

Nothing to add for the Didit SDK itself: the package adds Didit's Maven repository
(the `me.didit` group only) to your build. Its wallet dependencies come from JitPack,
which React Native's Gradle plugin already gives every app. An app whose `settings.gradle` sets `repositoriesMode` to `PREFER_SETTINGS` lists the same repository there
(`https://raw.githubusercontent.com/didit-protocol/sdk-android/main/repository`, group `me.didit`), because that mode ignores repositories added by a build file.

By default, the React Native plugin depends on the full Android SDK (`all`). To choose another variant, add this to `android/gradle.properties`:

```properties
diditSdkAndroidVariant=core
```

Supported values are `all`, `core`, `autodetection`, and `nfc`. The legacy `diditSdkAndroidNfcEnabled=false` property still maps to `core` for backwards compatibility, but `diditSdkAndroidVariant` is preferred for new integrations.

The native SDK dependencies for both platforms are declared in the library and resolved automatically.

## Quick Start

### Option A: Start verification with a session token

If your backend creates the verification session and returns a token:

```tsx
import { startVerification, VerificationStatus } from '@didit-protocol/sdk-react-native';

const result = await startVerification('your-session-token');

switch (result.type) {
  case 'completed':
    console.log('Status:', result.session.status);
    console.log('Session ID:', result.session.sessionId);
    break;
  case 'cancelled':
    console.log('User cancelled');
    break;
  case 'failed':
    console.log('Error:', result.error.type, result.error.message);
    break;
}
```

### Option B: Start verification with a workflow ID

If you want the SDK to create the session using a workflow ID:

```tsx
import { startVerificationWithWorkflow } from '@didit-protocol/sdk-react-native';

const result = await startVerificationWithWorkflow('your-workflow-id', {
  vendorData: 'user-123',
  config: { loggingEnabled: true },
});
```

## Configuration

Both `startVerification` and `startVerificationWithWorkflow` accept a `DiditConfig` object to customize the SDK behavior. For `startVerification`, pass it as the second argument. For `startVerificationWithWorkflow`, pass it inside the `options.config` field.

```tsx
import { startVerification } from '@didit-protocol/sdk-react-native';

// With startVerification — config is the second argument
const result = await startVerification('your-session-token', {
  languageCode: 'es',
  showLanguageSelector: true,
  fontFamily: 'Avenir',
  loggingEnabled: true,
  showCloseButton: true,
  showExitConfirmation: true,
  closeOnComplete: false,
});

// With startVerificationWithWorkflow — config is inside options
const result = await startVerificationWithWorkflow('your-workflow-id', {
  vendorData: 'user-123',
  config: {
    languageCode: 'es',
    showLanguageSelector: true,
    loggingEnabled: true,
    showCloseButton: true,
    showExitConfirmation: true,
  },
});
```

### Configuration Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `languageCode` | `string` | Device locale | ISO 639-1 language code (e.g. `"en"`, `"fr"`, `"ar"`) |
| `showLanguageSelector` | `boolean` | `false` | Show the web-style language selector on the welcome screen |
| `fontFamily` | `string` | System font | Custom font family name |
| `loggingEnabled` | `boolean` | `false` | Enable SDK debug logging |
| `showCloseButton` | `boolean` | `true` | Show close (X) button on verification step screens |
| `showExitConfirmation` | `boolean` | `true` | Show confirmation dialog when user attempts to exit |
| `closeOnComplete` | `boolean` | `false` | Automatically dismiss verification UI when complete |
| `defaultDocumentCamera` | `CameraLens` | Native default (`back`) | Lens used when first entering the document capture screen |
| `defaultLivenessCamera` | `CameraLens` | Native default (`front`) | Lens used when first entering the liveness (passive face) capture screen |
| `showDocumentCameraSwitchButton` | `boolean` | `true` | Show the in-capture camera switcher on the document screen |
| `showLivenessCameraSwitchButton` | `boolean` | `true` | Show the in-capture camera switcher on the liveness screen |

All fields are optional. If no config is provided, the SDK uses sensible defaults.

### `languageCode`

Sets the language for the entire verification UI. Pass an ISO 639-1 code (e.g. `"en"`, `"fr"`, `"es"`, `"ar"`). If not set, the SDK automatically detects the device locale and falls back to English.

```tsx
// Force French
await startVerification(token, { languageCode: 'fr' });

// Use device locale (default — no config needed)
await startVerification(token);
```

#### Android resource filters

Keep using `languageCode: 'he'` for Hebrew and `'id'` for Indonesian. If your
app filters Android resources, Android can fall back to English when the filter
drops the legacy qualifier. Add `iw` alongside `he` and `in` alongside `id`
only for languages you already include. Leave unfiltered apps unchanged.

For example, an app keeping English, Hebrew and Indonesian can use this in
`android/app/build.gradle` under `defaultConfig`:

```groovy
resourceConfigurations += ["en", "he", "iw", "id", "in"]
```

In Expo, list the SDK plugin **before** `expo-localization` so its Gradle mod
sees the generated filter. It extends single-line Groovy literal lists in
`resourceConfigurations += [...]`, `localeFilters += [...]` and `resConfigs "…"`,
including `b+he` and `b+id`. Check the generated file after prebuild. For bare
projects, Kotlin DSL, computed or regional filters, or plugins that write later,
keep the pairs in the host filter or the plugin that generates it.

Android SDK 4.19.0 includes Hebrew `iw` resources. Pass `he` for Hebrew on this
version. Explicit `he-IL` support requires a native update. Indonesian requires a
native SDK that ships `values-in`, which 4.19.0 lacks.

### `showLanguageSelector`

Set this to `true` to let users change the verification language from the welcome screen. The selector is hidden by default.

```tsx
await startVerification(token, { showLanguageSelector: true });
```

### `fontFamily`

Overrides the font used throughout the SDK UI. The font must be registered in your app's native configuration:

- **iOS:** Add the font file to your Xcode project and list it in `Info.plist` under `UIAppFonts`.
- **Android:** Place the font file in `android/app/src/main/res/font/`.

```tsx
await startVerification(token, { fontFamily: 'Avenir' });
```

If not set, the SDK uses the platform's default system font.

### `loggingEnabled`

Enables verbose debug logging from the native SDK. Useful during development to inspect the SDK's internal state, API calls, and error details. Should be disabled in production.

```tsx
// Enable logging for debugging
await startVerification(token, { loggingEnabled: true });
```

### Camera Settings

Control which camera lens opens by default on the document and liveness capture screens, and whether the in-capture camera switcher is shown to the user.

```tsx
import { CameraLens, startVerification } from '@didit-protocol/sdk-react-native';

await startVerification(token, {
  defaultDocumentCamera: CameraLens.Back, // back is the native default
  defaultLivenessCamera: CameraLens.Front, // front is the native default
  showDocumentCameraSwitchButton: true, // false to lock to the chosen lens
  showLivenessCameraSwitchButton: true,
});
```

If the requested lens is not present on the device, the native SDK falls back to the first available camera so capture still works. The switcher is also automatically hidden on single-camera devices regardless of the `show…SwitchButton` flag.

### Language Settings

The SDK supports 54 languages. If no language is specified, the SDK uses the device locale with English as fallback.

```tsx
// Use device locale (default)
await startVerification(token);

// Force a specific language
await startVerification(token, { languageCode: 'fr' });
```

#### Supported Languages

| Language | Code | Language | Code |
|----------|------|----------|------|
| Albanian | `sq` | Kazakh | `kk` |
| Arabic | `ar` | Korean | `ko` |
| Armenian | `hy` | Kyrgyz | `ky` |
| Bengali | `bn` | Latvian | `lv` |
| Bosnian | `bs` | Lithuanian | `lt` |
| Bulgarian | `bg` | Macedonian | `mk` |
| Catalan | `ca` | Malay | `ms` |
| Chinese | `zh` | Montenegrin | `cnr` |
| Chinese (Simplified) | `zh-CN` | Norwegian | `no` |
| Chinese (Traditional) | `zh-TW` | Persian | `fa` |
| Croatian | `hr` | Polish | `pl` |
| Czech | `cs` | Portuguese | `pt` |
| Danish | `da` | Portuguese (Brazil) | `pt-BR` |
| Dutch | `nl` | Romanian | `ro` |
| English | `en` | Russian | `ru` |
| Estonian | `et` | Serbian | `sr` |
| Finnish | `fi` | Slovak | `sk` |
| French | `fr` | Slovenian | `sl` |
| Georgian | `ka` | Somali | `so` |
| German | `de` | Spanish | `es` |
| Greek | `el` | Swedish | `sv` |
| Hebrew | `he` | Thai | `th` |
| Hindi | `hi` | Turkish | `tr` |
| Hungarian | `hu` | Ukrainian | `uk` |
| Indonesian | `id` | Uzbek | `uz` |
| Italian | `it` | Vietnamese | `vi` |
| Japanese | `ja` | Mongolian | `mn` |

## Advanced Session Parameters

For advanced session parameters such as `contact_details`, `expected_details`, `metadata`, and `callback`, use the **Backend Session** method. Your backend calls [POST /v3/session/](https://docs.didit.me) with full parameters, then passes the `session_token` to the SDK:

```tsx
// Your backend creates the session with advanced parameters:
// POST /v3/session/ with contact_details, expected_details, metadata, etc.
// Then passes the session_token to the SDK:
const result = await startVerification(sessionTokenFromBackend);
```

> **Note:** The `startVerificationWithWorkflow` method only supports `vendorData`. For any other session parameters, use the Backend Session method.

### Full Workflow Example

```tsx
const result = await startVerificationWithWorkflow('your-workflow-id', {
  vendorData: 'user-123',
  config: {
    languageCode: 'en',
    loggingEnabled: true,
    showCloseButton: true,
    showExitConfirmation: true,
  },
});
```

## Verification Results

> **The result in the app is only for the screen.** Grant access only on your server, after the signed [webhook](https://docs.didit.me/integration/webhooks) or a server call to the Didit API confirms the status.

Both `startVerification` and `startVerificationWithWorkflow` return a `Promise<VerificationResult>`. The result is a discriminated union — use the `type` field to determine the outcome.

### Result Types

| Type | Description | Fields |
|------|-------------|--------|
| `completed` | Verification flow completed | `session` (always present) |
| `cancelled` | User cancelled the flow | `session` (optional) |
| `failed` | An error occurred | `error` (always present), `session` (optional) |

### SessionData

| Property | Type | Description |
|----------|------|-------------|
| `sessionId` | `string` | The unique session identifier |
| `status` | `VerificationStatus` | `Approved`, `Pending`, or `Declined` |

### VerificationError

| Property | Type | Description |
|----------|------|-------------|
| `type` | `VerificationErrorType` | Error category (see table below) |
| `message` | `string` | Human-readable error description |

### Error Types

| Error Type | Description |
|------------|-------------|
| `sessionExpired` | The session has expired |
| `networkError` | Network connectivity issue |
| `cameraAccessDenied` | Camera permission not granted |
| `notInitialized` | SDK not initialized (Android only) |
| `apiError` | API request failed |
| `retryBlocked` | A previous verification was not approved and the maximum number of retries was reached |
| `unknown` | Other error with message |

### Handling Results

```tsx
import {
  startVerification,
  VerificationStatus,
  type VerificationResult,
} from '@didit-protocol/sdk-react-native';

async function verify(token: string) {
  const result: VerificationResult = await startVerification(token);

  switch (result.type) {
    case 'completed':
      switch (result.session.status) {
        case VerificationStatus.Approved:
          console.log('Identity verified!');
          break;
        case VerificationStatus.Pending:
          console.log('Verification under review.');
          break;
        case VerificationStatus.Declined:
          console.log('Verification declined.');
          break;
      }
      console.log('Session ID:', result.session.sessionId);
      break;

    case 'cancelled':
      console.log('User cancelled the verification.');
      if (result.session) {
        console.log('Session ID:', result.session.sessionId);
      }
      break;

    case 'failed':
      console.log(`Error [${result.error.type}]: ${result.error.message}`);
      break;
  }
}
```

## Complete Example

```tsx
import { useState, useCallback } from 'react';
import {
  Text,
  View,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  SafeAreaView,
} from 'react-native';
import {
  startVerification,
  startVerificationWithWorkflow,
  VerificationStatus,
  type VerificationResult,
} from '@didit-protocol/sdk-react-native';

export default function App() {
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);

  const handleVerify = useCallback(async () => {
    if (!token.trim()) {
      Alert.alert('Error', 'Please enter a session token.');
      return;
    }

    setLoading(true);
    try {
      const result = await startVerification(token.trim(), {
        loggingEnabled: true,
      });
      showResult(result);
    } catch (error) {
      Alert.alert('Error', `Unexpected error: ${error}`);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const showResult = (result: VerificationResult) => {
    switch (result.type) {
      case 'completed':
        Alert.alert(
          'Verification Complete',
          `Status: ${result.session.status}\nSession: ${result.session.sessionId}`
        );
        break;
      case 'cancelled':
        Alert.alert('Cancelled', 'The user cancelled the verification.');
        break;
      case 'failed':
        Alert.alert('Failed', `${result.error.type}: ${result.error.message}`);
        break;
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, padding: 24, justifyContent: 'center' }}>
      <TextInput
        placeholder="Enter session token..."
        value={token}
        onChangeText={setToken}
        autoCapitalize="none"
        style={{
          borderWidth: 1,
          borderColor: '#ccc',
          borderRadius: 8,
          padding: 12,
          marginBottom: 16,
        }}
      />
      <TouchableOpacity
        onPress={handleVerify}
        disabled={loading}
        style={{
          backgroundColor: '#1a1a1a',
          borderRadius: 8,
          padding: 16,
          alignItems: 'center',
        }}
      >
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={{ color: '#fff', fontWeight: '600' }}>
            Start Verification
          </Text>
        )}
      </TouchableOpacity>
    </SafeAreaView>
  );
}
```

## API Reference

### `startVerification(token, config?)`

Start verification with an existing session token.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `token` | `string` | Yes | Session token from the Didit API |
| `config` | `DiditConfig` | No | SDK configuration options |

Returns: `Promise<VerificationResult>`

### `startVerificationWithWorkflow(workflowId, options?)`

Start verification by creating a new session with a workflow ID.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `workflowId` | `string` | Yes | Workflow ID that defines verification steps |
| `options` | `WorkflowOptions` | No | Workflow options (see below) |

Returns: `Promise<VerificationResult>`

#### WorkflowOptions

| Field | Type | Description |
|-------|------|-------------|
| `vendorData` | `string` | Your user identifier or reference |
| `config` | `DiditConfig` | SDK configuration options |

> **Note:** For advanced session parameters (`contactDetails`, `expectedDetails`, `metadata`), use the Backend Session method (`startVerification` with a token created via POST /v3/session/).

### `submitTransaction(transactionToken, transaction, options?)`

Submit a transaction directly from the device. Requires a transaction SDK token minted by your backend via `POST /v3/transactions/sdk-token/`. Device intelligence is attached automatically. `autoLaunchAction` (default `true`) auto-launches only a `wallet_ownership` action natively, invoking `options.onTransactionUpdated` once it completes; a `verification_session` action is never auto-launched and is always returned on `result.actionRequired` for your app to launch with its own Didit verification integration. Full guide: [SDK Transaction Submission](https://docs.didit.me/transaction-monitoring/sdk-transaction-submission).

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `transactionToken` | `string` | Yes | Transaction SDK token (sent as `X-Transaction-Token`) |
| `transaction` | `DiditTransaction` | Yes | Transaction payload (`txnId` required; `info`, `subject`, `counterparty`, `travelRule`, ...) |
| `options` | `DiditTransactionOptions` | No | `baseUrl`, `autoLaunchAction` (default `true`), `onTransactionUpdated` callback |

Returns: `Promise<DiditTransactionResult>` with `transactionId`, `status`, `travelRuleStatus?`, and `actionRequired?`.

Throws: `DiditTransactionError` with `code` set to `invalid_token`, `expired_token`, `validation` (see `fieldErrors`), or `network`.

```tsx
import { submitTransaction, DiditTransactionError } from '@didit-protocol/sdk-react-native';

try {
  const result = await submitTransaction(sdkToken, {
    txnId: 'order-123',
    type: 'crypto',
    info: { direction: 'outbound', amount: 0.25, currency: 'ETH' },
    travelRule: { required: true },
  }, {
    onTransactionUpdated: (updated) => console.log('Refreshed:', updated.status),
  });
  console.log(result.transactionId, result.actionRequired?.type);
} catch (error) {
  if (error instanceof DiditTransactionError) {
    console.log(error.code, error.fieldErrors);
  }
}
```

A `verification_session` action is returned, not auto-launched - launch it yourself with `startVerification`:

```tsx
import { submitTransaction, startVerification } from '@didit-protocol/sdk-react-native';

const result = await submitTransaction(sdkToken, transaction);

if (result.actionRequired?.type === 'verification_session') {
  const { sessionToken } = result.actionRequired;
  const verification = await startVerification(sessionToken!);
  console.log('Verification result:', verification.type);
}
```

### `getTransaction(transactionToken, transactionId, options?)`

Fetch the current state of a transaction previously submitted with the same token.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `transactionToken` | `string` | Yes | Transaction SDK token |
| `transactionId` | `string` | Yes | `transactionId` returned by `submitTransaction` |
| `options` | `DiditTransactionOptions` | No | `baseUrl` override |

Returns: `Promise<DiditTransactionResult>`

### `presentBankLink(token, options?)`

Open a Bank Link. Every screen, state and string is native.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `token` | `string` | Yes | The link's `client_token` (`blt_...`) from `POST /v3/bank/links/` |
| `options` | `BankLinkOptions` | No | `config` (`DiditConfig`) for language, font and logging |

Returns: `Promise<BankLinkResult>`, resolved once, as `{ type: 'success', linkId, connectionId?, checkId?, resumed? }` or `{ type: 'exit', reason, step?, resumed? }`. `reason` is one of `closed`, `cancelled`, `bank_unavailable`, `expired`, `failed`.

Throws: when a link is already open, or when the native result cannot be read.

### `resumeBankLink()`

Pick up a link whose bank hop outlived the app, for example after the app was killed in the background. Call it once at start-up.

Returns: `Promise<BankLinkResult | null>` - the result with `resumed: true`, or `null` when nothing is pending.

On Android it waits up to 30 seconds for the host activity when the call arrives before it is attached, then rejects with `no_activity`; it also rejects while a link is already open, so it never replaces the callbacks of a presentation in flight.

### `onBankLinkEvent(listener)`

Listen to the events of a Bank Link. Subscribe before `presentBankLink` to see `opened` and every step after it.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `listener` | `(event: BankLinkEvent) => void` | Yes | Called once per event |

Returns: `() => void` - the unsubscribe function.

| Event | Payload keys |
|-------|--------------|
| `opened` | `link_id`, `mode`, `access`, `presentation` |
| `consent_shown` | `link_id`, `consent_version` |
| `consent_accepted` | `link_id`, `consent_version` |
| `institution_selected` | `link_id`, `institution_id`, `country` |
| `bank_redirect` | `link_id`, `via` |
| `bank_returned` | `link_id`, `result` |
| `accounts_selected` | `link_id`, `count` |
| `success` | `link_id`, `connection_id?`, `check_id?` |
| `exit` | `link_id`, `reason`, `step` |
| `error` | `link_id`, `code` |

Every payload includes `link_id`, which is `null` until the ID is known. Replayed terminal events may also carry `resumed`. Payloads carry ids only: never a name, an account number, a token or an email. `success` and `exit` fire at most once each, and never both for one link.

### `handleBankLinkReturn(url)`

Hand an address the app was opened with to the SDK, for hosts whose bank return is an app link or universal link. Call it from `onOpenURL`/`onNewIntent` with every address: native decides whether it is a link return.

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `url` | `string` | Yes | The address the app was opened with |

Returns: `void`.

## Exported Types

```tsx
import {
  // Functions
  startVerification,
  startVerificationWithWorkflow,
  submitTransaction,
  getTransaction,
  presentBankLink,
  resumeBankLink,
  onBankLinkEvent,
  handleBankLinkReturn,

  // Enum
  VerificationStatus,

  // Classes
  DiditTransactionError,

  // Types
  type VerificationResult,
  type VerificationCompleted,
  type VerificationCancelled,
  type VerificationFailed,
  type VerificationError,
  type VerificationErrorType,
  type SessionData,
  type DiditConfig,
  type ContactDetails,
  type ExpectedDetails,
  type WorkflowOptions,
  type DiditTransaction,
  type DiditTransactionInfo,
  type DiditTransactionParticipant,
  type DiditTransactionPaymentMethod,
  type DiditTravelRule,
  type DiditTransactionActionRequired,
  type DiditTransactionResult,
  type DiditTransactionOptions,
  type DiditTransactionErrorCode,
  type BankLinkOptions,
  type BankLinkResult,
  type BankLinkSuccess,
  type BankLinkExit,
  type BankLinkExitReason,
  type BankLinkStep,
  type BankLinkEvent,
  type BankLinkEventName,
  type BankLinkEventPayload,
  type BankLinkEventListener,
} from '@didit-protocol/sdk-react-native';
```

## Running the Example App

The repository includes a fully functional example app.

### iOS

```sh
yarn install
cd example/ios && bundle exec pod install && cd ../..
yarn run:ios
```

To run on a real device, open `example/ios/SdkReactNativeExample.xcworkspace` in Xcode, configure your signing team, and select your device.

### Android

```sh
yarn install
yarn run:android
```

## License

Copyright (c) 2026 Didit. All rights reserved.
