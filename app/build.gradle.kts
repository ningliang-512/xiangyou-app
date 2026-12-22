plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.ning.xiangyou"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ning.xiangyou"
        minSdk = 26
        targetSdk = 35
        versionCode = 15
        versionName = "0.4.2"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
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
}

dependencies {
    // 刻意零三方依赖：HttpURLConnection + org.json + Keystore 全是系统自带。
}
