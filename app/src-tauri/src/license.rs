//! Offline activation.
//!
//! The app starts its engine only with a valid code for this computer (see
//! `license_core.rs` for the code format). Nothing goes over the network.
//!
//! Turning the clock back cannot stretch a dated code or revive an expired
//! one. The app keeps a "latest time seen", signed (HMAC) and stored in two
//! separate folders, and also looks at the modification times of its own
//! data files (which the clock cannot rewrite). If the computer's time is
//! earlier than any of these, the app stays locked until the clock is right.
//!
//! When `license_public_key.txt` is empty the check is off (development
//! builds, and releases made before the owner set up their key).

use crate::license_core::{self as core, Payload};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use hmac::{Hmac, Mac};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const PUBLIC_KEY_HEX: &str = include_str!("../license_public_key.txt");
/// How far the clock may be behind the latest time seen (clock drift, a
/// reset by the time server) before it counts as turned back.
const TOLERANCE_SECS: i64 = 6 * 3600;
const CODE_FILE: &str = "license.key";
const CLOCK_FILE: &str = ".uniomr-clock";
/// Data files whose times are checked: enough to catch a clock turned back,
/// small enough to stay instant on any computer.
const MAX_SCAN: usize = 4000;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Status {
    /// active | none | invalid | device | expired | clock
    pub state: &'static str,
    pub device_id: String,
    /// Last valid day (YYYY-MM-DD); None = lifetime.
    pub expires: Option<String>,
    pub days_left: Option<i64>,
    /// false = no key set up in this build: everything is allowed.
    pub enforced: bool,
}

impl Status {
    pub fn active(&self) -> bool {
        self.state == "active"
    }
}

pub struct Licence {
    machine_id: String,
    /// Folders holding a copy of the code and of the clock record.
    stores: Vec<PathBuf>,
    /// The app's data folder, whose file times are checked.
    data_dir: PathBuf,
    public_key: Option<VerifyingKey>,
}

pub fn public_key() -> Option<VerifyingKey> {
    let hex = PUBLIC_KEY_HEX.trim();
    if hex.is_empty() {
        return None;
    }
    let bytes = hex_decode(hex)?;
    let arr: [u8; 32] = bytes.try_into().ok()?;
    VerifyingKey::from_bytes(&arr).ok()
}

impl Licence {
    pub fn new(machine_id: String, stores: Vec<PathBuf>, data_dir: PathBuf, public_key: Option<VerifyingKey>) -> Self {
        Licence { machine_id, stores, data_dir, public_key }
    }

    pub fn device(&self) -> [u8; core::DEVICE_LEN] {
        core::device_hash(&self.machine_id)
    }

    fn status(&self, state: &'static str, p: Option<&Payload>, today: i64) -> Status {
        let exp = p.filter(|p| p.expiry_day != 0).map(|p| p.expiry_day as i64);
        Status {
            state,
            device_id: core::device_display(&self.device()),
            expires: exp.map(core::date_string),
            days_left: exp.map(|e| (e - today + 1).max(0)),
            enforced: self.public_key.is_some(),
        }
    }

    /// Checks a code: signature, computer and date; nothing is saved.
    fn verify(&self, code: &str) -> Result<Payload, &'static str> {
        let key = self.public_key.as_ref().ok_or("invalid")?;
        let (p, raw, sig) = core::decode_code(code).ok_or("invalid")?;
        key.verify(&raw, &Signature::from_bytes(&sig)).map_err(|_| "invalid")?;
        if p.device != self.device() {
            return Err("device");
        }
        Ok(p)
    }

    /// The state now. Moves the "latest time seen" forward when all is well.
    pub fn check(&self, now: i64) -> Status {
        let today = core::day_of(now);
        if self.public_key.is_none() {
            return self.status("active", None, today);
        }
        let code = self.stores.iter().find_map(|d| std::fs::read_to_string(d.join(CODE_FILE)).ok()).unwrap_or_default();
        if code.trim().is_empty() {
            return self.status("none", None, today);
        }
        let p = match self.verify(&code) {
            Ok(p) => p,
            Err(s) => return self.status(s, None, today),
        };
        self.judge(&p, now)
    }

    fn judge(&self, p: &Payload, now: i64) -> Status {
        // The earliest the time can really be: latest time seen, newest data
        // file, and the day the code was made.
        let floor = self.floor().max(core::EPOCH_2020 + p.issued_day as i64 * 86_400);
        if now + TOLERANCE_SECS < floor {
            return self.status("clock", Some(p), core::day_of(floor));
        }
        let trusted = now.max(floor);
        let today = core::day_of(trusted);
        if p.expiry_day != 0 && today > p.expiry_day as i64 {
            self.record(trusted);
            return self.status("expired", Some(p), today);
        }
        self.record(trusted);
        self.status("active", Some(p), today)
    }

    /// Saves a code after checking it; the result is the new state.
    pub fn activate(&self, code: &str, now: i64) -> Status {
        let today = core::day_of(now);
        if self.public_key.is_none() {
            return self.status("active", None, today);
        }
        let p = match self.verify(code) {
            Ok(p) => p,
            Err(s) => return self.status(s, None, today),
        };
        let st = self.judge(&p, now);
        if st.state == "active" {
            let clean: String = code.split_whitespace().collect();
            for d in &self.stores {
                let _ = std::fs::create_dir_all(d);
                let _ = std::fs::write(d.join(CODE_FILE), &clean);
            }
        }
        st
    }

    // ------------------------------------------------------------ the clock
    fn mac_key(&self) -> Vec<u8> {
        Sha256::digest(format!("UniOMR-clock-v1|{}|{}", self.machine_id.trim().to_ascii_lowercase(), PUBLIC_KEY_HEX.trim()).as_bytes()).to_vec()
    }

    fn sign(&self, t: i64) -> String {
        let mut m = Hmac::<Sha256>::new_from_slice(&self.mac_key()).expect("any key length");
        m.update(t.to_string().as_bytes());
        hex_encode(&m.finalize().into_bytes())
    }

    fn read_record(&self, dir: &Path) -> Option<i64> {
        let s = std::fs::read_to_string(dir.join(CLOCK_FILE)).ok()?;
        let (t, mac) = s.trim().split_once('|')?;
        let t: i64 = t.parse().ok()?;
        // A record that was edited is ignored (the file times still count).
        (self.sign(t) == mac).then_some(t)
    }

    fn record(&self, t: i64) {
        for d in &self.stores {
            if self.read_record(d).is_some_and(|old| old >= t) {
                continue; // never moves back
            }
            let _ = std::fs::create_dir_all(d);
            let _ = std::fs::write(d.join(CLOCK_FILE), format!("{t}|{}", self.sign(t)));
        }
    }

    /// Latest trustworthy time known: the clock records and the newest
    /// modification time among the app's own data files.
    fn floor(&self) -> i64 {
        let rec = self.stores.iter().filter_map(|d| self.read_record(d)).max().unwrap_or(0);
        rec.max(newest_mtime(&self.data_dir, 3, &mut 0))
    }

    /// Call now and then while the app runs, so the record keeps up.
    pub fn touch(&self, now: i64) {
        let floor = self.floor();
        if now + TOLERANCE_SECS >= floor {
            self.record(now.max(floor));
        }
    }
}

fn newest_mtime(dir: &Path, depth: u32, seen: &mut usize) -> i64 {
    let Ok(rd) = std::fs::read_dir(dir) else { return 0 };
    let mut best = 0;
    for e in rd.flatten() {
        *seen += 1;
        if *seen > MAX_SCAN {
            break;
        }
        let Ok(md) = e.metadata() else { continue };
        if md.is_dir() {
            if depth > 0 {
                best = best.max(newest_mtime(&e.path(), depth - 1, seen));
            }
        } else if let Ok(t) = md.modified() {
            if let Ok(d) = t.duration_since(UNIX_EPOCH) {
                best = best.max(d.as_secs() as i64);
            }
        }
    }
    best
}

pub fn unix_now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn hex_encode(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn hex_decode(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok()).collect()
}

// ------------------------------------------------------------ machine id
/// The computer's own identifier (not secret, stable across app reinstalls).
pub fn machine_id() -> String {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
        if let Ok(k) = winreg::RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags("SOFTWARE\\Microsoft\\Cryptography", KEY_READ | KEY_WOW64_64KEY) {
            if let Ok(v) = k.get_value::<String, _>("MachineGuid") {
                return v;
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(o) = std::process::Command::new("ioreg").args(["-rd1", "-c", "IOPlatformExpertDevice"]).output() {
            let s = String::from_utf8_lossy(&o.stdout);
            if let Some(line) = s.lines().find(|l| l.contains("IOPlatformUUID")) {
                if let Some(v) = line.split('"').nth(3) {
                    return v.to_string();
                }
            }
        }
    }
    for p in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(s) = std::fs::read_to_string(p) {
            if !s.trim().is_empty() {
                return s.trim().to_string();
            }
        }
    }
    // Last resort: the computer's name.
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "unknown".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    const DAY: i64 = 86_400;

    fn setup(name: &str) -> (Licence, SigningKey, PathBuf) {
        let root = std::env::temp_dir().join(format!("uniomr-lic-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("data")).unwrap();
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let lic = Licence::new("machine-A".into(), vec![root.join("s1"), root.join("s2")], root.join("data"), Some(sk.verifying_key()));
        (lic, sk, root)
    }

    fn code(sk: &SigningKey, device: [u8; core::DEVICE_LEN], issued: i64, expiry: i64) -> String {
        let p = Payload { device, issued_day: core::day_of(issued) as u16, expiry_day: if expiry == 0 { 0 } else { core::day_of(expiry) as u16 } };
        core::encode_code(&p, &sk.sign(&p.to_bytes()).to_bytes())
    }

    #[test]
    fn lifetime_code_works_only_here() {
        let (lic, sk, _) = setup("life");
        let now = core::EPOCH_2020 + 2500 * DAY;
        assert_eq!(lic.check(now).state, "none");
        let c = code(&sk, lic.device(), now, 0);
        assert_eq!(lic.activate(&c, now).state, "active");
        assert_eq!(lic.check(now + 3000 * DAY).state, "active");
        let other = Licence::new("machine-B".into(), vec![], PathBuf::from("/nonexistent"), Some(sk.verifying_key()));
        assert_eq!(other.activate(&c, now).state, "device");
    }

    #[test]
    fn forged_or_mistyped_codes_are_refused() {
        let (lic, sk, _) = setup("forge");
        let now = core::EPOCH_2020 + 2500 * DAY;
        let other_key = SigningKey::from_bytes(&[9u8; 32]);
        assert_eq!(lic.activate(&code(&other_key, lic.device(), now, 0), now).state, "invalid");
        let mut c = code(&sk, lic.device(), now, 0);
        let i = c.len() / 2;
        let flip = if &c[i..i + 1] == "A" { "B" } else { "A" };
        c.replace_range(i..i + 1, flip);
        assert_eq!(lic.activate(&c, now).state, "invalid");
        assert_eq!(lic.activate("hello", now).state, "invalid");
    }

    #[test]
    fn dated_code_expires_and_turning_the_clock_back_does_not_help() {
        let (lic, sk, root) = setup("clock");
        let now = core::EPOCH_2020 + 2500 * DAY;
        let c = code(&sk, lic.device(), now, now + 30 * DAY);
        let st = lic.activate(&c, now);
        assert_eq!((st.state, st.days_left), ("active", Some(31)));
        assert_eq!(lic.check(now + 20 * DAY).state, "active");
        assert_eq!(lic.check(now + 31 * DAY).state, "expired");
        // Back to before the end date: refused, the clock is behind what was seen.
        assert_eq!(lic.check(now + 10 * DAY).state, "clock");
        // Deleting the records does not help either: the data files are newer.
        std::fs::write(root.join("data").join("db.sqlite3"), "x").unwrap();
        let file_time = unix_now();
        let _ = std::fs::remove_file(root.join("s1").join(CLOCK_FILE));
        let _ = std::fs::remove_file(root.join("s2").join(CLOCK_FILE));
        assert_eq!(lic.check(file_time - 5 * DAY).state, "clock");
        assert_eq!(lic.check(file_time).state, if core::day_of(file_time) > core::day_of(now + 30 * DAY) { "expired" } else { "active" });
    }

    #[test]
    fn edited_clock_record_is_ignored_and_small_drift_is_fine() {
        let (lic, sk, root) = setup("edit");
        let now = core::EPOCH_2020 + 2500 * DAY;
        assert_eq!(lic.activate(&code(&sk, lic.device(), now, 0), now).state, "active");
        lic.touch(now + DAY);
        assert_eq!(lic.check(now + DAY - 3600).state, "active"); // an hour behind: fine
        std::fs::write(root.join("s1").join(CLOCK_FILE), format!("{}|bad", now + 900 * DAY)).unwrap();
        assert_eq!(lic.check(now + 2 * DAY).state, "active");
    }

    #[test]
    fn code_made_today_cannot_be_used_with_a_clock_set_in_the_past() {
        let (lic, sk, _) = setup("issued");
        let now = core::EPOCH_2020 + 2500 * DAY;
        assert_eq!(lic.activate(&code(&sk, lic.device(), now, now + 5 * DAY), now - 40 * DAY).state, "clock");
    }

    #[test]
    fn no_key_means_no_check() {
        let lic = Licence::new("m".into(), vec![], PathBuf::from("/nonexistent"), None);
        let st = lic.check(0);
        assert!(st.active() && !st.enforced);
    }
}
