//! UniOMR activation code generator (for the program's owner only).
//!
//!   uniomr-keygen init
//!       Makes your key pair, once. The private key goes to
//!       `uniomr-private.key` (keep it safe and never share or commit it);
//!       the public key is written into the app's source
//!       (`app/src-tauri/license_public_key.txt`) so the next build checks codes.
//!
//!   uniomr-keygen issue <DEVICE-ID> [--days N | --until YYYY-MM-DD | --lifetime]
//!       Prints an activation code for that computer. Default: lifetime.
//!
//!   uniomr-keygen check <CODE>
//!       Shows what a code contains (computer, issue date, end date).
//!
//! Options: --key <file> (default: uniomr-private.key next to where you run it).

#[allow(dead_code)] // the app-side half (device hashing) is not needed here
#[path = "../../../app/src-tauri/src/license_core.rs"]
mod license_core;

use ed25519_dalek::{Signer, SigningKey, Verifier, VerifyingKey};
use license_core as core;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

fn die(msg: &str) -> ! {
    eprintln!("error: {msg}");
    std::process::exit(1)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex(s: &str) -> Vec<u8> {
    let s = s.trim();
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap_or_else(|_| die("the key file is damaged"))).collect()
}

fn opt(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).map(|i| args.get(i + 1).cloned().unwrap_or_else(|| die(&format!("{name} needs a value"))))
}

fn load_key(args: &[String]) -> SigningKey {
    let path = PathBuf::from(opt(args, "--key").unwrap_or_else(|| "uniomr-private.key".into()));
    let s = std::fs::read_to_string(&path).unwrap_or_else(|_| die(&format!("no private key at {} (run `init` first, or pass --key)", path.display())));
    let b: [u8; 32] = unhex(&s).try_into().unwrap_or_else(|_| die("the key file is damaged"));
    SigningKey::from_bytes(&b)
}

fn today() -> i64 {
    core::day_of(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0))
}

/// Finds the app's public key file from wherever the tool is run in the repository.
fn public_key_file() -> Option<PathBuf> {
    let mut dir = std::env::current_dir().ok()?;
    loop {
        let p = dir.join("app/src-tauri/license_public_key.txt");
        if p.exists() {
            return Some(p);
        }
        if !dir.pop() {
            return None;
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("init") => {
            let path = PathBuf::from(opt(&args, "--key").unwrap_or_else(|| "uniomr-private.key".into()));
            if path.exists() && !args.iter().any(|a| a == "--force") {
                die(&format!("{} already exists. Codes made with it stop working if you replace it; add --force to do it anyway", path.display()));
            }
            let sk = SigningKey::generate(&mut rand_core::OsRng);
            std::fs::write(&path, hex(&sk.to_bytes())).unwrap_or_else(|e| die(&e.to_string()));
            let public = hex(sk.verifying_key().as_bytes());
            println!("Private key saved to {}  <- keep it safe, never share or commit it.", path.display());
            match public_key_file() {
                Some(p) => {
                    std::fs::write(&p, format!("{public}\n")).unwrap_or_else(|e| die(&e.to_string()));
                    println!("Public key written to {} (commit this file and rebuild the app).", p.display());
                }
                None => println!("Public key (put it in app/src-tauri/license_public_key.txt):\n{public}"),
            }
        }
        Some("issue") => {
            let device = args.get(1).filter(|a| !a.starts_with("--")).unwrap_or_else(|| die("give the device ID shown in the app"));
            let device = core::device_parse(device).unwrap_or_else(|| die("that device ID is not valid (copy it exactly from the app)"));
            let sk = load_key(&args);
            let now = today();
            let expiry = if let Some(d) = opt(&args, "--days") {
                let n: i64 = d.parse().unwrap_or_else(|_| die("--days needs a number"));
                if n < 1 { die("--days must be at least 1") }
                now + n - 1
            } else if let Some(u) = opt(&args, "--until") {
                let d = core::parse_date(&u).unwrap_or_else(|| die("--until needs a date like 2027-06-30"));
                if d < now { die("that date has already passed") }
                d
            } else {
                0
            };
            if expiry > u16::MAX as i64 { die("that end date is too far away (use --lifetime)") }
            let p = core::Payload { device, issued_day: now as u16, expiry_day: expiry as u16 };
            let code = core::encode_code(&p, &sk.sign(&p.to_bytes()).to_bytes());
            println!("{code}");
            eprintln!("Computer {} · {}", core::device_display(&device),
                if expiry == 0 { "lifetime".to_string() } else { format!("works until {} (inclusive)", core::date_string(expiry)) });
        }
        Some("check") => {
            let code = args.get(1).unwrap_or_else(|| die("give a code"));
            let (p, raw, sig) = core::decode_code(code).unwrap_or_else(|| die("not a UniOMR code (typo?)"));
            println!("Computer: {}", core::device_display(&p.device));
            println!("Made:     {}", core::date_string(p.issued_day as i64));
            println!("Ends:     {}", if p.expiry_day == 0 { "never (lifetime)".into() } else { core::date_string(p.expiry_day as i64) });
            let vk: VerifyingKey = load_key(&args).verifying_key();
            let ok = vk.verify(&raw, &ed25519_dalek::Signature::from_bytes(&sig)).is_ok();
            println!("Signed with your key: {}", if ok { "yes" } else { "NO" });
        }
        _ => {
            eprintln!("UniOMR activation codes\n\n  uniomr-keygen init\n  uniomr-keygen issue <DEVICE-ID> [--days N | --until YYYY-MM-DD | --lifetime]\n  uniomr-keygen check <CODE>\n\n  --key <file>   private key file (default: uniomr-private.key)");
            std::process::exit(2);
        }
    }
}
