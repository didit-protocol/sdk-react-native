package com.sdkreactnative

import me.didit.sdk.core.localization.SupportedLanguage

/**
 * Resolves the `languageCode` passed to `startVerification`. The native
 * lookup ignores case, reads `_` as `-`, maps `iw` to Hebrew and `cnr` to
 * Montenegrin; the iOS bridge mirrors these rules.
 */
internal fun resolveLanguageCode(code: String?): SupportedLanguage? =
    code?.let { SupportedLanguage.fromCode(it) }
