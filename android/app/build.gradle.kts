import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Номер сборки GitHub Actions — каждая новая APK ставится поверх старой
val buildNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.isFile) f.inputStream().use(::load)
}

fun signingValue(envKey: String, propKey: String): String? =
    System.getenv(envKey)?.takeIf { it.isNotBlank() }
        ?: keystoreProps.getProperty(propKey)?.takeIf { it.isNotBlank() }

android {
    namespace = "io.github.safa254.aura"
    compileSdk = 34

    defaultConfig {
        applicationId = "io.github.safa254.aura"
        minSdk = 29
        targetSdk = 34
        versionCode = buildNumber
        versionName = "1.0.$buildNumber"
    }

    // Один и тот же ключ для всех сборок, иначе Android не даст обновить приложение поверх
    signingConfigs {
        create("aura") {
            val envOrPropPath = signingValue("AURA_KEYSTORE_PATH", "storeFile")
            val fallbackFile = file("aura.keystore")
            val useFallback = envOrPropPath == null && fallbackFile.isFile
            storeFile = when {
                envOrPropPath != null -> {
                    val direct = file(envOrPropPath)
                    if (direct.isFile) direct else rootProject.file(envOrPropPath)
                }
                fallbackFile.isFile -> {
                    logger.warn("Aura: using in-repo aura.keystore fallback. Set AURA_KEYSTORE_* env vars or android/keystore.properties for release signing.")
                    fallbackFile
                }
                else -> error("Missing release keystore. Set AURA_KEYSTORE_PATH / AURA_STORE_PASSWORD / AURA_KEY_ALIAS / AURA_KEY_PASSWORD or create android/keystore.properties.")
            }
            storePassword = signingValue("AURA_STORE_PASSWORD", "storePassword")
                ?: if (useFallback) "aura-player" else error("Missing AURA_STORE_PASSWORD or keystore.properties storePassword")
            keyAlias = signingValue("AURA_KEY_ALIAS", "keyAlias")
                ?: if (useFallback) "aura" else error("Missing AURA_KEY_ALIAS or keystore.properties keyAlias")
            keyPassword = signingValue("AURA_KEY_PASSWORD", "keyPassword")
                ?: if (useFallback) "aura-player" else error("Missing AURA_KEY_PASSWORD or keystore.properties keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("aura")
        }
        debug {
            signingConfig = signingConfigs.getByName("aura")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
