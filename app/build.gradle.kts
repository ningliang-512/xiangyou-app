plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

import java.util.Properties

// OAuth 客户端凭证只从本地 gitignored secrets.properties 注入，不进仓库（DeepSeek 审查 ①）
val secrets = Properties().apply {
    val f = rootProject.file("secrets.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "com.ning.xiangyou"
    compileSdk = 35
    buildFeatures { buildConfig = true }

    defaultConfig {
        applicationId = "com.ning.xiangyou"
        minSdk = 26
        targetSdk = 35
        versionCode = 46
        versionName = "0.13.2"
        buildConfigField(
            "String", "XG_CLIENT_BASIC",
            "\"${secrets.getProperty("xg.client.basic", "")}\""
        )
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
    // 刻意零三方运行时依赖；JUnit 仅测试
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // 仅测试：JVM 上跑 ShuidianClient 快照状态
}
