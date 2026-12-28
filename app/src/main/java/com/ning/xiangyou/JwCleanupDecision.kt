package com.ning.xiangyou

/**
 * 风险7 S4：条件清理（C 表）与恢复条件清理（R 表）纯判定。
 * 只接收已读出的状态值，返回拒绝终态码；null 表示匹配、可写退出
 * pending。不依赖 Context/SharedPreferences/Keystore，不取锁，
 * 不读写 pending、代际号或来源记录。CryptoStore 在
 * admissionLock→persistLock 内读完状态后调用本模块。
 *
 * 记号：M=epochMigrationFailed，P=原生 pending，U=教务未确认
 * （含 S2 独立未确认记录），I=磁盘 jiaowu_user，E=磁盘
 * jw_auth_epoch，EI/EE=期望身份/代际号，EN=expectedNoCredentials
 * （触发 1A 分类的快照无凭证）。
 * 比较为严格字符串相等，不做大小写/空白/类型转换；
 * web-unverified 作为普通身份参与比较。
 */

/** 进程级 pending 来源记录取值（rev8 5.7.2 / 计划 v2 第 4.1 节）。 */
enum class JwPendingOrigin { LOGIN, LOGOUT, LEGACY, NONE, UNKNOWN }

/**
 * C 表纯判定（rev8 5.4，S3 实施、S4 移入本文件，口径不变）。
 * 顺序：C12（M）优先于 C2；C2（P 或 U）次之——hasPending 与独立
 * 记录读取异常在现有实现中均表现为 true，故该类异常落 C2 不落 C3；
 * C4（I 读取异常）；C5（E 缺失/异常，先于 C6，无身份且无代际号
 * 走 C5）；C6（I 不存在且 E 有效）；C7（I≠EI）；C8（E≠EE）。
 * C1（参数空）与 C0（busy）在准入入口处理，C10/C11（写入/入队/
 * 清理失败、被取代）在编排与 FIFO 终态处理，C13（迁移 commit
 * 失败置位 M）在快照迁移路径实施（尾巴1），失败后按 C12 拒绝。
 */
fun jwConditionalLogoutDecision(
    migrationFailed: Boolean,
    pendingPresent: Boolean,
    persistenceUnconfirmed: Boolean,
    identity: CryptoStore.ReadResult,
    epoch: CryptoStore.ReadResult,
    expectedIdentity: String,
    expectedEpoch: String
): String? {
    if (migrationFailed) return "state_unknown" // C12，优先于 C2
    if (pendingPresent || persistenceUnconfirmed) return "native_pending" // C2
    if (identity.status == CryptoStore.ReadStatus.ERROR) return "state_unknown" // C4
    if (epoch.status != CryptoStore.ReadStatus.FOUND) return "state_unknown" // C5
    if (identity.status == CryptoStore.ReadStatus.NOT_FOUND) return "no_credentials" // C6
    if (identity.value != expectedIdentity) return "state_changed" // C7
    if (epoch.value != expectedEpoch) return "state_changed" // C8
    return null // C9 匹配
}

/**
 * R 表纯判定（rev8 5.7.4 first-match，未命中默认拒绝 R15）。
 * R1（参数非法）与 R0（busy）在准入入口处理；R13（pending 写入/
 * 入队/清理失败）与 R14（被取代）在编排与 FIFO 终态处理。
 * 本函数覆盖 R2–R12 与 R15：
 * - R2 M=true → state_unknown（优先于 R4，计划 P-13/N52）
 * - R3 I 或 E 读取异常 → state_unknown（E 缺失不属此行，见 R8/R11）
 * - R4 U=true 不再一律拒绝（ning 2026-12-28：退出清理按钮没用）：
 *   用户显式点击清理时，身份+代际号双匹配即可走新清理事务，
 *   commitClear 单 commit 删凭证+pending，成功后删独立未确认记录，
 *   磁盘状态由此重新确定；启动自动恢复由 JS 侧门控不自动删。
 * - R5 P=false 且 U=false → no_longer_pending，交 JS 重新分类
 * - R6 EN 且复核时有凭证 → state_changed
 * - R6a 非 EN 且复核时无凭证 → state_changed
 * - R7 非 EN 且 I≠EI → state_changed
 * - R8 非 EN 且 E≠EE 或 E 缺失 → state_changed / state_unknown
 *   （E 缺失无法证明同代际；迁移在快照读取时完成，未经快照的准入按不可信拒绝）
 * - R9 来源 NONE 与 P=true 矛盾，或来源 txId 防御复核不一致
 *   → state_unknown
 * - R10 非 EN、身份与代际号均匹配、来源不矛盾 → 匹配（null）
 * - R11 EN 且 E≠EE 或 E 缺失 → state_changed（计划 P-11）
 * - R12 EN、无凭证、E=EE、来源不矛盾 → 匹配（null）
 * - R15 其余未列组合 → state_unknown
 * 来源 LOGIN/LOGOUT/LEGACY/UNKNOWN 本身不构成拒绝：遗留 pending
 * 正是恢复清理的对象，安全性由身份+代际号双匹配保证。
 */
fun jwRecoveryCleanupDecision(
    migrationFailed: Boolean,
    pendingPresent: Boolean,
    persistenceUnconfirmed: Boolean,
    identity: CryptoStore.ReadResult,
    epoch: CryptoStore.ReadResult,
    expectedIdentity: String?,
    expectedEpoch: String,
    expectedNoCredentials: Boolean,
    origin: JwPendingOrigin,
    originTxMismatch: Boolean
): String? {
    if (migrationFailed) return "state_unknown" // R2
    if (identity.status == CryptoStore.ReadStatus.ERROR ||
        epoch.status == CryptoStore.ReadStatus.ERROR
    ) return "state_unknown" // R3
    if (!pendingPresent && !persistenceUnconfirmed) return "no_longer_pending" // R5
    val hasCredentials = identity.status == CryptoStore.ReadStatus.FOUND
    if (expectedNoCredentials && hasCredentials) return "state_changed" // R6
    if (!expectedNoCredentials && !hasCredentials) return "state_changed" // R6a
    if (!expectedNoCredentials && identity.value != expectedIdentity) {
        return "state_changed" // R7
    }
    if (!expectedNoCredentials) {
        if (epoch.status != CryptoStore.ReadStatus.FOUND) return "state_unknown" // R8（E 缺失）
        if (epoch.value != expectedEpoch) return "state_changed" // R8
    }
    // 来源 NONE 只与 P=true 矛盾；U-only（P=false）无 pending 来源属正常。
    if ((pendingPresent && origin == JwPendingOrigin.NONE) || originTxMismatch) {
        return "state_unknown" // R9
    }
    if (!expectedNoCredentials) return null // R10 匹配
    if (epoch.status != CryptoStore.ReadStatus.FOUND || epoch.value != expectedEpoch) {
        return "state_changed" // R11
    }
    return null // R12 匹配
}

/**
 * 教务提交结果确定后的来源转换（计划 v2 第 4.1.4 节）：
 * COMMITTED→NONE（pending 已确认删除）；FAILED→UNKNOWN；
 * SUPERSEDED→保持原值（不写不删，pending 属他人事务）。
 */
fun jwOriginAfterCommit(
    result: TxCommitResult,
    current: JwPendingOrigin
): JwPendingOrigin = when (result) {
    TxCommitResult.COMMITTED -> JwPendingOrigin.NONE
    TxCommitResult.FAILED -> JwPendingOrigin.UNKNOWN
    TxCommitResult.SUPERSEDED -> current
}

/**
 * LEGACY 判定时机（计划 v2 第 4.1.3 节）：仅在持 persistLock 的
 * 教务读取中，当前记录仍为 UNKNOWN、无 jw_tx_pending、仅有旧版
 * jw_logout_pending 时记 LEGACY。启动初值不扫描磁盘，保持 UNKNOWN。
 */
fun jwLegacyOrigin(
    current: JwPendingOrigin,
    hasTxPending: Boolean,
    hasLegacyPending: Boolean
): JwPendingOrigin =
    if (current == JwPendingOrigin.UNKNOWN && !hasTxPending && hasLegacyPending) {
        JwPendingOrigin.LEGACY
    } else {
        current
    }

/**
 * 风险7 S5：一致性快照（rev8 4.4）的组装判定。CryptoStore 在
 * persistLock 内同一次读完身份 I、代际号 E、pending P、未确认 U
 * 与迁移失败标记 M 后调用本函数；本函数只组装，不读存储、不取锁。
 *
 * 口径（尾巴1 迁移已实施）：
 * - 升级迁移在 CryptoStore.jwAuthSnapshot 持锁读取时完成：旧数据
 *   （E 缺失/不可读/为空）补写新代际号后，本函数收到的是迁移后
 *   的 E，migrationState="epoch_present"。本函数本身不写存储；
 *   直接以 E 缺失调用时仍如实组装 epoch_missing（防御口径，
 *   条件/恢复清理按既有 C5/R8/R11 拒绝）。
 * - 迁移 commit 失败置 epochMigrationFailed（C13）；M=true 时
 *   按 rev8 4.4 第 5 条 epoch 返回 null、
 *   migrationState="migration_failed"，快照本身仍 available，
 *   JS 必须据 M 与 epoch=null 拒绝清理（分支 1B），不得授权。
 * - I 或 E 读取异常（ERROR）或读到空串：快照整体不可用
 *   （available=false，identity/epoch 均为 null，
 *   migrationState="unavailable"），不得用部分字段拼凑判定。
 *   P/U 仍为同次读到的原值（P 读取异常按 hasPending 既有口径
 *   为 true），不强置 true——既有 JS 启动自动恢复以 P/U 为
 *   触发条件，强置会误触发无条件 jwLogout；S6 必须先查
 *   available 再用 P/U 分类。
 * - noCredentials 仅在 available 且 I 确认不存在时为 true，
 *   供恢复清理 expectedNoCredentials 原样传递；不可用时为
 *   false，不得据此推断有/无凭证。
 */
data class JwAuthSnapshot(
    val available: Boolean,
    val identity: String?,
    val noCredentials: Boolean,
    val epoch: String?,
    val pendingPresent: Boolean,
    val persistenceUnconfirmed: Boolean,
    val epochMigrationFailed: Boolean,
    val migrationState: String
)

fun assembleJwAuthSnapshot(
    migrationFailed: Boolean,
    pendingPresent: Boolean,
    persistenceUnconfirmed: Boolean,
    identity: CryptoStore.ReadResult,
    epoch: CryptoStore.ReadResult,
    readError: Boolean = false
): JwAuthSnapshot {
    val identityBad = identity.status == CryptoStore.ReadStatus.ERROR ||
        (identity.status == CryptoStore.ReadStatus.FOUND && identity.value.isNullOrEmpty())
    val epochBad = epoch.status == CryptoStore.ReadStatus.ERROR ||
        (epoch.status == CryptoStore.ReadStatus.FOUND && epoch.value.isNullOrEmpty())
    if (readError || identityBad || epochBad) {
        return JwAuthSnapshot(
            available = false,
            identity = null,
            noCredentials = false,
            epoch = null,
            pendingPresent = pendingPresent,
            persistenceUnconfirmed = persistenceUnconfirmed,
            epochMigrationFailed = migrationFailed,
            migrationState = "unavailable"
        )
    }
    val migrationState = when {
        migrationFailed -> "migration_failed"
        epoch.status == CryptoStore.ReadStatus.FOUND -> "epoch_present"
        else -> "epoch_missing"
    }
    return JwAuthSnapshot(
        available = true,
        identity = if (identity.status == CryptoStore.ReadStatus.FOUND) identity.value else null,
        noCredentials = identity.status == CryptoStore.ReadStatus.NOT_FOUND,
        // M 置位时代际号不可信，返回 null，不返回内存中可能存在的未确认值。
        epoch = if (!migrationFailed && epoch.status == CryptoStore.ReadStatus.FOUND) {
            epoch.value
        } else {
            null
        },
        pendingPresent = pendingPresent,
        persistenceUnconfirmed = persistenceUnconfirmed,
        epochMigrationFailed = migrationFailed,
        migrationState = migrationState
    )
}

/**
 * 风险7尾巴1：升级迁移判定（纯函数）。CryptoStore 在
 * jwAuthSnapshot 的 persistLock 临界区内同次读完身份 I 与
 * 代际号 E 后调用；本函数只判定，不读存储、不取锁、不写入。
 *
 * - 身份不可读（ERROR 或空串）：不迁移。无法把新代际号绑定到
 *   可信身份，快照整体 unavailable 已 fail-closed；不置 M，
 *   下次读取再判。
 * - E 有效且 M=false：无需迁移（现行格式）。
 * - 其余一律迁移：E 缺失（升级旧数据）、E 不可读/为空（旧格式
 *   损坏，代际号本身只是随机 UUID，覆盖不损失凭证），或
 *   M=true（上次迁移 commit 失败后重试——此时内存中可能已有
 *   未落盘的代际号，不得据此认为已迁移，必须重新 commit 成功
 *   才清 M）。无凭证（I 不存在）同样迁移，使 EN 恢复清理能
 *   拿到快照代际号。pending/U 不参与判定：迁移只写代际号一键，
 *   不动凭证/pending/独立记录，清理授权仍由 P/U 与身份+代际
 *   双匹配门控，遗留 pending 的旧数据因此可经 1A 恢复清理。
 */
enum class JwEpochMigrationAction { NOT_NEEDED, MIGRATE, DEFER_IDENTITY_UNREADABLE }

fun jwEpochMigrationAction(
    migrationFailed: Boolean,
    identity: CryptoStore.ReadResult,
    epoch: CryptoStore.ReadResult
): JwEpochMigrationAction {
    if (identity.status == CryptoStore.ReadStatus.ERROR ||
        (identity.status == CryptoStore.ReadStatus.FOUND && identity.value.isNullOrEmpty())
    ) {
        return JwEpochMigrationAction.DEFER_IDENTITY_UNREADABLE
    }
    if (!migrationFailed &&
        epoch.status == CryptoStore.ReadStatus.FOUND &&
        !epoch.value.isNullOrEmpty()
    ) {
        return JwEpochMigrationAction.NOT_NEEDED
    }
    return JwEpochMigrationAction.MIGRATE
}
