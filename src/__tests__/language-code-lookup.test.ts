import { readFileSync } from 'fs';
import { join } from 'path';

const repoRoot = join(__dirname, '..', '..');

const read = (relativePath: string) =>
  readFileSync(join(repoRoot, relativePath), 'utf8');

function iosLookupBody(): string {
  const source = read('ios/DiditSdkBridge.swift');
  const start = source.search(/private static func supportedLanguage\(/);
  const end = source.indexOf('\n        }\n', start);

  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);

  return source.slice(start, end);
}

describe('languageCode lookup', () => {
  it('uses the native fromCode lookup on Android', () => {
    const android = read(
      'android/src/main/java/com/sdkreactnative/SdkReactNativeModule.kt'
    );

    expect(android).toContain('SupportedLanguage.fromCode(code)');
  });

  it('resolves the configured code through the lookup on iOS', () => {
    const source = read('ios/DiditSdkBridge.swift');

    expect(source).toContain(
      'languageLocale: Self.supportedLanguage(languageCode)'
    );
    expect(source).not.toMatch(/\$0\.code == code/);
  });

  it('normalizes the code the way the Android SDK does', () => {
    const body = iosLookupBody();

    expect(body).toContain('replacingOccurrences(of: "_", with: "-")');
    expect(body).toContain('.lowercased()');
    expect(body).toMatch(/case "iw": normalized = "he"/);
    expect(body).toMatch(
      /case "sr-me": normalized = SupportedLanguage\.montenegrin\.code/
    );
    expect(body).toContain('$0.code.lowercased() == normalized');
  });
});
