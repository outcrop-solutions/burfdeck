// Plugins are declared here once, with their versions from gradle/libs.versions.toml, and applied
// in app/build.gradle.kts.
plugins {
    alias(libs.plugins.android.application) apply false
    // Never applied. AGP 9 compiles Kotlin itself, and applying this plugin on top of it is an
    // error. Declaring it only puts the Kotlin version pinned in libs.versions.toml on the build's
    // classpath in place of the older one AGP ships with, so the Compose compiler plugin below,
    // which must match the Kotlin compiler's version exactly, has a matching compiler.
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
}
