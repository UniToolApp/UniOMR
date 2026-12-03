//! `omr-read CASES_DIR`: reads every scan listed in CASES_DIR/cases.json with
//! the Rust reader and writes CASES_DIR/rust.json (results and timings).

mod pyfloat;
mod reader;

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Instant;

use serde_json::{json, Value};

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).expect("usage: omr-read CASES_DIR"));
    let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(dir.join("cases.json")).unwrap()).unwrap();
    let params = reader::ReadParams::default();
    let mut layouts: HashMap<String, Value> = HashMap::new();
    let mut out = Vec::new();
    let mut total = 0.0;
    for c in &cases {
        let lname = c["layout"].as_str().unwrap().to_string();
        let layout = layouts
            .entry(lname.clone())
            .or_insert_with(|| serde_json::from_str(&std::fs::read_to_string(dir.join(&lname)).unwrap()).unwrap());
        let data = std::fs::read(dir.join(c["image"].as_str().unwrap())).unwrap();
        let t = Instant::now();
        let result = match reader::read_sheet(&data, layout, &params, 0) {
            Ok(v) => v,
            Err(reader::ReadError::Sheet { code, message, diagnostics }) => {
                json!({"error": code, "message": message, "diagnostics": diagnostics})
            }
            Err(reader::ReadError::Cv(e)) => json!({"error": "cv_error", "message": e.to_string()}),
        };
        let secs = t.elapsed().as_secs_f64();
        total += secs;
        out.push(json!({"image": c["image"], "seconds": secs, "result": result}));
    }
    std::fs::write(dir.join("rust.json"), serde_json::to_string_pretty(&out).unwrap()).unwrap();
    println!("{} sheets read in {:.2}s ({:.0} ms per sheet)", out.len(), total, 1000.0 * total / out.len().max(1) as f64);
}
