//! Port of `engine/uniomr/omr/reader.py` for UniOMR's own sheets (corner
//! registration markers). Same OpenCV calls with the same arguments, and the
//! numpy parts written out so every number comes out the same.

use std::collections::HashMap;

use opencv::core::{self, AlgorithmHint, Mat, Point, Point2f, Rect, Scalar, Size, Vector};
use opencv::prelude::*;
use opencv::{geometry, imgcodecs, imgproc, objdetect};
use serde_json::{json, Map, Value};

use crate::pyfloat::{np_round, round};

pub const PX_PER_MM: f64 = 8.0;
const CANONICAL: &[u8] = b"ABCDE";
const CORNER_WINDOW: f64 = 0.36;
const HINT: AlgorithmHint = AlgorithmHint::ALGO_HINT_DEFAULT;

#[derive(Clone, Debug)]
pub struct ReadParams {
    pub filled_threshold: f64,
    pub empty_threshold: f64,
    pub pixel_dark_level: i64,
    pub dominance_margin: f64,
    pub review_confidence: f64,
    pub max_alignment_error_mm: f64,
    pub unclear_policy: String,
}

impl Default for ReadParams {
    fn default() -> Self {
        Self {
            filled_threshold: 0.42,
            empty_threshold: 0.18,
            pixel_dark_level: 150,
            dominance_margin: 0.30,
            review_confidence: 0.60,
            max_alignment_error_mm: 1.5,
            unclear_policy: "wrong".into(),
        }
    }
}

impl ReadParams {
    fn to_json(&self) -> Value {
        json!({
            "filled_threshold": self.filled_threshold,
            "empty_threshold": self.empty_threshold,
            "pixel_dark_level": self.pixel_dark_level,
            "dominance_margin": self.dominance_margin,
            "review_confidence": self.review_confidence,
            "max_alignment_error_mm": self.max_alignment_error_mm,
            "unclear_policy": self.unclear_policy,
        })
    }
}

#[derive(Debug)]
pub enum ReadError {
    Sheet { code: String, message: String, diagnostics: Value },
    Cv(opencv::Error),
}

impl From<opencv::Error> for ReadError {
    fn from(e: opencv::Error) -> Self {
        ReadError::Cv(e)
    }
}

fn sheet_err(code: &str, message: String, diagnostics: Value) -> ReadError {
    ReadError::Sheet { code: code.into(), message, diagnostics }
}

type R<T> = Result<T, ReadError>;

// ------------------------------------------------------------------ helpers
fn f(v: &Value) -> f64 {
    v.as_f64().unwrap_or_else(|| panic!("number expected, got {v}"))
}

/// Pixels of a continuous 8-bit single-channel Mat.
fn bytes(m: &Mat) -> &[u8] {
    m.data_bytes().expect("continuous 8-bit image")
}

fn mat_from(rows: i32, cols: i32, data: &[u8]) -> R<Mat> {
    Ok(Mat::new_rows_cols_with_data(rows, cols, data)?.try_clone()?)
}

/// numpy-style slice `img[y0:y1, x0:x1]` (bounds clamped), as a continuous copy.
fn crop(img: &Mat, x0: i32, y0: i32, x1: i32, y1: i32) -> R<Mat> {
    let (w, h) = (img.cols(), img.rows());
    let cx0 = x0.clamp(0, w);
    let cy0 = y0.clamp(0, h);
    let cx1 = x1.clamp(cx0, w);
    let cy1 = y1.clamp(cy0, h);
    Ok(Mat::roi(img, Rect::new(cx0, cy0, cx1 - cx0, cy1 - cy0))?.try_clone()?)
}

fn resize(src: &Mat, w: i32, h: i32, interp: i32) -> R<Mat> {
    let mut dst = Mat::default();
    imgproc::resize(src, &mut dst, Size::new(w, h), 0.0, 0.0, interp)?;
    Ok(dst)
}

fn resize_f(src: &Mat, fxy: f64, interp: i32) -> R<Mat> {
    let mut dst = Mat::default();
    imgproc::resize(src, &mut dst, Size::new(0, 0), fxy, fxy, interp)?;
    Ok(dst)
}

fn gaussian(src: &Mat, k: i32) -> R<Mat> {
    let mut dst = Mat::default();
    imgproc::gaussian_blur(src, &mut dst, Size::new(k, k), 0.0, 0.0, core::BORDER_DEFAULT, HINT)?;
    Ok(dst)
}

fn warp(src: &Mat, m: &Mat, w: i32, h: i32, interp: i32) -> R<Mat> {
    let mut dst = Mat::default();
    imgproc::warp_perspective(src, &mut dst, m, Size::new(w, h), interp, core::BORDER_CONSTANT, Scalar::all(255.0), HINT)?;
    Ok(dst)
}

fn mat3(m: &[[f64; 3]; 3]) -> R<Mat> {
    let flat: Vec<f64> = m.iter().flatten().copied().collect();
    Ok(Mat::new_rows_cols_with_data(3, 3, &flat)?.try_clone()?)
}

fn read3(m: &Mat) -> R<[[f64; 3]; 3]> {
    let mut out = [[0.0; 3]; 3];
    for (i, row) in out.iter_mut().enumerate() {
        for (j, v) in row.iter_mut().enumerate() {
            *v = *m.at_2d::<f64>(i as i32, j as i32)?;
        }
    }
    Ok(out)
}

fn matmul3(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut o = [[0.0; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            o[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
        }
    }
    o
}

// ------------------------------------------------------------------ loading
pub fn load_gray(data: &[u8], page_index: usize) -> R<Mat> {
    if data.starts_with(b"%PDF-") {
        return Err(sheet_err("bad_image", "PDF input is not part of this spike".into(), json!({})));
    }
    let buf = Mat::from_slice(data)?;
    if page_index > 0 {
        let mut pages = Vector::<Mat>::new();
        let ok = imgcodecs::imdecodemulti(&buf, imgcodecs::IMREAD_GRAYSCALE, &mut pages, &core::Range::all()?)?;
        if !ok || page_index >= pages.len() {
            return Err(sheet_err("bad_image", format!("Page {} not found in image file", page_index + 1), json!({})));
        }
        return Ok(pages.get(page_index)?);
    }
    let img = imgcodecs::imdecode(&buf, imgcodecs::IMREAD_GRAYSCALE)?;
    if img.empty() {
        return Err(sheet_err("bad_image", "File is not a readable image or PDF".into(), json!({})));
    }
    Ok(img)
}

// ------------------------------------------------------------------ markers
/// Divide by a smooth background estimate so paper is ~255 everywhere.
pub fn flatten_background(gray: &Mat, kernel_px: i64) -> R<Mat> {
    let (w, h) = (gray.cols(), gray.rows());
    let fct = (kernel_px / 24).max(1) as i32;
    let small = resize(gray, (w / fct).max(1), (h / fct).max(1), imgproc::INTER_AREA)?;
    let k = ((kernel_px as i32 / fct) | 1).max(3);
    let kernel = imgproc::get_structuring_element(imgproc::MORPH_RECT, Size::new(k, k), Point::new(-1, -1))?;
    let mut bg = Mat::default();
    imgproc::morphology_ex(
        &small,
        &mut bg,
        imgproc::MORPH_CLOSE,
        &kernel,
        Point::new(-1, -1),
        1,
        core::BORDER_CONSTANT,
        imgproc::morphology_default_border_value()?,
    )?;
    let bg = gaussian(&bg, k)?;
    let bg = resize(&bg, w, h, imgproc::INTER_LINEAR)?;
    let bg1: Vec<u8> = bytes(&bg).iter().map(|&v| v.max(1)).collect();
    let bg1 = mat_from(h, w, &bg1)?;
    let mut norm = Mat::default();
    core::divide2(gray, &bg1, &mut norm, 255.0, core::CV_32F)?;
    // np.minimum(norm, 255).astype(uint8): truncation, not rounding.
    let vals = norm.data_typed::<f32>()?;
    let out: Vec<u8> = vals.iter().map(|&v| v.min(255.0) as u8).collect();
    mat_from(h, w, &out)
}

#[derive(Clone, Copy, Debug)]
struct Marker {
    cx: f64,
    cy: f64,
    side: f64,
    fill: f64,
}

fn marker_candidates(gray: &Mat, layout: &Value) -> R<(Vec<Marker>, f64)> {
    let (h, w) = (gray.rows(), gray.cols());
    let pw = f(&layout["page"]["width"]);
    let ph = f(&layout["page"]["height"]);
    let ppm = (w.max(h) as f64) / pw.max(ph);
    let side_mm = f(&layout["fiducials"]["size"]);
    let exp_side = side_mm * ppm;
    let fx = (w as f64 * CORNER_WINDOW).ceil() as i32;
    let fy = (h as f64 * CORNER_WINDOW).ceil() as i32;
    let mut windows: Vec<(i32, i32, Mat)> = Vec::new();
    if 2 * fx >= w || 2 * fy >= h {
        windows.push((0, 0, gray.try_clone()?));
    } else {
        for y0 in [0, h - fy] {
            for x0 in [0, w - fx] {
                windows.push((x0, y0, crop(gray, x0, y0, x0 + fx, y0 + fy)?));
            }
        }
    }
    let kernel = (ppm * side_mm * 2.2) as i64;
    let mut blurs = Vec::new();
    let mut all: Vec<u8> = Vec::new();
    for (_, _, win) in &windows {
        let b = gaussian(&flatten_background(win, kernel)?, 5)?;
        all.extend_from_slice(bytes(&b));
        blurs.push(b);
    }
    let row = mat_from(1, all.len() as i32, &all)?;
    let mut tmp = Mat::default();
    let thr = imgproc::threshold(&row, &mut tmp, 0.0, 255.0, imgproc::THRESH_BINARY_INV + imgproc::THRESH_OTSU)?;
    let mut cands = Vec::new();
    for ((x0, y0, _), blur) in windows.iter().zip(&blurs) {
        let mut binary = Mat::default();
        imgproc::threshold(blur, &mut binary, thr, 255.0, imgproc::THRESH_BINARY_INV)?;
        cands.extend(marker_blobs(&binary, *x0, *y0, exp_side)?);
    }
    Ok((cands, ppm))
}

fn marker_blobs(binary: &Mat, x0: i32, y0: i32, exp_side: f64) -> R<Vec<Marker>> {
    let mut contours = Vector::<Vector<Point>>::new();
    imgproc::find_contours(binary, &mut contours, imgproc::RETR_EXTERNAL, imgproc::CHAIN_APPROX_SIMPLE, Point::new(0, 0))?;
    let bin = bytes(binary);
    let bw_full = binary.cols() as usize;
    let mut out = Vec::new();
    for c in contours.iter() {
        let area = geometry::contour_area(&c, false)?;
        if area < (exp_side * 0.45).powi(2) || area > (exp_side * 2.0).powi(2) {
            continue;
        }
        let rect = geometry::min_area_rect(&c)?;
        let (rw, rh) = (rect.size.width as f64, rect.size.height as f64);
        if rw <= 0.0 || rh <= 0.0 || !(0.75..=1.33).contains(&(rw / rh)) {
            continue;
        }
        let mut hull = Vector::<Point>::new();
        geometry::convex_hull(&c, &mut hull, false, true)?;
        if area / geometry::contour_area(&hull, false)?.max(1.0) < 0.9 || area / (rw * rh) < 0.85 {
            continue;
        }
        let side = (rw + rh) / 2.0;
        let br = geometry::bounding_rect(&c)?;
        let mut mask = Mat::new_rows_cols_with_default(br.height, br.width, core::CV_8U, Scalar::all(0.0))?;
        let one: Vector<Vector<Point>> = Vector::from_iter([c.clone()]);
        imgproc::draw_contours(
            &mut mask,
            &one,
            -1,
            Scalar::all(255.0),
            -1,
            imgproc::LINE_8,
            &core::no_array(),
            i32::MAX,
            Point::new(-br.x, -br.y),
        )?;
        let m = bytes(&mask);
        let (mut inside, mut dark) = (0usize, 0usize);
        for yy in 0..br.height as usize {
            for xx in 0..br.width as usize {
                if m[yy * br.width as usize + xx] > 0 {
                    inside += 1;
                    if bin[(br.y as usize + yy) * bw_full + br.x as usize + xx] != 0 {
                        dark += 1;
                    }
                }
            }
        }
        let fill = dark as f64 / inside.max(1) as f64;
        out.push(Marker {
            cx: rect.center.x as f64 + x0 as f64,
            cy: rect.center.y as f64 + y0 as f64,
            side,
            fill,
        });
    }
    Ok(out)
}

fn find_markers(gray: &Mat, layout: &Value) -> R<(Vec<Marker>, i32)> {
    let (cands, ppm) = marker_candidates(gray, layout)?;
    let (h, w) = (gray.rows() as f64, gray.cols() as f64);
    let corners = [("TL", 0.0, 0.0), ("TR", w, 0.0), ("BR", w, h), ("BL", 0.0, h)];
    let mut picked: Vec<(&str, Marker)> = Vec::new();
    for (name, x0, y0) in corners {
        let mut best: Option<(f64, Marker)> = None;
        for m in &cands {
            if (m.cx - x0).abs() > 0.30 * w || (m.cy - y0).abs() > 0.30 * h {
                continue;
            }
            let d = (m.cx - x0).powi(2) + (m.cy - y0).powi(2);
            if best.map_or(true, |(bd, _)| d < bd) {
                best = Some((d, *m));
            }
        }
        if let Some((_, m)) = best {
            picked.push((name, m));
        }
    }
    let get = |n: &str| picked.iter().find(|(k, _)| *k == n).map(|(_, m)| *m);
    let missing: Vec<&str> = corners.iter().map(|c| c.0).filter(|n| get(n).is_none()).collect();
    let mut found: Vec<&str> = picked.iter().map(|(k, _)| *k).collect();
    found.sort();
    let diag = json!({"candidates": cands.len(), "found": found, "estimated_px_per_mm": round(ppm, 3)});
    if !missing.is_empty() {
        return Err(sheet_err(
            "markers_missing",
            format!("Registration marker(s) not found at image corner(s): {}", missing.join(", ")),
            diag,
        ));
    }
    let sides: Vec<f64> = picked.iter().map(|(_, m)| m.side).collect();
    let smax = sides.iter().cloned().fold(f64::MIN, f64::max);
    let smin = sides.iter().cloned().fold(f64::MAX, f64::min);
    if smax / smin > 1.5 {
        return Err(sheet_err("markers_inconsistent", "Registration markers have inconsistent sizes".into(), diag));
    }
    let order = ["TL", "TR", "BR", "BL"];
    let fills: Vec<f64> = order.iter().map(|n| get(n).unwrap().fill).collect();
    let mut i = 0;
    for (j, v) in fills.iter().enumerate() {
        if *v < fills[i] {
            i = j;
        }
    }
    let mut others: Vec<f64> = fills.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, v)| *v).collect();
    others.sort_by(|a, b| a.partial_cmp(b).unwrap());
    if others[0] - fills[i] < 0.10 {
        let mut d = diag;
        d["fills"] = json!(fills);
        return Err(sheet_err("orientation_unknown", "Could not identify the top-left (bullseye) marker".into(), d));
    }
    let ordered: Vec<Marker> = (0..4).map(|k| get(order[(i + k) % 4]).unwrap()).collect();
    Ok((ordered, (i * 90) as i32))
}

pub struct AlignResult {
    pub warped: Mat,
    pub homography: [[f64; 3]; 3],
    pub rotation: i32,
    pub residual_mm: f64,
    pub markers: Map<String, Value>,
}

pub fn align(gray: &Mat, layout: &Value, ppm: f64) -> R<AlignResult> {
    if layout["registration"]["mode"].as_str() == Some("reference") {
        return Err(sheet_err("not_ported", "Imported (reference) sheets are not part of this spike".into(), json!({})));
    }
    let (markers, rotation) = find_markers(gray, layout)?;
    let src: Vector<Point2f> = markers.iter().map(|m| Point2f::new(m.cx as f32, m.cy as f32)).collect();
    let lm = layout["fiducials"]["markers"].as_array().unwrap();
    let dst: Vector<Point2f> = lm.iter().map(|m| Point2f::new((f(&m["cx"]) * ppm) as f32, (f(&m["cy"]) * ppm) as f32)).collect();
    let hm = geometry::get_perspective_transform(&src, &dst, core::DECOMP_LU)?;
    let pw = f(&layout["page"]["width"]);
    let ph = f(&layout["page"]["height"]);
    let warped = warp(gray, &hm, (pw * ppm).round_ties_even() as i32, (ph * ppm).round_ties_even() as i32, imgproc::INTER_LINEAR)?;
    let a = geometry::estimate_affine_2d(&src, &dst, &mut core::no_array(), geometry::LMEDS, 3.0, 2000, 0.99, 10)?;
    let residual = if a.empty() {
        f64::INFINITY
    } else {
        let g = |i: i32, j: i32| -> R<f64> { Ok(*a.at_2d::<f64>(i, j)?) };
        let mut worst: f64 = 0.0;
        for (s, d) in src.iter().zip(dst.iter()) {
            let (x, y) = (s.x as f64, s.y as f64);
            let px = g(0, 0)? * x + g(0, 1)? * y + g(0, 2)?;
            let py = g(1, 0)? * x + g(1, 1)? * y + g(1, 2)?;
            let (dx, dy) = (px - d.x as f64, py - d.y as f64);
            worst = worst.max((dx * dx + dy * dy).sqrt());
        }
        worst / ppm
    };
    let mut mk = Map::new();
    for (lmk, m) in lm.iter().zip(&markers) {
        mk.insert(lmk["id"].as_str().unwrap().into(), json!([round(m.cx, 1), round(m.cy, 1)]));
    }
    Ok(AlignResult { warped, homography: read3(&hm)?, rotation, residual_mm: round(residual, 3), markers: mk })
}

// ------------------------------------------------------------------ sampling
pub fn normalise_illumination(warped: &Mat, ppm: f64) -> R<Mat> {
    flatten_background(warped, (ppm * 12.0) as i64)
}

/// Pixel offsets inside a disk of the given radius (as `_disk_offsets_cached`).
fn disk_offsets(radius_px_rounded: f64) -> Vec<(i64, i64)> {
    let r = radius_px_rounded.max(1.0);
    let ri = r.ceil() as i64;
    let mut out = Vec::new();
    for yy in -ri..=ri {
        for xx in -ri..=ri {
            if ((xx * xx + yy * yy) as f64) <= r * r {
                out.push((yy, xx));
            }
        }
    }
    out
}

fn fill_ratios(norm: &Mat, cx: &[f64], cy: &[f64], r: &[f64], inner: f64, dark: i64, ppm: f64) -> Vec<f64> {
    let (h, w) = (norm.rows() as i64, norm.cols() as i64);
    let px = bytes(norm);
    let mut cache: HashMap<u64, Vec<(i64, i64)>> = HashMap::new();
    (0..cx.len())
        .map(|i| {
            let rad = round(r[i] * inner * ppm, 2);
            let offs = cache.entry(rad.to_bits()).or_insert_with(|| disk_offsets(rad));
            let (by, bx) = (np_round(cy[i] * ppm), np_round(cx[i] * ppm));
            let n = offs
                .iter()
                .filter(|(oy, ox)| {
                    let y = (by + oy).clamp(0, h - 1);
                    let x = (bx + ox).clamp(0, w - 1);
                    (px[(y * w + x) as usize] as i64) < dark
                })
                .count();
            n as f64 / offs.len() as f64
        })
        .collect()
}

/// Per-block residual offset after the global transform (`refine_offsets`).
fn refine_offsets(norm: &Mat, layout: &Value, ppm: f64) -> Vec<(String, (f64, f64))> {
    let (search_mm, step_mm) = (1.5_f64, 0.25_f64);
    let mut groups: Vec<(String, Vec<(f64, f64, f64)>)> = Vec::new();
    let mut add = |block: &str, o: &Value| {
        let p = (f(&o["cx"]), f(&o["cy"]), f(&o["r"]));
        match groups.iter_mut().find(|(b, _)| b == block) {
            Some((_, v)) => v.push(p),
            None => groups.push((block.to_string(), vec![p])),
        }
    };
    for q in layout["answers"].as_array().unwrap() {
        for o in q["options"].as_array().unwrap() {
            add(q["block"].as_str().unwrap(), o);
        }
    }
    for fl in layout["id_fields"].as_array().unwrap() {
        for col in fl["columns"].as_array().unwrap() {
            for o in col["options"].as_array().unwrap() {
                add(fl["block"].as_str().unwrap(), o);
            }
        }
    }
    let two_pi = 2.0 * std::f64::consts::PI;
    let step = two_pi / 24.0;
    let (cs, sn): (Vec<f64>, Vec<f64>) = (0..24).map(|i| ((i as f64 * step).cos(), (i as f64 * step).sin())).unzip();
    let (h, w) = (norm.rows() as i64, norm.cols() as i64);
    let px = bytes(norm);
    // np.arange(-search, search + 1e-9, step): start + i * step
    let n_shift = ((2.0 * search_mm + 1e-9) / step_mm).ceil() as usize;
    let shifts: Vec<f64> = (0..n_shift).map(|i| -search_mm + i as f64 * step_mm).collect();
    let mut out = Vec::new();
    for (block, pts) in groups {
        // np.array(pts, float32), then subsampled for big blocks
        let mut arr: Vec<(f64, f64, f64)> = pts.iter().map(|&(a, b, c)| (a as f32 as f64, b as f32 as f64, c as f32 as f64)).collect();
        if arr.len() > 400 {
            let k = (arr.len() as f64 / 400.0).ceil() as usize;
            arr = arr.into_iter().step_by(k).collect();
        }
        let mut rx = Vec::with_capacity(arr.len() * 24);
        let mut ry = Vec::with_capacity(arr.len() * 24);
        for &(cx, cy, r) in &arr {
            for a in 0..24 {
                rx.push(cx + r * cs[a]);
                ry.push(cy + r * sn[a]);
            }
        }
        let n = rx.len();
        let ys: Vec<Vec<i64>> = shifts.iter().map(|s| ry.iter().map(|v| np_round((v + s) * ppm).clamp(0, h - 1)).collect()).collect();
        let xs: Vec<Vec<i64>> = shifts.iter().map(|s| rx.iter().map(|v| np_round((v + s) * ppm).clamp(0, w - 1)).collect()).collect();
        let mut best = (-1.0_f64, 0.0_f64, 0.0_f64);
        for (a, dy) in shifts.iter().enumerate() {
            for (b, dx) in shifts.iter().enumerate() {
                // float32 mean of integers: the sum is exact in float32 here.
                let sum: i64 = (0..n).map(|k| 255 - px[(ys[a][k] * w + xs[b][k]) as usize] as i64).sum();
                let score = ((sum as f32) / (n as f32)) as f64;
                if score > best.0 + 1e-6 || ((score - best.0).abs() <= 1e-6 && dx.abs() + dy.abs() < best.1.abs() + best.2.abs()) {
                    best = (score, *dx, *dy);
                }
            }
        }
        out.push((block, (best.1, best.2)));
    }
    out
}

struct Classified {
    marked: Vec<usize>,
    flag: &'static str,
    confidence: f64,
    note: Option<&'static str>,
}

fn classify(ratios: &[f64], p: &ReadParams) -> Classified {
    let marked: Vec<usize> = (0..ratios.len()).filter(|&i| ratios[i] >= p.filled_threshold).collect();
    let uncertain: Vec<usize> = (0..ratios.len()).filter(|&i| p.empty_threshold < ratios[i] && ratios[i] < p.filled_threshold).collect();
    let mut order: Vec<usize> = (0..ratios.len()).collect();
    order.sort_by(|&a, &b| ratios[b].partial_cmp(&ratios[a]).unwrap()); // stable, like sorted(reverse=True)
    let top = if ratios.is_empty() { 0.0 } else { ratios[order[0]] };
    let second = if ratios.len() > 1 { ratios[order[1]] } else { 0.0 };
    let span = (p.filled_threshold - p.empty_threshold).max(1e-6);
    let c = |marked, flag, confidence, note| Classified { marked, flag, confidence, note };
    if marked.is_empty() && uncertain.is_empty() {
        let conf = ((p.empty_threshold - top) / p.empty_threshold + 0.5).min(1.0);
        return c(vec![], "blank", round(conf.max(0.0), 3), None);
    }
    if marked.len() >= 2 {
        let weakest = marked.iter().map(|&i| ratios[i]).fold(f64::INFINITY, f64::min);
        if weakest < 0.75 * top {
            return c(vec![order[0]], "ambiguous", round(((top - weakest) / span / 2.0).min(0.5), 3), Some("uneven_multiple"));
        }
        let conf = round(((ratios[marked[1]] - p.empty_threshold) / span).min(1.0), 3);
        return c(marked, "multiple", conf, None);
    }
    if marked.len() == 1 && uncertain.is_empty() {
        let conf = ((top - p.filled_threshold) / span + 0.6).min(1.0) * ((top - second) / span).min(1.0);
        return c(marked, "ok", round(conf.min(1.0).max(0.0), 3), None);
    }
    if marked.len() == 1 && top - second >= p.dominance_margin {
        let conf = ((top - second) / (2.0 * p.dominance_margin)).min(1.0);
        return c(marked, "ok", round(conf, 3), Some("faint_mark_ignored"));
    }
    let m = if marked.is_empty() { vec![order[0]] } else { marked };
    c(m, "ambiguous", round(((top - p.filled_threshold).abs() / span).min(0.5), 3), None)
}

fn rounded(v: &[f64]) -> Value {
    json!(v.iter().map(|x| round(*x, 3)).collect::<Vec<_>>())
}

pub fn read_sheet(data: &[u8], layout: &Value, p: &ReadParams, page_index: usize) -> R<Value> {
    let mut gray = load_gray(data, page_index)?;
    let al = match align(&gray, layout, PX_PER_MM) {
        Ok(a) => a,
        Err(ReadError::Sheet { code, message, diagnostics })
            if ["markers_missing", "markers_inconsistent", "orientation_unknown", "alignment_failed"].contains(&code.as_str()) =>
        {
            // np.rot90(gray, k) for k = 1, 3, 2 (counter-clockwise quarter turns)
            let mut found = None;
            for code_rot in [core::ROTATE_90_COUNTERCLOCKWISE, core::ROTATE_90_CLOCKWISE, core::ROTATE_180] {
                let mut g2 = Mat::default();
                core::rotate(&gray, &mut g2, code_rot)?;
                match align(&g2, layout, PX_PER_MM) {
                    Ok(a) => {
                        gray = g2;
                        found = Some(a);
                        break;
                    }
                    Err(ReadError::Sheet { .. }) => continue,
                    Err(e) => return Err(e),
                }
            }
            found.ok_or(ReadError::Sheet { code, message, diagnostics })?
        }
        Err(e) => return Err(e),
    };
    let norm = normalise_illumination(&al.warped, PX_PER_MM)?;
    let inner = f(&layout["sampling"]["inner_radius_ratio"]);
    let offsets = refine_offsets(&norm, layout, PX_PER_MM);
    let off_of = |b: &str| offsets.iter().find(|(k, _)| k == b).map(|(_, v)| *v).unwrap_or((0.0, 0.0));

    let (mut cx, mut cy, mut rr) = (Vec::new(), Vec::new(), Vec::new());
    let mut push = |o: &Value, block: &str| {
        let (dx, dy) = off_of(block);
        cx.push(f(&o["cx"]) + dx);
        cy.push(f(&o["cy"]) + dy);
        rr.push(f(&o["r"]));
    };
    let answers_l = layout["answers"].as_array().unwrap();
    for q in answers_l {
        for o in q["options"].as_array().unwrap() {
            push(o, q["block"].as_str().unwrap());
        }
    }
    let id_fields = layout["id_fields"].as_array().unwrap();
    for fl in id_fields {
        for col in fl["columns"].as_array().unwrap() {
            for o in col["options"].as_array().unwrap() {
                push(o, fl["block"].as_str().unwrap());
            }
        }
    }
    let vf = layout.get("version_field").filter(|v| !v.is_null());
    if let Some(vf) = vf {
        for o in vf["options"].as_array().unwrap() {
            push(o, vf["block"].as_str().unwrap());
        }
    }
    let values = fill_ratios(&norm, &cx, &cy, &rr, inner, p.pixel_dark_level, PX_PER_MM);
    let local_error = offsets.iter().map(|(_, (x, y))| x.hypot(*y)).fold(0.0_f64, f64::max);

    let mut answers = Vec::new();
    let mut i = 0;
    for q in answers_l {
        let n = q["options"].as_array().unwrap().len();
        let ratios = &values[i..i + n];
        i += n;
        let c = classify(ratios, p);
        let labels: String = c.marked.iter().map(|&k| CANONICAL[k] as char).collect();
        let decided = c.flag == "ok" || c.flag == "multiple";
        let mut a = json!({
            "question": q["question"],
            "detected": if decided { labels.clone() } else { String::new() },
            "candidate": if c.flag == "ambiguous" { json!(labels) } else { Value::Null },
            "indices": if decided { json!(c.marked) } else { json!([]) },
            "flag": c.flag,
            "confidence": c.confidence,
            "ratios": rounded(ratios),
            "needs_review": c.flag == "ambiguous" || (c.flag == "ok" && c.confidence < p.review_confidence),
        });
        if let Some(n) = c.note {
            a["note"] = json!(n);
        }
        answers.push(a);
    }

    let mut ids = Map::new();
    for fl in id_fields {
        let (mut digits, mut flags, mut confs, mut ratios_all) = (String::new(), Vec::new(), Vec::new(), Vec::new());
        for col in fl["columns"].as_array().unwrap() {
            let opts = col["options"].as_array().unwrap();
            let ratios = &values[i..i + opts.len()];
            i += opts.len();
            let c = classify(ratios, p);
            ratios_all.push(rounded(ratios));
            flags.push(c.flag);
            confs.push(c.confidence);
            if c.flag == "ok" {
                digits.push_str(opts[c.marked[0]]["value"].as_str().unwrap());
            } else {
                digits.push('?');
            }
        }
        let value = digits;
        let complete = flags.iter().all(|fl| *fl == "ok");
        let trimmed = value.trim_end_matches('?');
        let stripped = if flags[trimmed.chars().count()..].iter().all(|fl| *fl == "blank") { trimmed.to_string() } else { value.clone() };
        let conf = if confs.is_empty() { 0.0 } else { confs.iter().cloned().fold(f64::INFINITY, f64::min) };
        ids.insert(
            fl["kind"].as_str().unwrap().into(),
            json!({
                "value": if stripped.contains('?') { value.clone() } else { stripped.clone() },
                "complete": complete || (!stripped.contains('?') && !stripped.is_empty()),
                "flags": flags,
                "confidence": round(conf, 3),
                "ratios": ratios_all,
            }),
        );
    }

    let version = match vf {
        Some(vf) => {
            let opts = vf["options"].as_array().unwrap();
            let ratios = &values[i..i + opts.len()];
            let c = classify(ratios, p);
            json!({
                "value": if c.flag == "ok" { opts[c.marked[0]]["value"].clone() } else { json!("") },
                "flag": c.flag, "confidence": c.confidence, "ratios": rounded(ratios),
            })
        }
        None => Value::Null,
    };

    let qr_info = decode_qr(&al.warped, layout, PX_PER_MM, Some(&gray), Some(&al.homography))?;
    let mut warnings = Vec::new();
    if local_error > p.max_alignment_error_mm - 1e-6 {
        warnings.push(json!({"code": "alignment_poor", "message": format!("Bubble grid is offset {local_error:.2} mm from the registration markers")}));
    }
    let has_qr = layout.get("qr").map_or(false, |q| !q.is_null());
    match &qr_info {
        Value::Null if has_qr => warnings.push(json!({"code": "qr_unreadable", "message": "QR code could not be decoded"})),
        Value::Object(o) if o.get("layout_id") != Some(&layout["layout_id"]) => {
            let named = o.get("layout_id").and_then(|v| v.as_str()).unwrap_or("None");
            warnings.push(json!({"code": "layout_mismatch", "message": format!("QR names layout {named}, not {}", layout["layout_id"].as_str().unwrap())}))
        }
        _ => {}
    }

    let needs_review = answers.iter().any(|a| a["needs_review"] == json!(true))
        || !warnings.is_empty()
        || ids.values().any(|v| v["complete"] == json!(false));
    let mut block_offsets = Map::new();
    for (k, (x, y)) in &offsets {
        block_offsets.insert(k.clone(), json!([round(*x, 3), round(*y, 3)]));
    }
    Ok(json!({
        "layout_id": layout["layout_id"],
        "rotation": al.rotation,
        "alignment_error_mm": round(local_error, 3),
        "block_offsets_mm": block_offsets,
        "skew_residual_mm": al.residual_mm,
        "markers": al.markers,
        "qr": qr_info,
        "answers": answers,
        "ids": ids,
        "version": version,
        "warnings": warnings,
        "needs_review": needs_review,
        "params": p.to_json(),
    }))
}

// ------------------------------------------------------------------ QR
fn parse_qr_payload(text: &str) -> Option<Value> {
    let parts: Vec<&str> = text.trim().split('|').collect();
    if parts.len() != 4 || parts[0] != "UOMR" || parts[1] != "1" {
        return None;
    }
    let serial: i64 = parts[3].trim().parse().ok()?;
    Some(json!({"layout_id": parts[2], "serial": serial}))
}

pub fn decode_qr(warped: &Mat, layout: &Value, ppm: f64, gray: Option<&Mat>, homography: Option<&[[f64; 3]; 3]>) -> R<Value> {
    let q = match layout.get("qr") {
        Some(q) if !q.is_null() => q,
        _ => return Ok(Value::Null),
    };
    let (qx, qy, qs) = (f(&q["x"]), f(&q["y"]), f(&q["size"]));
    let m = 4.0;
    let x0 = ((qx - m) * ppm).max(0.0) as i32;
    let y0 = ((qy - m) * ppm).max(0.0) as i32;
    let x1 = ((qx + qs + m) * ppm) as i32;
    let y1 = ((qy + qs + m) * ppm) as i32;
    let crp = crop(warped, x0, y0, x1, y1)?;

    let mut imgs: Vec<Mat> = Vec::new();
    imgs.push(crp.try_clone()?);
    imgs.push(resize_f(&crp, 2.0, imgproc::INTER_CUBIC)?);
    let mut bw = Mat::default();
    imgproc::threshold(&gaussian(&crp, 3)?, &mut bw, 0.0, 255.0, imgproc::THRESH_BINARY + imgproc::THRESH_OTSU)?;
    imgs.push(resize_f(&bw, 2.0, imgproc::INTER_NEAREST)?);
    if let (Some(gray), Some(h)) = (gray, homography) {
        let hi = 20.0;
        let scale = [[hi / ppm, 0.0, -(qx - m) * hi], [0.0, hi / ppm, -(qy - m) * hi], [0.0, 0.0, 1.0]];
        let size = ((qs + 2.0 * m) * hi) as i32;
        let re = warp(gray, &mat3(&matmul3(&scale, h))?, size, size, imgproc::INTER_CUBIC)?;
        let mut rb = Mat::default();
        imgproc::threshold(&re, &mut rb, 0.0, 255.0, imgproc::THRESH_BINARY + imgproc::THRESH_OTSU)?;
        imgs.push(re);
        imgs.push(rb);
    }
    imgs.push(resize_f(&crp, 1.5, imgproc::INTER_LINEAR)?);

    // Same order as Python: the classic detector on every candidate, then the
    // ArUco-based one.
    let classic = objdetect::QRCodeDetector::default()?;
    let aruco = objdetect::QRCodeDetectorAruco::default()?;
    let try_one = |det: &dyn Fn(&Mat) -> opencv::Result<Vec<u8>>| -> Option<Value> {
        for img in &imgs {
            if let Ok(t) = det(img) {
                if !t.is_empty() {
                    let text = String::from_utf8_lossy(&t).to_string();
                    return Some(parse_qr_payload(&text).unwrap_or_else(|| json!({"raw": text})));
                }
            }
        }
        None
    };
    let d1 = |img: &Mat| {
        let (mut pts, mut straight) = (Mat::default(), Mat::default());
        classic.detect_and_decode(img, &mut pts, &mut straight)
    };
    if let Some(v) = try_one(&d1) {
        return Ok(v);
    }
    let d2 = |img: &Mat| {
        let (mut pts, mut straight) = (Mat::default(), Mat::default());
        aruco.detect_and_decode(img, &mut pts, &mut straight)
    };
    Ok(try_one(&d2).unwrap_or(Value::Null))
}
