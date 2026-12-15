/**
 * [INPUT]: src/macos_cookies.m and src/macos_pdf.m on macOS targets
 * [OUTPUT]: Compiles and links libsip_macos_cookies.a with Apple WebKit, AppKit, and Foundation frameworks
 * [POS]: Cargo build script for ext/sip-native enabling native WKHTTPCookieStore access and offscreen A4 PDF export on macOS
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=src/macos_cookies.m");
    println!("cargo:rerun-if-changed=src/macos_pdf.m");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let obj_cookies = out_dir.join("macos_cookies.o");
    let obj_pdf = out_dir.join("macos_pdf.o");
    let lib = out_dir.join("libsip_macos_cookies.a");

    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => "arm64",
    };

    for (src, obj) in [
        ("src/macos_cookies.m", &obj_cookies),
        ("src/macos_pdf.m", &obj_pdf),
    ] {
        let status = Command::new("/usr/bin/clang")
            .args(["-fobjc-arc", "-arch", arch, "-O2", "-c", src, "-o"])
            .arg(obj)
            .status()
            .expect("failed to invoke /usr/bin/clang");
        assert!(status.success(), "clang failed compiling {src}");
    }

    let ar_status = Command::new("/usr/bin/ar")
        .args(["rcs"])
        .arg(&lib)
        .arg(&obj_cookies)
        .arg(&obj_pdf)
        .status()
        .expect("failed to invoke /usr/bin/ar");
    assert!(ar_status.success(), "ar failed archiving libsip_macos_cookies.a");

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=sip_macos_cookies");
    println!("cargo:rustc-link-lib=framework=WebKit");
    println!("cargo:rustc-link-lib=framework=AppKit");
    println!("cargo:rustc-link-lib=framework=Foundation");
}
