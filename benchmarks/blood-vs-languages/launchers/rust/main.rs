// Minimal stdio JSON-response launcher for process-spawn latency measurement.
use std::io::{Read, Write};

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).unwrap();
    std::io::stdout()
        .write_all(b"{\"ok\":true,\"result\":2048}\n")
        .unwrap();
    if input.len() > (1usize << 30) {
        std::process::exit(1);
    }
}
