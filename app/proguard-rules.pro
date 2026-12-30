# JS bridge methods are called from WebView by name.
-keepclassmembers class com.ning.xiangyou.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
