import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Priority 1: Environment variables (GitHub Actions CI / headless release pipelines)
// Priority 2: Local git-ignored `android/keystore.properties` (developer workstation)
// Priority 3: Graceful fallback to debug signing (fork PRs or pre-secret bootstrap)
val localKeystoreProps = Properties().apply {
    val propsFile = rootProject.file("keystore.properties")
    if (propsFile.isFile) {
        FileInputStream(propsFile).use { load(it) }
    }
}

fun resolveSigningValue(envKey: String, propKey: String): String? {
    val fromEnv = System.getenv(envKey)?.trim()
    if (!fromEnv.isNullOrEmpty()) return fromEnv
    val fromProp = localKeystoreProps.getProperty(propKey)?.trim()
    if (!fromProp.isNullOrEmpty()) return fromProp
    return null
}

val resolvedStorePath = resolveSigningValue("SENA_ANDROID_KEYSTORE_PATH", "storeFile")
val resolvedStoreFile = resolvedStorePath?.let { path ->
    val candidate = File(path)
    if (candidate.isAbsolute) candidate else rootProject.file(path)
}
val resolvedStorePassword = resolveSigningValue("SENA_ANDROID_KEYSTORE_PASSWORD", "storePassword")
val resolvedKeyAlias = resolveSigningValue("SENA_ANDROID_KEY_ALIAS", "keyAlias")
val resolvedKeyPassword = resolveSigningValue("SENA_ANDROID_KEY_PASSWORD", "keyPassword") ?: resolvedStorePassword

val hasFixedReleaseSigning =
    resolvedStoreFile != null &&
        resolvedStoreFile.isFile &&
        !resolvedStorePassword.isNullOrEmpty() &&
        !resolvedKeyAlias.isNullOrEmpty() &&
        !resolvedKeyPassword.isNullOrEmpty()

val resolvedVersionCode = System.getenv("SENA_ANDROID_VERSION_CODE")
    ?.trim()
    ?.toIntOrNull()
    ?: 2020000

val resolvedVersionName = System.getenv("SENA_ANDROID_VERSION_NAME")
    ?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: "2.2.0-mobile.1"

val resolvedOfficialRelayUrl = (
    System.getenv("SENA_OFFICIAL_RELAY_URL")?.trim()?.takeIf { it.isNotEmpty() }
        ?: localKeystoreProps.getProperty("officialRelayUrl")?.trim()?.takeIf { it.isNotEmpty() }
        ?: "https://relay.douqu.online/v1"
).replace("\"", "")

android {
    namespace = "com.sena.promptpet"
    compileSdk = 35

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "com.sena.promptpet"
        minSdk = 26
        targetSdk = 35
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName

        buildConfigField("String", "OFFICIAL_RELAY_URL", "\"$resolvedOfficialRelayUrl\"")

        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }

    signingConfigs {
        if (hasFixedReleaseSigning) {
            create("release") {
                storeFile = resolvedStoreFile
                storePassword = resolvedStorePassword
                keyAlias = resolvedKeyAlias
                keyPassword = resolvedKeyPassword
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = false
            signingConfig = if (hasFixedReleaseSigning) {
                logger.lifecycle("✦ [SenaSigning] Using fixed Release keystore (${resolvedStoreFile?.name}, alias=$resolvedKeyAlias, versionCode=$resolvedVersionCode)")
                signingConfigs.getByName("release")
            } else {
                logger.warn("⚠️ [SenaSigning] Fixed Release keystore not configured; falling back to debug signing (versionCode=$resolvedVersionCode)")
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    androidResources {
        noCompress += "gz"
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs")
            assets.srcDirs("src/main/assets")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
