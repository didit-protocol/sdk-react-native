package com.sdkreactnative

import me.didit.sdk.core.localization.SupportedLanguage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Runs `languageCode` through the bridge's lookup against the pinned native
 * SDK, with the same inputs as DiditSdkBridgeLanguageCodeTests on iOS.
 */
class LanguageCodeTest {

    @Test
    fun canonicalCodesKeepTheirLanguage() {
        for (language in SupportedLanguage.entries) {
            assertEquals(language.code, language, resolveLanguageCode(language.code))
        }
    }

    @Test
    fun alternativeSpellingsResolveToTheSameLanguage() {
        val expected = listOf(
            "pt_BR" to SupportedLanguage.PORTUGUESE_BRAZIL,
            "pt-br" to SupportedLanguage.PORTUGUESE_BRAZIL,
            "EN" to SupportedLanguage.ENGLISH,
            "zh-cn" to SupportedLanguage.CHINESE_SIMPLIFIED,
            "ZH_TW" to SupportedLanguage.CHINESE_TRADITIONAL,
            "iw" to SupportedLanguage.HEBREW,
            "IW" to SupportedLanguage.HEBREW,
            "sr-ME" to SupportedLanguage.MONTENEGRIN,
            "sr_me" to SupportedLanguage.MONTENEGRIN,
            "CNR" to SupportedLanguage.MONTENEGRIN,
        )

        for ((code, language) in expected) {
            assertEquals(code, language, resolveLanguageCode(code))
        }
    }

    @Test
    fun rejectedCodesGiveNoLanguage() {
        for (code in listOf("en-US", "zh-Hans", "", "xx")) {
            assertNull(code, resolveLanguageCode(code))
        }
        assertNull(resolveLanguageCode(null))
    }
}
