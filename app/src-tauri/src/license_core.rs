//! Offline licence codes: the part shared by the app and the key generator
//! (`tools/license-keygen`, which includes this file).
//!
//! A code is `payload || signature`, written in base32 in groups of five:
//!
//! * payload (15 bytes): format version (1), device hash (10), issue day (2),
//!   expiry day (2, 0 = lifetime). Days count from 2020-01-01.
//! * signature (64 bytes): Ed25519 over the payload with the owner's private
//!   key. The app only holds the public key, so nobody else can make a code.
//!
//! The device hash comes from the machine's own identifier, so a code only
//! works on the computer it was made for.

use sha2::{Digest, Sha256};

pub const FORMAT: u8 = 1;
pub const DEVICE_LEN: usize = 10;
pub const PAYLOAD_LEN: usize = 1 + DEVICE_LEN + 2 + 2;
pub const SIG_LEN: usize = 64;
/// Unix seconds of 2020-01-01T00:00:00Z: day 0 of issue/expiry dates.
pub const EPOCH_2020: i64 = 1_577_836_800;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payload {
    pub device: [u8; DEVICE_LEN],
    pub issued_day: u16,
    /// 0 = never expires; otherwise the last day the code works.
    pub expiry_day: u16,
}

impl Payload {
    pub fn to_bytes(&self) -> [u8; PAYLOAD_LEN] {
        let mut b = [0u8; PAYLOAD_LEN];
        b[0] = FORMAT;
        b[1..1 + DEVICE_LEN].copy_from_slice(&self.device);
        b[11..13].copy_from_slice(&self.issued_day.to_be_bytes());
        b[13..15].copy_from_slice(&self.expiry_day.to_be_bytes());
        b
    }

    pub fn from_bytes(b: &[u8]) -> Option<Self> {
        if b.len() != PAYLOAD_LEN || b[0] != FORMAT {
            return None;
        }
        let mut device = [0u8; DEVICE_LEN];
        device.copy_from_slice(&b[1..1 + DEVICE_LEN]);
        Some(Payload { device, issued_day: u16::from_be_bytes([b[11], b[12]]), expiry_day: u16::from_be_bytes([b[13], b[14]]) })
    }
}

/// The device hash of a machine identifier (Windows MachineGuid,
/// /etc/machine-id, IOPlatformUUID). Normalised so case and braces don't matter.
pub fn device_hash(machine_id: &str) -> [u8; DEVICE_LEN] {
    let norm: String = machine_id.trim().trim_matches(|c| c == '{' || c == '}').to_ascii_lowercase();
    let d = Sha256::digest(format!("UniOMR-device-v1|{norm}").as_bytes());
    let mut out = [0u8; DEVICE_LEN];
    out.copy_from_slice(&d[..DEVICE_LEN]);
    out
}

// ---------------------------------------------------------------- base32
// Crockford's alphabet: no I, L, O, U, so codes are easy to read aloud and type.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

pub fn b32_encode(data: &[u8]) -> String {
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for &b in data {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(ALPHABET[((buf >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

/// Decodes, ignoring dashes and spaces; O/I/L read as 0/1/1.
pub fn b32_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s.chars() {
        let c = c.to_ascii_uppercase();
        if c == '-' || c.is_whitespace() {
            continue;
        }
        let c = match c { 'O' => '0', 'I' | 'L' => '1', x => x };
        let v = ALPHABET.iter().position(|&a| a as char == c)? as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// Groups of `n` characters joined by dashes.
pub fn group(s: &str, n: usize) -> String {
    s.as_bytes().chunks(n).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-")
}

/// How the device ID is shown to the user (and typed into the generator).
pub fn device_display(device: &[u8; DEVICE_LEN]) -> String {
    group(&b32_encode(device), 4)
}

pub fn device_parse(s: &str) -> Option<[u8; DEVICE_LEN]> {
    let v = b32_decode(s)?;
    if v.len() != DEVICE_LEN {
        return None;
    }
    let mut d = [0u8; DEVICE_LEN];
    d.copy_from_slice(&v);
    Some(d)
}

pub fn encode_code(payload: &Payload, signature: &[u8; SIG_LEN]) -> String {
    let mut all = payload.to_bytes().to_vec();
    all.extend_from_slice(signature);
    group(&b32_encode(&all), 5)
}

/// Splits a code into its payload and signature (not yet verified).
pub fn decode_code(code: &str) -> Option<(Payload, [u8; PAYLOAD_LEN], [u8; SIG_LEN])> {
    let v = b32_decode(code)?;
    if v.len() != PAYLOAD_LEN + SIG_LEN {
        return None;
    }
    let mut raw = [0u8; PAYLOAD_LEN];
    raw.copy_from_slice(&v[..PAYLOAD_LEN]);
    let mut sig = [0u8; SIG_LEN];
    sig.copy_from_slice(&v[PAYLOAD_LEN..]);
    Some((Payload::from_bytes(&raw)?, raw, sig))
}

// ---------------------------------------------------------------- dates
/// Days since 2020-01-01 for a Unix time.
pub fn day_of(unix: i64) -> i64 {
    (unix - EPOCH_2020).div_euclid(86_400)
}

/// (year, month, day) of a day number (days since 2020-01-01).
pub fn ymd(day: i64) -> (i64, u32, u32) {
    // Howard Hinnant's civil_from_days, shifted to the 2020 epoch.
    let z = day + 18_262 + 719_468; // 18262 = days from 1970-01-01 to 2020-01-01
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Day number of a calendar date (inverse of [`ymd`]).
pub fn day_from_ymd(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 } as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468 - 18_262
}

pub fn date_string(day: i64) -> String {
    let (y, m, d) = ymd(day);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Parses `YYYY-MM-DD`.
pub fn parse_date(s: &str) -> Option<i64> {
    let p: Vec<&str> = s.trim().split('-').collect();
    if p.len() != 3 {
        return None;
    }
    let (y, m, d) = (p[0].parse::<i64>().ok()?, p[1].parse::<u32>().ok()?, p[2].parse::<u32>().ok()?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let day = day_from_ymd(y, m, d);
    (ymd(day) == (y, m, d)).then_some(day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base32_round_trip() {
        for n in 0..90 {
            let data: Vec<u8> = (0..n).map(|i| (i * 37 + 11) as u8).collect();
            assert_eq!(b32_decode(&group(&b32_encode(&data), 5)).unwrap(), data);
        }
        assert_eq!(b32_decode("o1L").unwrap(), b32_decode("011").unwrap());
        assert!(b32_decode("U").is_none());
    }

    #[test]
    fn dates() {
        assert_eq!(date_string(0), "2020-01-01");
        assert_eq!(day_of(EPOCH_2020 + 86_400 * 366), 366);
        assert_eq!(date_string(366), "2021-01-01");
        for d in [0, 59, 60, 365, 1000, 2557, 30000] {
            assert_eq!(parse_date(&date_string(d)), Some(d));
        }
        assert_eq!(parse_date("2027-02-30"), None);
        assert_eq!(parse_date("2024-02-29"), Some(day_from_ymd(2024, 2, 29)));
    }

    #[test]
    fn payload_and_device() {
        let p = Payload { device: device_hash("{ABC-123}"), issued_day: 2500, expiry_day: 0 };
        assert_eq!(p.device, device_hash("abc-123"));
        assert_eq!(Payload::from_bytes(&p.to_bytes()), Some(p.clone()));
        let shown = device_display(&p.device);
        assert_eq!(device_parse(&shown), Some(p.device));
        assert_eq!(device_parse(&shown.to_lowercase()), Some(p.device));
    }
}
