#include "uniomr/omr.hpp"

#include <opencv2/calib3d.hpp>
#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>

#include <algorithm>
#include <cmath>
#include <map>
#include <array>
#include <climits>
#include <numeric>

namespace uniomr {

using nlohmann::json;

namespace {

constexpr const char* kCanonical = "ABCDE";
constexpr double kCornerWindow = 0.36;
constexpr double kPi = 3.14159265358979323846;

int rnd(double v) { return static_cast<int>(std::nearbyint(v)); }  // round-half-even like numpy
double round_to(double v, int digits) {
    const double m = std::pow(10.0, digits);
    return std::nearbyint(v * m) / m;
}

std::string value_string(const json& v) {
    if (v.is_string()) return v.get<std::string>();
    if (v.is_null()) return "";
    return v.dump();
}

std::vector<Option> parse_options(const json& arr, bool with_value) {
    std::vector<Option> out;
    for (const auto& o : arr) {
        Option op;
        op.index = o.value("index", static_cast<int>(out.size()));
        if (with_value && o.contains("value")) op.value = value_string(o["value"]);
        op.cx = o.at("cx").get<double>();
        op.cy = o.at("cy").get<double>();
        op.r = o.at("r").get<double>();
        out.push_back(std::move(op));
    }
    return out;
}

// ------------------------------------------------------------ background
// Divide by a smooth background estimate so paper is ~255 everywhere.
cv::Mat flatten_background(const cv::Mat& gray, int kernel_px) {
    const int f = std::max(1, kernel_px / 24);
    cv::Mat small;
    cv::resize(gray, small, cv::Size(std::max(1, gray.cols / f), std::max(1, gray.rows / f)), 0, 0, cv::INTER_AREA);
    const int k = std::max(3, (kernel_px / f) | 1);
    cv::Mat bg;
    cv::morphologyEx(small, bg, cv::MORPH_CLOSE, cv::getStructuringElement(cv::MORPH_RECT, {k, k}));
    cv::GaussianBlur(bg, bg, {k, k}, 0);
    cv::resize(bg, bg, gray.size(), 0, 0, cv::INTER_LINEAR);
    cv::max(bg, 1, bg);
    cv::Mat norm;
    cv::divide(gray, bg, norm, 255.0, CV_32F);
    cv::Mat out(gray.size(), CV_8U);
    for (int y = 0; y < norm.rows; ++y) {
        const float* s = norm.ptr<float>(y);
        uchar* d = out.ptr<uchar>(y);
        for (int x = 0; x < norm.cols; ++x) d[x] = static_cast<uchar>(std::min(s[x], 255.0f));  // truncates, as numpy astype
    }
    return out;
}

// ------------------------------------------------------------ markers
struct Marker { double cx, cy, side, fill; };

void marker_blobs(const cv::Mat& binary, int x0, int y0, double exp_side, std::vector<Marker>& cands) {
    std::vector<std::vector<cv::Point>> contours;
    cv::findContours(binary, contours, cv::RETR_EXTERNAL, cv::CHAIN_APPROX_SIMPLE);
    for (const auto& c : contours) {
        const double area = cv::contourArea(c);
        if (area < std::pow(exp_side * 0.45, 2) || area > std::pow(exp_side * 2.0, 2)) continue;
        const cv::RotatedRect rr = cv::minAreaRect(c);
        const double rw = rr.size.width, rh = rr.size.height;
        if (rw <= 0 || rh <= 0 || !(0.75 <= rw / rh && rw / rh <= 1.33)) continue;
        std::vector<cv::Point> hull;
        cv::convexHull(c, hull);
        if (area / std::max(cv::contourArea(hull), 1.0) < 0.9 || area / (rw * rh) < 0.85) continue;
        const double side = (rw + rh) / 2;
        const cv::Rect b = cv::boundingRect(c);
        cv::Mat mask = cv::Mat::zeros(b.height, b.width, CV_8U);
        cv::drawContours(mask, std::vector<std::vector<cv::Point>>{c}, -1, 255, cv::FILLED, cv::LINE_8, cv::noArray(), INT_MAX, cv::Point(-b.x, -b.y));
        cv::Mat inside;
        cv::bitwise_and(binary(b), mask, inside);
        const double total = std::max(1, cv::countNonZero(mask));
        cands.push_back({rr.center.x + x0, rr.center.y + y0, side, cv::countNonZero(inside) / total});
    }
}

std::vector<Marker> find_marker_candidates(const cv::Mat& gray, const Layout& layout, double& ppm_out) {
    const int h = gray.rows, w = gray.cols;
    const double ppm = std::max(w, h) / std::max(layout.page_w, layout.page_h);
    ppm_out = ppm;
    const double exp_side = layout.fiducial_size * ppm;
    const int fx = static_cast<int>(std::ceil(w * kCornerWindow)), fy = static_cast<int>(std::ceil(h * kCornerWindow));
    std::vector<std::tuple<int, int, cv::Mat>> windows;
    if (2 * fx >= w || 2 * fy >= h) {
        windows.emplace_back(0, 0, gray);
    } else {
        for (int y0 : {0, h - fy})
            for (int x0 : {0, w - fx}) windows.emplace_back(x0, y0, gray(cv::Rect(x0, y0, fx, fy)));
    }
    std::vector<cv::Mat> blurs;
    size_t total = 0;
    for (auto& [x0, y0, win] : windows) {
        (void)x0; (void)y0;
        cv::Mat b = flatten_background(win, static_cast<int>(ppm * layout.fiducial_size * 2.2));
        cv::GaussianBlur(b, b, {5, 5}, 0);
        total += b.total();
        blurs.push_back(std::move(b));
    }
    // One Otsu threshold for all windows together.
    cv::Mat joined(1, static_cast<int>(total), CV_8U);
    size_t at = 0;
    for (const auto& b : blurs)
        for (int y = 0; y < b.rows; ++y) {
            std::copy(b.ptr<uchar>(y), b.ptr<uchar>(y) + b.cols, joined.ptr<uchar>(0) + at);
            at += b.cols;
        }
    cv::Mat scratch;
    const double thr = cv::threshold(joined, scratch, 0, 255, cv::THRESH_BINARY_INV | cv::THRESH_OTSU);
    std::vector<Marker> cands;
    for (size_t i = 0; i < windows.size(); ++i) {
        cv::Mat binary;
        cv::threshold(blurs[i], binary, thr, 255, cv::THRESH_BINARY_INV);
        marker_blobs(binary, std::get<0>(windows[i]), std::get<1>(windows[i]), exp_side, cands);
    }
    return cands;
}

std::vector<Marker> find_markers(const cv::Mat& gray, const Layout& layout, int& rotation) {
    double ppm = 0;
    const auto cands = find_marker_candidates(gray, layout, ppm);
    const double w = gray.cols, h = gray.rows;
    const std::array<std::pair<const char*, cv::Point2d>, 4> corners{{{"TL", {0, 0}}, {"TR", {w, 0}}, {"BR", {w, h}}, {"BL", {0, h}}}};
    std::array<const Marker*, 4> picked{};
    std::string missing;
    for (size_t i = 0; i < 4; ++i) {
        double best = 0;
        for (const auto& m : cands) {
            if (std::abs(m.cx - corners[i].second.x) > 0.30 * w || std::abs(m.cy - corners[i].second.y) > 0.30 * h) continue;
            const double d = std::pow(m.cx - corners[i].second.x, 2) + std::pow(m.cy - corners[i].second.y, 2);
            if (!picked[i] || d < best) { best = d; picked[i] = &m; }
        }
        if (!picked[i]) missing += (missing.empty() ? "" : ", ") + std::string(corners[i].first);
    }
    if (!missing.empty()) throw SheetReadError("markers_missing", "Registration marker(s) not found at image corner(s): " + missing);
    double smin = 1e18, smax = 0;
    for (auto* m : picked) { smin = std::min(smin, m->side); smax = std::max(smax, m->side); }
    if (smax / smin > 1.5) throw SheetReadError("markers_inconsistent", "Registration markers have inconsistent sizes");
    size_t lo = 0;
    for (size_t i = 1; i < 4; ++i)
        if (picked[i]->fill < picked[lo]->fill) lo = i;
    std::vector<double> others;
    for (size_t i = 0; i < 4; ++i)
        if (i != lo) others.push_back(picked[i]->fill);
    std::sort(others.begin(), others.end());
    if (others[0] - picked[lo]->fill < 0.10) throw SheetReadError("orientation_unknown", "Could not identify the top-left (bullseye) marker");
    std::vector<Marker> ordered;
    for (size_t k = 0; k < 4; ++k) ordered.push_back(*picked[(lo + k) % 4]);
    rotation = static_cast<int>(lo) * 90;
    return ordered;
}

struct Aligned { cv::Mat warped; int rotation; double residual_mm; };

Aligned align(const cv::Mat& gray, const Layout& layout) {
    int rotation = 0;
    const auto markers = find_markers(gray, layout, rotation);
    std::vector<cv::Point2f> src, dst;
    for (size_t i = 0; i < 4; ++i) {
        src.emplace_back(static_cast<float>(markers[i].cx), static_cast<float>(markers[i].cy));
        dst.emplace_back(static_cast<float>(layout.markers[i].cx * kPxPerMm), static_cast<float>(layout.markers[i].cy * kPxPerMm));
    }
    const cv::Mat Hm = cv::getPerspectiveTransform(src, dst);
    cv::Mat warped;
    cv::warpPerspective(gray, warped, Hm, {rnd(layout.page_w * kPxPerMm), rnd(layout.page_h * kPxPerMm)}, cv::INTER_LINEAR, cv::BORDER_CONSTANT, cv::Scalar(255));
    double residual = INFINITY;
    const cv::Mat A = cv::estimateAffine2D(src, dst, cv::noArray(), cv::LMEDS);
    if (!A.empty()) {
        residual = 0;
        for (size_t i = 0; i < 4; ++i) {
            const double px = A.at<double>(0, 0) * src[i].x + A.at<double>(0, 1) * src[i].y + A.at<double>(0, 2);
            const double py = A.at<double>(1, 0) * src[i].x + A.at<double>(1, 1) * src[i].y + A.at<double>(1, 2);
            residual = std::max(residual, std::hypot(px - dst[i].x, py - dst[i].y) / kPxPerMm);
        }
    }
    return {warped, rotation, round_to(residual, 3)};
}

// ------------------------------------------------------------ sampling
struct Disk { std::vector<int> dy, dx; };

const Disk& disk_for(double radius_px) {
    thread_local std::map<double, Disk> cache;  // per thread: pages are read in parallel
    const double key = round_to(radius_px, 2);
    auto it = cache.find(key);
    if (it != cache.end()) return it->second;
    const double r = std::max(1.0, key);
    const int ri = static_cast<int>(std::ceil(r));
    Disk d;
    for (int y = -ri; y <= ri; ++y)
        for (int x = -ri; x <= ri; ++x)
            if (x * x + y * y <= r * r) { d.dy.push_back(y); d.dx.push_back(x); }
    return cache.emplace(key, std::move(d)).first->second;
}

double fill_ratio(const cv::Mat& norm, double cx_mm, double cy_mm, double r_mm, double inner, int dark_level) {
    const Disk& d = disk_for(r_mm * inner * kPxPerMm);
    const int cy = rnd(cy_mm * kPxPerMm), cx = rnd(cx_mm * kPxPerMm);
    int dark = 0;
    for (size_t i = 0; i < d.dy.size(); ++i) {
        const int y = std::clamp(cy + d.dy[i], 0, norm.rows - 1);
        const int x = std::clamp(cx + d.dx[i], 0, norm.cols - 1);
        if (norm.at<uchar>(y, x) < dark_level) ++dark;
    }
    return static_cast<double>(dark) / static_cast<double>(d.dy.size());
}

using Offsets = std::pair<double, double>;  // dx, dy in mm

// Per-block residual offset after the global transform (outline search).
std::vector<std::pair<std::string, Offsets>> refine_offsets(const cv::Mat& norm, const Layout& layout) {
    struct P { float x, y, r; };
    std::vector<std::string> order;
    std::map<std::string, std::vector<P>> groups;
    auto add = [&](const std::string& block, const Option& o) {
        if (!groups.count(block)) order.push_back(block);
        groups[block].push_back({static_cast<float>(o.cx), static_cast<float>(o.cy), static_cast<float>(o.r)});
    };
    for (const auto& q : layout.answers) for (const auto& o : q.options) add(q.block, o);
    for (const auto& f : layout.id_fields) for (const auto& c : f.columns) for (const auto& o : c.options) add(f.block, o);

    constexpr int kAng = 24;
    std::array<double, kAng> cs{}, sn{};
    for (int i = 0; i < kAng; ++i) { cs[i] = std::cos(2 * kPi * i / kAng); sn[i] = std::sin(2 * kPi * i / kAng); }
    const double search = 1.5, step = 0.25;
    std::vector<double> shifts;
    for (int i = 0; -search + i * step <= search + 1e-9; ++i) shifts.push_back(-search + i * step);
    const int H = norm.rows, W = norm.cols;

    std::vector<std::pair<std::string, Offsets>> out;
    for (const auto& block : order) {
        const auto& all = groups[block];
        const size_t stride = all.size() > 400 ? static_cast<size_t>(std::ceil(all.size() / 400.0)) : 1;
        std::vector<double> rx, ry;
        for (size_t i = 0; i < all.size(); i += stride)
            for (int a = 0; a < kAng; ++a) {
                rx.push_back(all[i].x + all[i].r * cs[a]);
                ry.push_back(all[i].y + all[i].r * sn[a]);
            }
        const size_t n = rx.size();
        std::vector<std::vector<int>> xi(shifts.size(), std::vector<int>(n)), yi(shifts.size(), std::vector<int>(n));
        for (size_t s = 0; s < shifts.size(); ++s)
            for (size_t i = 0; i < n; ++i) {
                yi[s][i] = std::clamp(rnd((ry[i] + shifts[s]) * kPxPerMm), 0, H - 1);
                xi[s][i] = std::clamp(rnd((rx[i] + shifts[s]) * kPxPerMm), 0, W - 1);
            }
        double best_score = -1.0, bdx = 0, bdy = 0;
        for (size_t a = 0; a < shifts.size(); ++a)       // dy
            for (size_t b = 0; b < shifts.size(); ++b) {  // dx
                long long sum = 0;
                for (size_t i = 0; i < n; ++i) sum += 255 - norm.at<uchar>(yi[a][i], xi[b][i]);
                const double score = static_cast<double>(static_cast<float>(sum) / static_cast<float>(n));
                if (score > best_score + 1e-6 || (std::abs(score - best_score) <= 1e-6 && std::abs(shifts[b]) + std::abs(shifts[a]) < std::abs(bdx) + std::abs(bdy))) {
                    best_score = score; bdx = shifts[b]; bdy = shifts[a];
                }
            }
        out.push_back({block, {bdx, bdy}});
    }
    return out;
}

struct Class { std::vector<int> marked; std::string flag; double confidence; std::string note; };

Class classify(const std::vector<double>& ratios, const ReadParams& p) {
    std::vector<int> marked, uncertain;
    for (size_t i = 0; i < ratios.size(); ++i) {
        if (ratios[i] >= p.filled_threshold) marked.push_back(static_cast<int>(i));
        if (p.empty_threshold < ratios[i] && ratios[i] < p.filled_threshold) uncertain.push_back(static_cast<int>(i));
    }
    std::vector<int> order(ratios.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return ratios[a] > ratios[b]; });
    const double top = ratios.empty() ? 0.0 : ratios[order[0]];
    const double second = ratios.size() > 1 ? ratios[order[1]] : 0.0;
    const double span = std::max(p.filled_threshold - p.empty_threshold, 1e-6);
    if (marked.empty() && uncertain.empty()) {
        const double conf = std::min(1.0, (p.empty_threshold - top) / p.empty_threshold + 0.5);
        return {{}, "blank", round_to(std::max(0.0, conf), 3), ""};
    }
    if (marked.size() >= 2) {
        double weakest = 1e18;
        for (int i : marked) weakest = std::min(weakest, ratios[i]);
        if (weakest < 0.75 * top)
            return {{order[0]}, "ambiguous", round_to(std::min(0.5, (top - weakest) / span / 2), 3), "uneven_multiple"};
        return {marked, "multiple", round_to(std::min(1.0, (ratios[marked[1]] - p.empty_threshold) / span), 3), ""};
    }
    if (marked.size() == 1 && uncertain.empty()) {
        const double conf = std::min(1.0, (top - p.filled_threshold) / span + 0.6) * std::min(1.0, (top - second) / span);
        return {marked, "ok", round_to(std::max(0.0, std::min(1.0, conf)), 3), ""};
    }
    if (marked.size() == 1 && top - second >= p.dominance_margin)
        return {marked, "ok", round_to(std::min(1.0, (top - second) / (2 * p.dominance_margin)), 3), "faint_mark_ignored"};
    std::vector<int> m = marked.empty() ? std::vector<int>{order[0]} : marked;
    return {m, "ambiguous", round_to(std::min(0.5, std::abs(top - p.filled_threshold) / span), 3), ""};
}

}  // namespace

// ------------------------------------------------------------ public API
ReadParams ReadParams::from_json(const json& j) {
    ReadParams p;
    if (!j.is_object()) return p;
    p.filled_threshold = j.value("filled_threshold", p.filled_threshold);
    p.empty_threshold = j.value("empty_threshold", p.empty_threshold);
    p.pixel_dark_level = j.value("pixel_dark_level", p.pixel_dark_level);
    p.dominance_margin = j.value("dominance_margin", p.dominance_margin);
    p.review_confidence = j.value("review_confidence", p.review_confidence);
    p.max_alignment_error_mm = j.value("max_alignment_error_mm", p.max_alignment_error_mm);
    p.unclear_policy = j.value("unclear_policy", p.unclear_policy);
    return p;
}

json ReadParams::to_json() const {
    return {{"filled_threshold", filled_threshold}, {"empty_threshold", empty_threshold}, {"pixel_dark_level", pixel_dark_level},
            {"dominance_margin", dominance_margin}, {"review_confidence", review_confidence},
            {"max_alignment_error_mm", max_alignment_error_mm}, {"unclear_policy", unclear_policy}};
}

Layout Layout::from_json(const json& j) {
    Layout l;
    l.layout_id = j.value("layout_id", "");
    l.page_w = j.at("page").at("width").get<double>();
    l.page_h = j.at("page").at("height").get<double>();
    l.fiducial_size = j.at("fiducials").at("size").get<double>();
    for (const auto& m : j.at("fiducials").at("markers")) l.markers.push_back({value_string(m.at("id")), m.at("cx").get<double>(), m.at("cy").get<double>()});
    if (l.markers.size() != 4) throw SheetReadError("bad_layout", "layout needs exactly 4 registration markers");
    l.inner_radius_ratio = j.at("sampling").at("inner_radius_ratio").get<double>();
    l.has_qr = j.contains("qr") && !j["qr"].is_null();
    if (j.contains("registration") && j["registration"].is_object() && j["registration"].value("mode", "") == "reference")
        throw SheetReadError("unsupported_layout", "reference-mode (imported) sheets are not supported by the native reader yet");
    for (const auto& a : j.at("answers")) {
        AnswerBlock b;
        b.question = a.at("question").get<int>();
        b.block = a.value("block", "");
        b.options = parse_options(a.at("options"), false);
        l.answers.push_back(std::move(b));
    }
    for (const auto& f : j.value("id_fields", json::array())) {
        IdField fld;
        fld.kind = f.value("kind", "");
        fld.block = f.value("block", "");
        for (const auto& c : f.at("columns")) fld.columns.push_back({c.value("position", 0), parse_options(c.at("options"), true)});
        l.id_fields.push_back(std::move(fld));
    }
    if (j.contains("version_field") && j["version_field"].is_object()) {
        VersionField v;
        v.block = j["version_field"].value("block", "");
        v.options = parse_options(j["version_field"].at("options"), true);
        l.version_field = std::move(v);
    }
    return l;
}

cv::Mat load_gray(const std::vector<unsigned char>& bytes, int page_index) {
    if (bytes.size() >= 5 && std::string(bytes.begin(), bytes.begin() + 5) == "%PDF-")
        throw SheetReadError("bad_image", "PDF input is not supported by the native reader yet");
    if (page_index > 0) {
#if CV_VERSION_MAJOR > 4 || (CV_VERSION_MAJOR == 4 && CV_VERSION_MINOR >= 7)
        std::vector<cv::Mat> pages;
        if (!cv::imdecodemulti(bytes, cv::IMREAD_GRAYSCALE, pages) || page_index >= static_cast<int>(pages.size()))
            throw SheetReadError("bad_image", "Page " + std::to_string(page_index + 1) + " not found in image file");
        return pages[page_index];
#else
        throw SheetReadError("bad_image", "multi-page images need OpenCV >= 4.7");
#endif
    }
    cv::Mat img = cv::imdecode(bytes, cv::IMREAD_GRAYSCALE);
    if (img.empty()) throw SheetReadError("bad_image", "File is not a readable image");
    return img;
}

SheetResult read_sheet(const cv::Mat& input, const Layout& layout, const ReadParams& p) {
    cv::Mat gray = input;
    Aligned al;
    try {
        al = align(gray, layout);
    } catch (const SheetReadError& first) {
        static const char* retry[] = {"markers_missing", "markers_inconsistent", "orientation_unknown", "alignment_failed"};
        if (std::find(std::begin(retry), std::end(retry), first.code()) == std::end(retry)) throw;
        bool ok = false;
        for (int k : {1, 3, 2}) {  // np.rot90(k): counter-clockwise quarter turns
            cv::Mat g2;
            cv::rotate(input, g2, k == 1 ? cv::ROTATE_90_COUNTERCLOCKWISE : k == 3 ? cv::ROTATE_90_CLOCKWISE : cv::ROTATE_180);
            try {
                al = align(g2, layout);
                gray = g2;
                ok = true;
                break;
            } catch (const SheetReadError&) {}
        }
        if (!ok) throw first;
    }
    const cv::Mat norm = flatten_background(al.warped, static_cast<int>(kPxPerMm * 12));
    const auto offsets = refine_offsets(norm, layout);
    std::map<std::string, Offsets> off;
    double local_error = 0;
    for (const auto& [block, o] : offsets) { off[block] = o; local_error = std::max(local_error, std::hypot(o.first, o.second)); }
    auto ratio_of = [&](const Option& o, const std::string& block) {
        const auto it = off.find(block);
        const double dx = it == off.end() ? 0 : it->second.first, dy = it == off.end() ? 0 : it->second.second;
        return fill_ratio(norm, o.cx + dx, o.cy + dy, o.r, layout.inner_radius_ratio, p.pixel_dark_level);
    };
    auto row = [&](const std::vector<Option>& opts, const std::string& block) {
        std::vector<double> v;
        for (const auto& o : opts) v.push_back(ratio_of(o, block));
        return v;
    };

    SheetResult res;
    res.layout_id = layout.layout_id;
    res.rotation = al.rotation;
    res.alignment_error_mm = round_to(local_error, 3);
    res.skew_residual_mm = al.residual_mm;
    for (const auto& q : layout.answers) {
        const auto ratios = row(q.options, q.block);
        const Class c = classify(ratios, p);
        std::string letters;
        for (int i : c.marked) letters += kCanonical[std::clamp(i, 0, 4)];
        AnswerResult a;
        a.question = q.question;
        const bool decided = c.flag == "ok" || c.flag == "multiple";
        a.detected = decided ? letters : "";
        if (c.flag == "ambiguous") a.candidate = letters;
        if (decided) a.indices = c.marked;
        a.flag = c.flag;
        a.confidence = c.confidence;
        for (double r : ratios) a.ratios.push_back(round_to(r, 3));
        a.needs_review = c.flag == "ambiguous" || (c.flag == "ok" && c.confidence < p.review_confidence);
        a.note = c.note;
        res.answers.push_back(std::move(a));
    }
    for (const auto& f : layout.id_fields) {
        std::string digits;
        std::vector<std::string> flags;
        double minconf = 1e18;
        for (const auto& col : f.columns) {
            const Class c = classify(row(col.options, f.block), p);
            flags.push_back(c.flag);
            minconf = std::min(minconf, c.confidence);
            digits += c.flag == "ok" ? col.options[c.marked[0]].value : "?";
        }
        bool complete = true;
        for (const auto& fl : flags) complete = complete && fl == "ok";
        std::string rstrip = digits;
        while (!rstrip.empty() && rstrip.back() == '?') rstrip.pop_back();
        bool tail_blank = true;
        for (size_t i = rstrip.size(); i < flags.size(); ++i) tail_blank = tail_blank && flags[i] == "blank";
        const std::string stripped = tail_blank ? rstrip : digits;
        IdResult r;
        r.kind = f.kind;
        r.value = stripped.find('?') == std::string::npos ? stripped : digits;
        r.complete = complete || (stripped.find('?') == std::string::npos && !stripped.empty());
        r.flags = flags;
        r.confidence = round_to(f.columns.empty() ? 0.0 : minconf, 3);
        res.ids.push_back(std::move(r));
    }
    if (layout.version_field) {
        const Class c = classify(row(layout.version_field->options, layout.version_field->block), p);
        res.version = VersionResult{c.flag == "ok" ? layout.version_field->options[c.marked[0]].value : "", c.flag, c.confidence};
    }
    if (local_error > p.max_alignment_error_mm - 1e-6) res.warnings.push_back("alignment_poor");
    res.needs_review = !res.warnings.empty();
    for (const auto& a : res.answers) res.needs_review = res.needs_review || a.needs_review;
    for (const auto& i : res.ids) res.needs_review = res.needs_review || !i.complete;
    return res;
}

json SheetResult::to_json() const {
    json j;
    j["layout_id"] = layout_id;
    j["rotation"] = rotation;
    j["alignment_error_mm"] = alignment_error_mm;
    j["skew_residual_mm"] = skew_residual_mm;
    j["answers"] = json::array();
    for (const auto& a : answers) {
        json x{{"question", a.question}, {"detected", a.detected}, {"candidate", a.candidate ? json(*a.candidate) : json(nullptr)},
               {"indices", a.indices}, {"flag", a.flag}, {"confidence", a.confidence}, {"ratios", a.ratios}, {"needs_review", a.needs_review}};
        if (!a.note.empty()) x["note"] = a.note;
        j["answers"].push_back(std::move(x));
    }
    j["ids"] = json::object();
    for (const auto& i : ids) j["ids"][i.kind] = {{"value", i.value}, {"complete", i.complete}, {"flags", i.flags}, {"confidence", i.confidence}};
    j["version"] = version ? json{{"value", version->value}, {"flag", version->flag}, {"confidence", version->confidence}} : json(nullptr);
    j["warnings"] = warnings;
    j["needs_review"] = needs_review;
    return j;
}

}  // namespace uniomr
