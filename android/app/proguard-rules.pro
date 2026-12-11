# Keep annotations (including @JavascriptInterface) and line numbers for readable crash reports
-keepattributes *Annotation*,SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Preserve WebView JavaScript bridge methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

-keep class io.github.safa254.aura.MainActivity$Bridge { *; }
-keep class io.github.safa254.aura.Engine$Bridge { *; }

# Keep MediaListener referenced dynamically via PackageManager / reflection-safe checks
-keep class io.github.safa254.aura.MediaListener { *; }
-keep class io.github.safa254.aura.MediaListener$Buttons { *; }
