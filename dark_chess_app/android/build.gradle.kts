allprojects {
    repositories {
        google()
        mavenCentral()
        maven {
            url = uri("https://nexus-external.rustore.ru/repository/maven-rustore-exposed/")
        }
    }
}

val newBuildDir: Directory =
    rootProject.layout.buildDirectory
        .dir("../../build")
        .get()
rootProject.layout.buildDirectory.value(newBuildDir)

subprojects {
    val newSubprojectBuildDir: Directory = newBuildDir.dir(project.name)
    project.layout.buildDirectory.value(newSubprojectBuildDir)
}
subprojects {
    project.evaluationDependsOn(":app")
}

// Keep Java and Kotlin bytecode targets aligned for every Android plugin module.
// flutter_rustore_push otherwise inherits the runner JDK's Kotlin target (25)
// while its Java tasks default to 1.8, causing Gradle target validation to fail.
subprojects {
    tasks.withType<JavaCompile>().configureEach {
        sourceCompatibility = JavaVersion.VERSION_17.toString()
        targetCompatibility = JavaVersion.VERSION_17.toString()
    }
    tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
        compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

// Re-apply after every Android/Flutter plugin has configured its compile tasks.
// Some library plugins (including flutter_rustore_push) reset Java compatibility
// to 1.8 during project evaluation, after the initial subproject configuration.
gradle.projectsEvaluated {
    allprojects {
        tasks.withType<JavaCompile>().configureEach {
            sourceCompatibility = JavaVersion.VERSION_17.toString()
            targetCompatibility = JavaVersion.VERSION_17.toString()
        }
        tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
            compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        }
    }
}

// AGP's release-only lintVital detector currently crashes inside
// image_picker_android (CommentDetector / JavaDocParser NoSuchMethodError).
// Keep normal compilation and other checks, but skip the broken release lint task
// so it cannot block creation of the APK. Revisit when the Android Lint toolchain is fixed.
subprojects {
    tasks.configureEach {
        if (name.startsWith("lintVital")) {
            enabled = false
        }
    }
}

tasks.register<Delete>("clean") {
    delete(rootProject.layout.buildDirectory)
}
