group = "verger.flutter"
version = "0.1.0"

plugins {
    id("com.android.library")
}

android {
    namespace = "verger.flutter"
    compileSdk = 36

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            // Verger's sensors have one source, shared with the Expo module.
            java.srcDirs("src/main/kotlin", "../../verger-android/android/src/main/java")
        }
    }

    defaultConfig {
        minSdk = 24
    }
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    // The Expo binding; its place is taken by VergerFlutterPlugin.kt.
    exclude("**/VergerModule.kt")
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}
