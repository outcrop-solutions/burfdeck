// The burfdeck remote: the Android app that drives a lecture from a phone over Bluetooth
// (docs/remote.md). Built with `pnpm android`, tested with `pnpm test:android`
// (scripts/android.sh), never by running ./gradlew by hand, so everyone gets the same flags.

pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    // Libraries come only from the two repositories named here. A module that names its own
    // repository fails the build, rather than quietly adding a third place code is downloaded from.
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "burfdeck-remote"
include(":app")
