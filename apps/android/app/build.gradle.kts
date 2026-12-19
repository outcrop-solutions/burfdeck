plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The app's version, from gradle.properties, or from `-PburfdeckVersion=…` for a release build.
val burfdeckVersion: String = providers.gradleProperty("burfdeckVersion").get()

// Android also wants a whole number, the version code, to tell which of two installs is newer: it
// refuses to install a copy whose number is lower than the one on the phone. It is made from the
// version, so it cannot be forgotten, and it goes up with every release, pre-releases included:
//
//   major × 1,000,000 + minor × 10,000 + patch × 100 + the last two digits
//
// The last two digits are 99 for a release, and for a pre-release (0.3.0-beta.2) the number at the
// end of its label, so 0.3.0-beta.1 is 30001, 0.3.0-beta.2 is 30002 and 0.3.0 itself is 30099:
// every pre-release sorts below its release and below the next one. Pre-releases of one version
// are ordered by that number alone, so count on across words (beta.1, beta.2, rc.3). 0.0.0, a
// development build, is 99.
//
// Minor and patch must stay under 100 and a pre-release's number under 99, or two versions could
// share a number; the build refuses a version that breaks that rather than ship a wrong order.
// Android's limit on the number, 2,100,000,000, then allows majors up to 2,099.
val burfdeckVersionCode: Int = run {
    val parts = burfdeckVersion.substringBefore('-').split('.').map { it.toInt() }
    require(parts.size == 3) { "burfdeckVersion must be three numbers, such as 0.3.0: $burfdeckVersion" }
    val (major, minor, patch) = parts
    require(minor < 100 && patch < 100) { "The version code needs minor and patch under 100: $burfdeckVersion" }
    val label = burfdeckVersion.substringAfter('-', "")
    val last = if (label.isEmpty()) 99 else Regex("[0-9]+$").find(label)?.value?.toInt() ?: 0
    require(label.isEmpty() || last < 99) { "A pre-release's number must be under 99: $burfdeckVersion" }
    major * 1_000_000 + minor * 10_000 + patch * 100 + last
}

// The key a release is signed with, handed in by scripts/android.sh for one build through four
// environment variables (docs/remote.md, "Installing the app"). The key itself lives outside the
// repository, and never in it: anyone holding it could publish an update the phone would accept
// as burfdeck's.
//
// Without BURFDECK_ANDROID_KEYSTORE the release build is left unsigned (app-release-unsigned.apk),
// which no phone will install, so it can never be mistaken for a release. It is deliberately not
// signed with Android's debug key instead: a phone that installed a debug-signed copy would refuse
// every real release over it.
val releaseKeystore: String? = providers.environmentVariable("BURFDECK_ANDROID_KEYSTORE").orNull
val releaseStorePassword: String? = providers.environmentVariable("BURFDECK_ANDROID_KEYSTORE_PASSWORD").orNull
val releaseKeyAlias: String = providers.environmentVariable("BURFDECK_ANDROID_KEY_ALIAS").orNull ?: "burfdeck"
// A PKCS12 keystore, which keytool makes by default, has one password for the store and the key,
// so the key's password defaults to the store's.
val releaseKeyPassword: String? = providers.environmentVariable("BURFDECK_ANDROID_KEY_PASSWORD").orNull ?: releaseStorePassword

android {
    namespace = "dev.burfdeck.remote"

    compileSdk {
        version = release(libs.versions.compileSdk.get().toInt()) {
            minorApiLevel = libs.versions.compileSdkMinor.get().toInt()
        }
    }
    buildToolsVersion = libs.versions.buildTools.get()

    defaultConfig {
        applicationId = "dev.burfdeck.remote"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = burfdeckVersionCode
        versionName = burfdeckVersion
    }

    if (releaseKeystore != null) {
        signingConfigs {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
        buildTypes {
            getByName("release") {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    // Compiled by JDK 21, but emitted as Java 17 bytecode, which every Android version the app
    // supports runs.
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        // BuildConfig.VERSION_NAME, which the app sends to burfdeck in `hello`.
        buildConfig = true
    }

    testOptions {
        unitTests {
            // The screens' tests (ui/*ScreenTest) run on the computer under Robolectric, which needs
            // the app's own resources, its fonts among them, to lay text out as the phone does.
            isIncludeAndroidResources = true
            // `pnpm android:screens` draws every screen to a picture (ScreenPictures), for
            // comparing with the approved boards by eye. Other runs skip it.
            all { test ->
                test.systemProperty("burfdeck.screens", providers.gradleProperty("burfdeckScreens").getOrElse(""))
            }
        }
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.core)

    // The tests run on the computer, in an ordinary Java machine, with no phone. Most of what they
    // cover (the messages, the request queue, the pictures, the session, the words the screens
    // show) is written without Android's own classes for that reason. The screens themselves are
    // tested under Robolectric, which stands in for Android inside the same Java machine.
    testImplementation(libs.junit)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.compose.ui.test.junit4)
    testImplementation(libs.robolectric)
    // The empty activity Compose's test rule starts the screen in. Only in debug builds, which
    // are the ones tested; the release build never carries it.
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
