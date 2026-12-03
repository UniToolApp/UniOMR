//! Python's float rounding, so results serialise to the same numbers.

/// `round(x, nd)` as Python does it: the exact binary value, rounded half to even.
pub fn round(x: f64, nd: usize) -> f64 {
    if !x.is_finite() {
        return x;
    }
    // 40 fractional digits show every non-zero digit after position `nd` for
    // the magnitudes used here (a remainder is a multiple of 2^-63 or larger).
    let s = format!("{:.40}", x.abs());
    let (int_part, frac) = s.split_once('.').unwrap();
    let keep = &frac[..nd];
    let rest = &frac[nd..];
    let first = rest.as_bytes()[0];
    let tail_nonzero = rest[1..].bytes().any(|b| b != b'0');
    let mut digits: Vec<u8> = int_part.bytes().chain(keep.bytes()).collect();
    let last_odd = digits.last().map(|d| (d - b'0') % 2 == 1).unwrap_or(false);
    let up = first > b'5' || (first == b'5' && (tail_nonzero || last_odd));
    if up {
        let mut i = digits.len();
        loop {
            if i == 0 {
                digits.insert(0, b'1');
                break;
            }
            i -= 1;
            if digits[i] == b'9' {
                digits[i] = b'0';
            } else {
                digits[i] += 1;
                break;
            }
        }
    }
    let n = digits.len();
    let txt = format!(
        "{}{}.{}",
        if x < 0.0 { "-" } else { "" },
        std::str::from_utf8(&digits[..n - nd]).unwrap(),
        std::str::from_utf8(&digits[n - nd..]).unwrap()
    );
    let v: f64 = txt.parse().unwrap();
    if v == 0.0 && x < 0.0 { -0.0 } else { v }
}

/// numpy's `np.round` for 0 decimals (half to even).
pub fn np_round(x: f64) -> i64 {
    x.round_ties_even() as i64
}

#[cfg(test)]
mod tests {
    use super::round;

    #[test]
    fn matches_python() {
        assert_eq!(round(0.0625, 3), 0.062);
        assert_eq!(round(0.0635, 3), 0.064); // 0.0635 is slightly above the tie in binary
        assert_eq!(round(2.675, 2), 2.67); // classic: binary value is below the tie
        assert_eq!(round(0.5, 0), 0.0);
        assert_eq!(round(1.5, 0), 2.0);
        assert_eq!(round(0.9999, 3), 1.0);
        assert_eq!(round(-0.0004, 3), -0.0);
        assert_eq!(round(12.3456, 1), 12.3);
    }
}
