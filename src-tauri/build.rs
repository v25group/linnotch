fn main() {
    // Without this a new icon isn't put into the program until something else here changes.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
