/**
 * [INPUT]: src/macos_cookies.m on macOS targets
 * [OUTPUT]: Compiles and links libsip_macos_cookies.a with Apple WebKit and Foundation frameworks
 * [POS]: Cargo build script for ext/sip-native enabling zero-dependency native WKHTTPCookieStore access on macOS
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=src/macos_cookies.m");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let obj = out_dir.join("macos_cookies.o");
    let lib = out_dir.join("libsip_macos_cookies.a");

    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => "arm64",
    };

    let status = Command::new("/usr/bin/clang")
        .args([
            "-fobjc-arc",
            "-arch",
            arch,
            "-O2",
            "-c",
            "src/macos_cookies.m",
            "-o",
        ])
        .arg(&obj)
        .status()
        .expect("failed to invoke /usr/bin/clang");
    assert!(status.success(), "clang failed compiling src/macos_cookies.m");

    let ar_status = Command::new("/usr/bin/ar")
        .args(["rcs"])
        .arg(&lib)
        .arg(&obj)
        .status()
        .expect("failed to invoke /usr/bin/ar");
    assert!(ar_status.success(), "ar failed archiving libsip_macos_cookies.a");

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=sip_macos_cookies");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=Foundation");
}
