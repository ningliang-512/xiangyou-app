package com.ning.xiangyou

import java.io.File

/**
 * 变体钩子（生产变体）。生产变体在编译期不包含门控与异常注入代码：
 * 这里的函数为空，不读门控文件，不等待，不抛出注入异常。
 * 隔离测试变体在 src/isolated 提供同名对象。
 */
internal object S2VariantHooks {
    const val GATES_COMPILED_IN = false
    fun bind(filesDir: File) { }
    /** 门控点。生产变体：无操作。 */
    fun gate(point: String, side: String, entry: String) { }
    /** editor.commit() 之前。生产变体：无操作，不注入。 */
    fun beforeCommit(side: String, entry: String) { }
}
