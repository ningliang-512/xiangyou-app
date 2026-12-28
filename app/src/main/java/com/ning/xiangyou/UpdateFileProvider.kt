package com.ning.xiangyou

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException

/** 零三方依赖版 FileProvider：只暴露 cacheDir/updates 下的 APK 给系统安装器。 */
class UpdateFileProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    private fun fileFor(uri: Uri): File {
        val name = uri.lastPathSegment ?: throw FileNotFoundException("no name")
        // APK 走 updates/，课表导出图走 share/，文件名白名单防路径穿越
        val dir = when {
            name.matches(Regex("xiangyou-\\d+\\.apk")) -> File(context!!.cacheDir, "updates")
            name.matches(Regex("[A-Za-z0-9._-]+\\.png")) -> File(context!!.cacheDir, "share")
            else -> throw FileNotFoundException("bad name")
        }
        val f = File(dir, name)
        require(f.canonicalPath.startsWith(dir.canonicalPath)) { "bad path" }
        if (!f.isFile) throw FileNotFoundException(name)
        return f
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
        ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY)

    override fun getType(uri: Uri): String =
        if ((uri.lastPathSegment ?: "").endsWith(".png")) "image/png"
        else "application/vnd.android.package-archive"
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?): Int = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?): Int = 0
}
