plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

import java.util.Properties
import java.util.Base64
import java.security.MessageDigest
import java.security.KeyStore

// OAuth 客户端凭证只从本地 gitignored secrets.properties 注入，不进仓库（DeepSeek 审查 ①）
val secrets = Properties().apply {
    val f = rootProject.file("secrets.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// 正式签名只从本地 gitignored keystore.properties 读取，不进仓库（0.20.0 起）。
val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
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
        versionCode = 85
        versionName = "0.21.14"
        // S3 s3-impl 副本专用：仪器化测试驱动
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // 操行分 OAuth 凭证混淆拆分（2026-12-28）：明文不进 BuildConfig/dex，
        // 构建期切 4 段、逐段倒序+XOR+Base64，运行时 XgSecret 原生重组。
        // 只提高提取成本，不是加密；根治需学校正式凭证或 WebView 登录。
        val xgMask = listOf(0x3F, 0xA7, 0x19, 0xC4, 0x5E, 0x82, 0xD1, 0x6B)
        val xgRaw = secrets.getProperty("xg.client.basic", "")
        fun xgPart(idx: Int): String {
            if (xgRaw.isBlank()) return ""
            val chunk = (xgRaw.length + 3) / 4
            val start = idx * chunk
            if (start >= xgRaw.length) return ""
            val seg = xgRaw.substring(start, minOf(start + chunk, xgRaw.length))
            val bytes = seg.reversed().toByteArray(Charsets.UTF_8)
            for (i in bytes.indices) {
                bytes[i] = (bytes[i].toInt() xor xgMask[(start + i) % xgMask.size]).toByte()
            }
            return Base64.getEncoder().encodeToString(bytes)
        }
        buildConfigField("String", "XG_A", "\"${xgPart(0)}\"")
        buildConfigField("String", "XG_B", "\"${xgPart(1)}\"")
        buildConfigField("String", "XG_C", "\"${xgPart(2)}\"")
        buildConfigField("String", "XG_D", "\"${xgPart(3)}\"")
    }

    // S2 rev2：生产变体与隔离测试变体。门控与异常注入源码只放在 src/isolated。
    flavorDimensions += "s2"
    productFlavors {
        create("production") {
            dimension = "s2"
        }
        create("isolated") {
            dimension = "s2"
        }
    }

    signingConfigs {
        create("release") {
            if (keystoreProps.isNotEmpty()) {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
                storeType = keystoreProps.getProperty("storeType", "PKCS12")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("release")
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
    // S3 s3-impl 副本专用：仪器化测试驱动（与 s2 隔离副本相同三行）
    androidTestImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
}

// ---------------------------------------------------------------------------
// S2 rev2 第三节第 1 项：构建标识。
// 构建时生成，写入 APK 内固定资源 assets/s2_build_identity.txt，
// 同内容留在构建目录 build/s2-identity/<variant>/s2_build_identity.txt。
// ---------------------------------------------------------------------------
fun s2Sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

/** 运行命令并返回标准输出原始字节（不做换行转换）。 */
fun s2ExecBytes(dir: File, vararg cmd: String): ByteArray {
    val p = ProcessBuilder(*cmd).directory(dir).start()
    val out = p.inputStream.readBytes()
    val err = p.errorStream.readBytes()
    val code = p.waitFor()
    if (code != 0) throw GradleException("command failed (${code}): ${cmd.joinToString(" ")}: ${String(err)}")
    return out
}

val s2RootDir: File = rootProject.projectDir

fun s2FileSha(rel: String): String {
    val f = File(s2RootDir, rel)
    return if (f.isFile) s2Sha256(f.readBytes()) else "ABSENT"
}

/** 未跟踪清单文本：git ls-files --others --exclude-standard -z，按路径字节序排序，每行 "<path> <sha256>\n"。 */
fun s2UntrackedManifest(): Pair<String, Int> {
    val raw = s2ExecBytes(s2RootDir, "git", "ls-files", "--others", "--exclude-standard", "-z")
    val paths = mutableListOf<ByteArray>()
    var start = 0
    for (i in raw.indices) {
        if (raw[i].toInt() == 0) {
            paths.add(raw.copyOfRange(start, i)); start = i + 1
        }
    }
    if (start < raw.size) paths.add(raw.copyOfRange(start, raw.size))
    val sorted = paths.sortedWith { a, b ->
        val n = minOf(a.size, b.size)
        var c = 0
        for (i in 0 until n) {
            c = (a[i].toInt() and 0xff) - (b[i].toInt() and 0xff)
            if (c != 0) break
        }
        if (c != 0) c else a.size - b.size
    }
    val sb = StringBuilder()
    for (p in sorted) {
        val path = String(p, Charsets.UTF_8)
        sb.append(path).append(' ').append(s2Sha256(File(s2RootDir, path).readBytes())).append('\n')
    }
    return sb.toString() to sorted.size
}

fun s2IdentityText(variantName: String, flavor: String): String {
    val head = String(s2ExecBytes(s2RootDir, "git", "rev-parse", "HEAD"), Charsets.UTF_8).trim()
    val diffSha = s2Sha256(s2ExecBytes(s2RootDir, "git", "diff", "--binary", "HEAD"))
    val (manifest, count) = s2UntrackedManifest()
    val manifestSha = s2Sha256(manifest.toByteArray(Charsets.UTF_8))
    val src = "app/src/main/java/com/ning/xiangyou"
    val diagIncluded = File(s2RootDir, "$src/S2Diag.kt").isFile
    val gateSrc = File(s2RootDir, "app/src/isolated/java/com/ning/xiangyou/S2VariantHooks.kt").isFile
    val gateIncluded = flavor == "isolated" && gateSrc && File(s2RootDir, "app/src/isolated/java/com/ning/xiangyou/S2VariantHooks.kt").readText().contains("GATES_COMPILED_IN = true")
    val sb = StringBuilder()
    sb.append("s2_build_identity_format=1\n")
    sb.append("head=$head\n")
    sb.append("tracked_diff_command=git diff --binary HEAD\n")
    sb.append("tracked_diff_sha256=$diffSha\n")
    sb.append("untracked_list_command=git ls-files --others --exclude-standard\n")
    sb.append("untracked_manifest_format=<path> <sha256>\\n per file, sorted by path byte order\n")
    sb.append("untracked_file_count=$count\n")
    sb.append("untracked_manifest_sha256=$manifestSha\n")
    sb.append("untracked_manifest_begin\n")
    sb.append(manifest)
    sb.append("untracked_manifest_end\n")
    sb.append("CryptoStore.kt_sha256=${s2FileSha("$src/CryptoStore.kt")}\n")
    sb.append("UnconfirmedRecords.kt_sha256=${s2FileSha("$src/UnconfirmedRecords.kt")}\n")
    sb.append("MainActivity.kt_sha256=${s2FileSha("$src/MainActivity.kt")}\n")
    sb.append("build_variant=$variantName\n")
    sb.append("diagnostic_exits_included=$diagIncluded\n")
    sb.append("gate_or_exception_injection_included=$gateIncluded\n")
    return sb.toString()
}

// 标识按 debug 变体生成（productionDebug / isolatedDebug）。
// 0.21.12：标识只进 debug 变体，正式包不再带 productionDebug 构建标识
androidComponents {
    onVariants(selector().withBuildType("debug")) { variant ->
        val cap = variant.name.replaceFirstChar { it.uppercase() }
        variant.sources.assets?.addStaticSourceDirectory(
            layout.buildDirectory.dir("generated/s2identity/${variant.name}/assets").get().asFile.absolutePath
        )
        tasks.configureEach { if (name == "merge${cap}Assets") dependsOn("s2BuildIdentity$cap") }
    }
}

fun s2RegisterIdentity(variantName: String, flavor: String) {
    val cap = variantName.replaceFirstChar { it.uppercase() }
    tasks.register("s2BuildIdentity$cap") {
        outputs.upToDateWhen { false }
        doLast {
            val text = s2IdentityText(variantName, flavor)
            val bytes = text.toByteArray(Charsets.UTF_8)
            val assetsOut = layout.buildDirectory.dir("generated/s2identity/$variantName/assets").get().asFile
            assetsOut.mkdirs()
            File(assetsOut, "s2_build_identity.txt").writeBytes(bytes)
            val md = layout.buildDirectory.dir("s2-identity/$variantName").get().asFile
            md.mkdirs()
            File(md, "s2_build_identity.txt").writeBytes(bytes)
            File(md, "untracked_manifest.txt").writeBytes(s2UntrackedManifest().first.toByteArray(Charsets.UTF_8))
            File(md, "tracked_diff_binary_HEAD.diff").writeBytes(s2ExecBytes(s2RootDir, "git", "diff", "--binary", "HEAD"))
            logger.lifecycle("S2_BUILD_IDENTITY variant=$variantName manifest_sha256=${s2Sha256(bytes)} path=${File(md, "s2_build_identity.txt")}")
        }
    }
}
s2RegisterIdentity("productionDebug", "production")
s2RegisterIdentity("isolatedDebug", "isolated")

// 构建日志：清单 SHA-256 与 APK SHA-256。
afterEvaluate {
    android.applicationVariants.all {
        val v = this
        val cap = v.name.replaceFirstChar { it.uppercase() }
        v.assembleProvider.configure {
            doLast {
                val md = layout.buildDirectory.dir("s2-identity/${v.name}").get().asFile
                val manifest = File(md, "s2_build_identity.txt")
                val sb = StringBuilder()
                sb.append("variant=${v.name}\n")
                sb.append("identity_manifest=${manifest}\n")
                sb.append("identity_manifest_sha256=${if (manifest.isFile) s2Sha256(manifest.readBytes()) else "ABSENT"}\n")
                v.outputs.forEach { o ->
                    val apk = o.outputFile
                    sb.append("apk=${apk}\n")
                    sb.append("apk_sha256=${if (apk.isFile) s2Sha256(apk.readBytes()) else "ABSENT"}\n")
                }
                md.mkdirs()
                File(md, "build-log.txt").writeBytes(sb.toString().toByteArray(Charsets.UTF_8))
                logger.lifecycle("S2_BUILD_LOG\n$sb")
            }
        }
        // identity 任务只注册了 debug 变体；release 不挂（否则 assembleProductionRelease 直接失败）
        if (cap.endsWith("Debug")) tasks.matching { it.name == "merge${cap}Assets" }.configureEach { dependsOn("s2BuildIdentity$cap") }
    }
}

// ---------------------------------------------------------------------------
// 操行分 OAuth 凭证守卫（0.19.0）：production 包必须注入操行分凭证（混淆拆分 XG_A..D），
// 缺失直接构建失败，防再发「本地未配置 secrets.properties」的空凭证包。
// 凭证只在本地 gitignored secrets.properties（键 xg.client.basic），不入库。
// CI/克隆无凭证只做编译检查时：加 -PallowEmptyXgSecret=true 显式放行，
// 产出的包操行分不可用，禁止当正式包发布。
// ---------------------------------------------------------------------------
gradle.taskGraph.whenReady {
    val buildsProductionApk = allTasks.any {
        it.name.startsWith("assembleProduction") ||
            it.name.startsWith("bundleProduction") ||
            it.name.startsWith("installProduction") ||
            it.name.startsWith("packageProduction")
    }
    val allowEmpty = (project.findProperty("allowEmptyXgSecret") as String?) == "true"
    if (buildsProductionApk && secrets.getProperty("xg.client.basic", "").isBlank() && !allowEmpty) {
        throw GradleException(
            "secrets.properties 缺失或 xg.client.basic 为空：production 包会带空 OAuth 凭证，" +
                "操行分将不可用。请在仓库根放本地 secrets.properties（gitignored，不入库）后重构建；" +
                "仅编译检查可用 -PallowEmptyXgSecret=true 放行（该包禁止发布）。"
        )
    }
}

// ---------------------------------------------------------------------------
// 正式签名守卫（0.20.0）：release 包必须用正式 keystore，缺 keystore.properties
// 直接构建失败，禁止静默回退 debug 签名（镜像上方 XG 凭证守卫）。
// ---------------------------------------------------------------------------
gradle.taskGraph.whenReady {
    val buildsReleaseApk = allTasks.any {
        (it.name.startsWith("assemble") || it.name.startsWith("bundle") ||
            it.name.startsWith("install") || it.name.startsWith("package")) &&
            it.name.endsWith("Release")
    }
    val required = listOf("storeFile", "storePassword", "keyAlias", "keyPassword")
    if (buildsReleaseApk && required.any { keystoreProps.getProperty(it).isNullOrBlank() }) {
        throw GradleException(
            "keystore.properties 缺失或不完整：release 包禁止回退 debug 签名。" +
                "请在仓库根放本地 keystore.properties（gitignored，不入库）后重构建。"
        )
    }
    // 签名指纹守卫（0.21.8 后）：release 证书必须是正式证书，拿错 keystore
    // 会导致全员覆盖升级失败且更新链无法自救，构建期直接拦下。
    // 指纹为公开信息（APK 内可读），写死在此不泄密。
    if (buildsReleaseApk) {
        val expectedSha256 = "bcaca2dc2c4d835324a8ba378d0e19424201620b6e596a6c12fa58dfbae0cc02"
        val storePath = keystoreProps.getProperty("storeFile")
        val storeFile = File(storePath).let { if (it.isAbsolute) it else File(rootProject.projectDir, storePath) }
        if (!storeFile.isFile) throw GradleException("正式签名 keystore 文件不存在：$storeFile")
        val ks = KeyStore.getInstance(keystoreProps.getProperty("storeType", "PKCS12"))
        storeFile.inputStream().use { ks.load(it, keystoreProps.getProperty("storePassword").toCharArray()) }
        val cert = ks.getCertificate(keystoreProps.getProperty("keyAlias"))
            ?: throw GradleException("keystore 中找不到别名 ${keystoreProps.getProperty("keyAlias")} 的证书")
        val actualSha256 = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
            .joinToString("") { "%02x".format(it) }
        if (actualSha256 != expectedSha256) {
            throw GradleException(
                "签名证书指纹不匹配：期望 $expectedSha256，实际 $actualSha256。" +
                    "疑似拿错 keystore，已中止 release 构建，避免发不可覆盖升级的包。"
            )
        }
    }
}
