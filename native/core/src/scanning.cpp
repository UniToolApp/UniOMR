#include "uniomr/services.hpp"

#include <opencv2/core.hpp>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <fstream>
#include <iterator>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <thread>

namespace uniomr {
using nlohmann::json;

namespace {
const char* kParamsKey = "omr.params";
std::string str(const json& v) { return v.is_string() ? v.get<std::string>() : ""; }
double num(const json& v, double d = 0) { return v.is_number() ? v.get<double>() : d; }
std::string place(size_t n) { std::string s; for (size_t i = 0; i < n; ++i) s += i ? ",?" : "?"; return s; }
std::string lower_ext(const std::filesystem::path& p) { std::string e = p.extension().string(); for (auto& c : e) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return e; }

std::string lstrip_zeros(const std::string& s) { const auto i = s.find_first_not_of('0'); return i == std::string::npos ? "" : s.substr(i); }

// Pages of a classic TIFF from its directory chain; 0 when not understood.
int tiff_pages(const std::string& d) {
    if (d.size() < 8 || (d.compare(0, 2, "II") != 0 && d.compare(0, 2, "MM") != 0)) return 0;
    const bool le = d[0] == 'I';
    auto u16 = [&](size_t o) { return le ? (uint8_t(d[o]) | (uint8_t(d[o + 1]) << 8)) : ((uint8_t(d[o]) << 8) | uint8_t(d[o + 1])); };
    auto u32 = [&](size_t o) { return le ? (uint32_t(uint8_t(d[o])) | (uint32_t(uint8_t(d[o + 1])) << 8) | (uint32_t(uint8_t(d[o + 2])) << 16) | (uint32_t(uint8_t(d[o + 3])) << 24))
                                        : ((uint32_t(uint8_t(d[o])) << 24) | (uint32_t(uint8_t(d[o + 1])) << 16) | (uint32_t(uint8_t(d[o + 2])) << 8) | uint8_t(d[o + 3])); };
    if (u16(2) != 42) return 0;
    uint32_t off = u32(4);
    int n = 0;
    std::set<uint32_t> seen;
    while (off && !seen.count(off) && n < 10000) {
        if (off + 2 > d.size()) return 0;
        seen.insert(off);
        const size_t nxt = off + 2 + 12ull * u16(off);
        if (nxt + 4 > d.size()) return 0;
        ++n;
        off = u32(nxt);
    }
    return n;
}
}  // namespace

// ---------------------------------------------------------------- groups
std::string stage_group(const std::string& stage) {
    std::string s;
    for (size_t i = 0; i < stage.size(); ++i) {  // Arabic-Indic digits -> ASCII
        const unsigned char c = static_cast<unsigned char>(stage[i]);
        if (c == 0xD9 && i + 1 < stage.size() && static_cast<unsigned char>(stage[i + 1]) >= 0xA0 && static_cast<unsigned char>(stage[i + 1]) <= 0xA9) {
            s += static_cast<char>('0' + (static_cast<unsigned char>(stage[i + 1]) - 0xA0));
            ++i;
        } else s += static_cast<char>(std::tolower(c));
    }
    const auto st = s.find_first_not_of(" \t\r\n");
    if (st == std::string::npos) return "";
    for (char c : s) if (c >= '1' && c <= '9') return std::string(1, c);
    static const std::vector<std::pair<std::string, std::vector<std::string>>> ord = {
        {"1", {"اول", "أول", "الاولى", "الأولى", "اولى", "أولى", "first"}}, {"2", {"ثاني", "الثانية", "ثانية", "second"}},
        {"3", {"ثالث", "الثالثة", "ثالثة", "third"}}, {"4", {"رابع", "الرابعة", "رابعة", "fourth"}}};
    for (const auto& [g, words] : ord)
        for (const auto& w : words) if (s.find(w) != std::string::npos) return g;
    return "";
}

void Services::assign_stage_groups(long long exam_id) {
    const json exam = exam_row(exam_id);
    const auto ids = group_ids(exam);
    for (const auto& r : db.all("SELECT p.id, p.flags_json, s.stage FROM scanned_papers p JOIN students s ON s.id = p.student_id WHERE p.exam_id = ?", {exam_id})) {
        const std::string g = stage_group(str(r["stage"]));
        if (std::find(ids.begin(), ids.end(), g) == ids.end()) continue;
        json flags = json::array();
        for (const auto& f : json::parse(str(r["flags_json"]).empty() ? "[]" : str(r["flags_json"]))) if (f != "version_missing") flags.push_back(f);
        db.execute("UPDATE scanned_papers SET exam_version = ?, flags_json = ? WHERE id = ?", {g, flags.dump(), r["id"]});
    }
}

// ---------------------------------------------------------------- params
ReadParams Services::read_params() {
    const json row = db.one("SELECT value FROM settings WHERE key = ?", {kParamsKey});
    return ReadParams::from_json(row.is_null() ? json::object() : json::parse(str(row["value"])));
}

json Services::omr_params_get() { return {{"params", read_params().to_json()}, {"defaults", ReadParams().to_json()}}; }

json Services::omr_params_set(const json& params) {
    const ReadParams p = ReadParams::from_json(params);
    if (!(0 < p.empty_threshold && p.empty_threshold < p.filled_threshold && p.filled_threshold < 1))
        throw ServiceError("validation", "Thresholds must satisfy 0 < empty < filled < 1");
    if (p.pixel_dark_level < 40 || p.pixel_dark_level > 230) throw ServiceError("validation", "Dark level must be between 40 and 230");
    if (p.unclear_policy != "ask" && p.unclear_policy != "wrong") throw ServiceError("validation", "Unclear-mark policy must be 'ask' or 'wrong'");
    db.execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", {kParamsKey, p.to_json().dump()});
    return omr_params_get();
}

// ---------------------------------------------------------------- import
json Services::scan_import(long long exam_id, const std::vector<std::string>& paths, const std::string& group_in, const std::function<void(size_t, size_t)>& progress) {
    const json exam = exam_row(exam_id);
    const auto ids = group_ids(exam);
    const json group = std::find(ids.begin(), ids.end(), group_in) != ids.end() ? json(group_in) : json(nullptr);
    if (scans_dir.empty()) throw ServiceError("config", "Scans folder is not configured");
    const auto folder = scans_dir / ("exam_" + std::to_string(exam_id));
    std::filesystem::create_directories(folder);
    json added = json::array(), duplicates = json::array(), errors = json::array();
    for (size_t fi = 0; fi < paths.size(); ++fi) {
        if (progress) progress(fi, paths.size());
        const auto src = path_from_utf8(paths[fi]);
        try {
            const std::string ext = lower_ext(src);
            static const std::set<std::string> ok = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".pdf"};
            if (!ok.count(ext)) throw ServiceError("bad_type", "Supported: PDF, PNG, JPG, TIFF, BMP");
            if (ext == ".pdf") throw ServiceError("bad_type", "PDF input is not supported by the native reader yet");
            std::ifstream in(src, std::ios::binary);
            if (!in) throw ServiceError("io", "Cannot read file: " + paths[fi]);
            std::string head(16, '\0');
            in.read(head.data(), 16);
            head.resize(static_cast<size_t>(in.gcount()));
            in.close();
            const std::string sha = sha256_file(src);
            const auto stored = folder / (sha.substr(0, 16) + ext);
            if (!std::filesystem::exists(stored)) std::filesystem::copy_file(src, stored);
            int pages = 1;
            if (ext == ".tif" || ext == ".tiff") {
                std::ifstream f(stored, std::ios::binary);
                const std::string data((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
                pages = std::max(1, tiff_pages(data));
            }
            const std::string name = clean_str(path_to_utf8(src.filename()), 200);
            for (int page = 0; page < pages; ++page) {
                const std::string page_sha = pages == 1 ? sha : sha256_hex(sha + ":" + std::to_string(page));
                const json dup = db.one("SELECT id FROM scanned_papers WHERE exam_id = ? AND image_sha256 = ?", {exam_id, page_sha});
                if (!dup.is_null()) { duplicates.push_back({{"file", name}, {"page", page + 1}, {"paper_id", dup["id"]}}); continue; }
                db.execute("INSERT INTO scanned_papers(exam_id, source_file, original_name, page_index, image_sha256, status, created_at, exam_version) VALUES (?,?,?,?,?,?,?,?)",
                           {exam_id, path_to_utf8(stored), name, page, page_sha, "pending", utcnow(), group});
                added.push_back(db.last_insert_id());
            }
        } catch (const ServiceError& e) {
            errors.push_back({{"file", paths[fi]}, {"error", e.what()}});
        }
    }
    if (progress) progress(paths.size(), paths.size());
    db.log("info", "scan", "Scans imported", {{"exam", exam_id}, {"added", added.size()}, {"duplicates", duplicates.size()}, {"errors", errors.size()}});
    return {{"added", added}, {"duplicates", duplicates}, {"errors", errors}};
}

// ---------------------------------------------------------------- recognise
Services::Outcome Services::recognize(const std::string& source_file, int page_index, const Layout& layout, const ReadParams& params) {
    Outcome o;
    try {
        std::ifstream f(path_from_utf8(source_file), std::ios::binary);
        if (!f) throw SheetReadError("bad_image", "Cannot open the stored scan");
        std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
        o.result = read_sheet(load_gray(bytes, page_index), layout, params);
        o.ok = true;
    } catch (const SheetReadError& e) {
        o.code = e.code();
        o.message = e.what();
    } catch (const std::exception& e) {  // recorded, never crashes the batch
        o.code = "internal";
        o.message = std::string("exception: ") + e.what();
    }
    return o;
}

json Services::scan_process(long long paper_id) {
    const json paper = db.one("SELECT * FROM scanned_papers WHERE id = ?", {paper_id});
    if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
    const json exam = exam_row(paper["exam_id"].get<long long>());
    const Layout layout = Layout::from_json(exam_layout(exam));
    return store_outcome(paper, exam, recognize(str(paper["source_file"]), static_cast<int>(num(paper["page_index"])), layout, read_params()));
}

json Services::scan_process_many(const std::vector<long long>& paper_ids, const std::function<void(size_t, size_t)>& progress) {
    struct Job { json paper, exam; std::shared_ptr<Layout> layout; };
    std::vector<Job> jobs;
    std::map<long long, std::pair<json, std::shared_ptr<Layout>>> per_exam;  // one layout per exam, not per paper
    for (auto pid : paper_ids) {
        const json paper = db.one("SELECT * FROM scanned_papers WHERE id = ?", {pid});
        if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
        const long long eid = paper["exam_id"].get<long long>();
        if (!per_exam.count(eid)) { const json e = exam_row(eid); per_exam[eid] = {e, std::make_shared<Layout>(Layout::from_json(exam_layout(e)))}; }
        jobs.push_back({paper, per_exam[eid].first, per_exam[eid].second});
    }
    const ReadParams params = read_params();
    const size_t n = jobs.size();
    std::vector<std::optional<Outcome>> outcomes(n);
    std::mutex mu;
    std::condition_variable cv;
    std::atomic<size_t> next{0};
    const size_t workers = std::max<size_t>(1, std::min<size_t>(n, std::thread::hardware_concurrency()));
    const int cv_threads = cv::getNumThreads();
    if (workers > 1) cv::setNumThreads(1);  // one OpenCV thread per worker: no oversubscription
    std::vector<std::thread> pool;
    for (size_t w = 0; w < workers; ++w)
        pool.emplace_back([&] {
            for (size_t i; (i = next.fetch_add(1)) < n;) {
                Outcome o = recognize(str(jobs[i].paper["source_file"]), static_cast<int>(num(jobs[i].paper["page_index"])), *jobs[i].layout, params);
                { std::lock_guard lk(mu); outcomes[i] = std::move(o); }
                cv.notify_all();
            }
        });
    json out = json::array();
    std::exception_ptr failure;
    for (size_t i = 0; i < n; ++i) {
        Outcome o;
        { std::unique_lock lk(mu); cv.wait(lk, [&] { return outcomes[i].has_value(); }); o = std::move(*outcomes[i]); }
        try { out.push_back(store_outcome(jobs[i].paper, jobs[i].exam, o)["paper"]); } catch (...) { if (!failure) failure = std::current_exception(); }
        if (progress) progress(i + 1, n);
    }
    for (auto& t : pool) t.join();
    cv::setNumThreads(cv_threads);
    if (failure) std::rethrow_exception(failure);
    return out;
}

json Services::match_student(const std::string& number, long long exam_id) {
    std::vector<std::string> cands = {number};
    const std::string stripped = lstrip_zeros(number).empty() ? "0" : lstrip_zeros(number);
    if (stripped != number) cands.push_back(stripped);
    json args = json::array({exam_id});
    for (const auto& c : cands) args.push_back(c);
    // This exam's own (temporary) list first, then everyone.
    json rows = db.all("SELECT s.* FROM students s JOIN exam_students e ON e.student_id = s.id AND e.exam_id = ? WHERE s.student_number IN (" + place(cands.size()) + ")", args);
    if (rows.empty()) {
        json a2 = json::array();
        for (const auto& c : cands) a2.push_back(c);
        rows = db.all("SELECT * FROM students WHERE student_number IN (" + place(cands.size()) + ")", a2);
    }
    if (rows.empty()) rows = db.all("SELECT * FROM students WHERE ltrim(student_number, '0') = ?", {lstrip_zeros(number)});
    if (rows.empty()) return nullptr;
    json s = rows[0];
    if (!db.scalar("SELECT 1 FROM exam_students WHERE exam_id = ? LIMIT 1", {exam_id}).is_null() &&
        db.scalar("SELECT 1 FROM exam_students WHERE exam_id = ? AND student_id = ?", {exam_id, s["id"]}).is_null())
        s["_not_enrolled"] = true;
    return s;
}

std::vector<std::string> Services::duplicate_flags(long long paper_id, long long exam_id, const json& serial, const json& student_id) {
    std::vector<std::string> flags;
    if (serial.is_number() && serial.get<long long>() != 0 &&
        !db.scalar("SELECT 1 FROM scanned_papers WHERE exam_id = ? AND sheet_serial = ? AND id != ? AND status != 'failed'", {exam_id, serial, paper_id}).is_null())
        flags.push_back("duplicate_sheet");
    if (student_id.is_number() && !db.scalar("SELECT 1 FROM scanned_papers WHERE exam_id = ? AND student_id = ? AND id != ? AND status != 'failed'", {exam_id, student_id, paper_id}).is_null())
        flags.push_back("duplicate_student");
    return flags;
}

json Services::store_outcome(const json& paper, const json& exam, const Outcome& out) {
    const long long pid = paper["id"].get<long long>();
    const long long eid = exam["id"].get<long long>();
    if (!out.ok) {
        if (out.code == "internal") db.log("error", "scan", "Recognition crashed: " + out.message, {{"paper", pid}});
        db.execute("DELETE FROM recognized_answers WHERE paper_id = ?", {pid});
        db.execute("DELETE FROM results WHERE paper_id = ?", {pid});
        db.execute("UPDATE scanned_papers SET status = 'failed', error_message = ?, diagnostics_json = ?, flags_json = ?, processed_at = ? WHERE id = ?",
                   {out.message, "{}", json::array({out.code}).dump(), utcnow(), pid});
        db.log("warning", "scan", out.message, {{"paper", pid}, {"code", out.code}});
        return scan_paper(pid);
    }
    const SheetResult& result = out.result;
    std::vector<std::string> flags = result.warnings;
    const ReadParams params = read_params();
    const IdResult* sid_read = nullptr;
    for (const auto& i : result.ids) if (i.kind == "student_id") sid_read = &i;
    const std::string number = sid_read && sid_read->complete ? sid_read->value : "";
    const json student = !number.empty() ? match_student(number, eid) : json(nullptr);
    // Answer-key group: version bubbled on the sheet, the student's stage, or the shift chosen at import.
    const std::string vread = result.version ? result.version->value : "";
    const auto ids = group_ids(exam);
    auto in_ids = [&](const std::string& v) { return std::find(ids.begin(), ids.end(), v) != ids.end(); };
    const std::string kept = in_ids(str(paper["exam_version"])) ? str(paper["exam_version"]) : "";
    std::string exam_version;
    const std::string kb = key_by(exam);
    if (kb == "stage") { exam_version = !student.is_null() ? stage_group(str(student["stage"])) : ""; if (exam_version.empty()) exam_version = kept; if (!in_ids(exam_version)) exam_version.clear(); }
    else if (kb == "shift") exam_version = kept;
    else exam_version = in_ids(vread) ? vread : kept;
    if (ids.size() > 1 && exam_version.empty()) flags.push_back("version_missing");
    if (sid_read) {  // the layout has a student-ID grid
        if (number.empty()) flags.push_back("student_id_unreadable");
        else if (student.is_null()) flags.push_back("student_unknown");
        else if (student.contains("_not_enrolled")) flags.push_back("student_not_enrolled");
    }
    const bool auto_wrong = params.unclear_policy == "wrong";
    json diag = {{"rotation", result.rotation}, {"alignment_error_mm", result.alignment_error_mm}, {"skew_residual_mm", result.skew_residual_mm},
                 {"warnings", result.warnings}, {"ids", json::object()}, {"version", result.version ? json{{"value", result.version->value}, {"flag", result.version->flag}} : json(nullptr)}};
    for (const auto& i : result.ids) diag["ids"][i.kind] = {{"value", i.value}, {"complete", i.complete}, {"flags", i.flags}, {"confidence", i.confidence}};
    db.transaction([&] {
        db.execute("DELETE FROM recognized_answers WHERE paper_id = ?", {pid});
        for (const auto& a : result.answers)
            db.execute("INSERT INTO recognized_answers(paper_id, question_no, detected, fill_ratios_json, confidence, flag, final_answer, corrected) VALUES (?,?,?,?,?,?,?,0)",
                       {pid, a.question, a.detected, json(a.ratios).dump(), a.confidence, a.flag, auto_wrong && a.needs_review ? json("") : json(nullptr)});
        db.execute(R"(UPDATE scanned_papers SET status = 'pending', layout_ref = ?, sheet_serial = ?, student_number_read = ?,
                          student_id = ?, alignment_error_mm = ?, error_message = NULL, diagnostics_json = ?, processed_at = ?, reviewed_at = NULL,
                          exam_version = ?, version_read = ? WHERE id = ?)",
                   {exam["layout_ref"], nullptr, sid_read ? json(sid_read->value) : json(nullptr), student.is_null() ? json(nullptr) : student["id"], result.alignment_error_mm,
                    diag.dump(), utcnow(), exam_version.empty() ? json(nullptr) : json(exam_version), vread.empty() ? json(nullptr) : json(vread), pid});
    });
    for (const auto& f : duplicate_flags(pid, eid, nullptr, student.is_null() ? json(nullptr) : student["id"])) flags.push_back(f);
    bool any_review = false;
    for (const auto& a : result.answers) any_review = any_review || a.needs_review;
    const bool needs_review = (!auto_wrong && any_review) || !flags.empty();
    std::sort(flags.begin(), flags.end());
    flags.erase(std::unique(flags.begin(), flags.end()), flags.end());
    db.execute("UPDATE scanned_papers SET status = ?, flags_json = ? WHERE id = ?", {needs_review ? "needs_review" : "processed", json(flags).dump(), pid});
    grade_paper(pid);
    return scan_paper(pid);
}

// ---------------------------------------------------------------- queries
json Services::scan_list(long long exam_id, const std::string& status) {
    std::string sql = R"(SELECT p.id, p.source_file, p.original_name, p.page_index, p.status, p.sheet_serial, p.student_number_read, p.student_id,
                                p.exam_version, p.version_read, p.alignment_error_mm, p.error_message, p.flags_json, p.processed_at, p.created_at,
                                s.full_name, s.student_number, r.score, r.percentage, r.grade,
                                (SELECT COUNT(*) FROM recognized_answers a WHERE a.paper_id = p.id AND a.final_answer IS NULL AND a.flag = 'ambiguous') AS unresolved
                         FROM scanned_papers p LEFT JOIN students s ON s.id = p.student_id LEFT JOIN results r ON r.paper_id = p.id
                         WHERE p.exam_id = ?)";
    json args = json::array({exam_id});
    if (!status.empty()) { sql += " AND p.status = ?"; args.push_back(status); }
    json rows = db.all(sql + " ORDER BY p.id", args);
    for (auto& r : rows) {
        const std::string ft = str(r["flags_json"]);
        r["flags"] = json::parse(ft.empty() ? "[]" : ft);
        r.erase("flags_json");
        const std::string orig = str(r["original_name"]);
        r["file_name"] = !orig.empty() ? orig : path_to_utf8(path_from_utf8(str(r["source_file"])).filename());
        r.erase("original_name");
    }
    return rows;
}

json Services::scan_paper(long long paper_id) {
    json paper = db.one("SELECT p.*, s.full_name, s.student_number FROM scanned_papers p LEFT JOIN students s ON s.id = p.student_id WHERE p.id = ?", {paper_id});
    if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
    const std::string ft = str(paper["flags_json"]), dt = str(paper["diagnostics_json"]);
    paper["flags"] = json::parse(ft.empty() ? "[]" : ft);
    paper["diagnostics"] = dt.empty() ? json(nullptr) : json::parse(dt);
    paper.erase("flags_json");
    paper.erase("diagnostics_json");
    json answers = db.all("SELECT * FROM recognized_answers WHERE paper_id = ? ORDER BY question_no", {paper_id});
    const json exam = exam_row(paper["exam_id"].get<long long>());
    paper["version_letters"] = group_ids(exam);
    paper["key_by"] = key_by(exam);
    const json pv = paper_version(paper, exam);
    const json keys = key_rows(exam["id"].get<long long>(), pv.is_null() ? "A" : pv.get<std::string>());
    for (auto& a : answers) {
        a["ratios"] = json::parse(str(a["fill_ratios_json"]));
        a.erase("fill_ratios_json");
        const std::string qk = std::to_string(a["question_no"].get<long long>());
        a["key"] = keys.contains(qk) ? keys[qk]["correct"] : json("");
    }
    return {{"paper", paper}, {"answers", answers}, {"result", db.one("SELECT * FROM results WHERE paper_id = ?", {paper_id})}};
}

// ---------------------------------------------------------------- review
json Services::scan_review(long long paper_id, const json& answers, const json& student_number, bool approve, const json& version) {
    const json paper = db.one("SELECT * FROM scanned_papers WHERE id = ?", {paper_id});
    if (paper.is_null()) throw ServiceError("not_found", "Paper not found");
    const std::string status = str(paper["status"]);
    if (status == "failed" || status == "pending") throw ServiceError("invalid_state", "Process the paper successfully before reviewing it");
    const json exam = exam_row(paper["exam_id"].get<long long>());
    const long long eid = exam["id"].get<long long>();
    const json layout = exam_layout(exam);
    std::map<long long, size_t> n_opts;
    for (const auto& q : layout["answers"]) n_opts[q["question"].get<long long>()] = q["options"].size();
    const auto gids = group_ids(exam);
    auto in_ids = [&](const std::string& v) { return std::find(gids.begin(), gids.end(), v) != gids.end(); };

    db.transaction([&] {
        if (answers.is_object())
            for (auto it = answers.begin(); it != answers.end(); ++it) {
                const long long q = std::atoll(it.key().c_str());
                std::set<char> set;
                for (char ch : str(it.value())) set.insert(static_cast<char>(std::toupper(static_cast<unsigned char>(ch))));
                const std::string letters(set.begin(), set.end());
                bool bad = !n_opts.count(q);
                if (!bad) for (char ch : letters) if (ch < 'A' || static_cast<size_t>(ch - 'A') >= n_opts[q]) bad = true;
                if (bad) throw ServiceError("validation", "Invalid answer for question " + std::to_string(q));
                const json row = db.one("SELECT detected, flag FROM recognized_answers WHERE paper_id = ? AND question_no = ?", {paper_id, q});
                const int corrected = row.is_null() || str(row["flag"]) == "ambiguous" || str(row["detected"]) != letters ? 1 : 0;
                db.execute("UPDATE recognized_answers SET final_answer = ?, corrected = ? WHERE paper_id = ? AND question_no = ?", {letters, corrected, paper_id, q});
            }
        if (student_number.is_string()) {
            std::string number = str(student_number);
            const auto b = number.find_first_not_of(" \t\r\n");
            number = b == std::string::npos ? "" : number.substr(b, number.find_last_not_of(" \t\r\n") - b + 1);
            const json st = number.empty() ? json(nullptr) : match_student(number, eid);
            if (!number.empty() && st.is_null()) throw ServiceError("validation", "No registered student has number " + number);
            db.execute("UPDATE scanned_papers SET student_id = ?, student_number_read = COALESCE(student_number_read, ?) WHERE id = ?",
                       {st.is_null() ? json(nullptr) : st["id"], number, paper_id});
        }
        if (version.is_string()) {
            std::string v = str(version).substr(0, 1);
            for (auto& c : v) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
            if (!v.empty() && !in_ids(v)) throw ServiceError("validation", "This examination has no version " + v);
            db.execute("UPDATE scanned_papers SET exam_version = ? WHERE id = ?", {v.empty() ? json(nullptr) : json(v), paper_id});
        } else if (student_number.is_string() && key_by(exam) == "stage") {
            const json st2 = db.one("SELECT s.stage FROM scanned_papers p JOIN students s ON s.id = p.student_id WHERE p.id = ?", {paper_id});
            const std::string g = st2.is_null() ? "" : stage_group(str(st2["stage"]));
            if (in_ids(g)) db.execute("UPDATE scanned_papers SET exam_version = ? WHERE id = ?", {g, paper_id});
        }
        if (approve) {
            if (gids.size() > 1 && db.scalar("SELECT exam_version FROM scanned_papers WHERE id = ?", {paper_id}).is_null())
                throw ServiceError("no_version", "Choose which version (form) of the exam this paper is");
            const long long unresolved = db.scalar("SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND flag = 'ambiguous' AND final_answer IS NULL", {paper_id}).get<long long>();
            if (unresolved) throw ServiceError("unresolved", std::to_string(unresolved) + " ambiguous answers still need a decision");
            db.execute("UPDATE recognized_answers SET final_answer = COALESCE(final_answer, detected) WHERE paper_id = ?", {paper_id});
            db.execute("UPDATE scanned_papers SET status = 'approved', reviewed_at = ? WHERE id = ?", {utcnow(), paper_id});
        }
    });
    // Re-evaluate duplicate-student flags with the confirmed student.
    const json p2 = db.one("SELECT * FROM scanned_papers WHERE id = ?", {paper_id});
    std::set<std::string> flags;
    static const std::set<std::string> reset = {"duplicate_student", "student_unknown", "student_id_unreadable", "student_not_enrolled", "version_missing"};
    for (const auto& f : json::parse(str(p2["flags_json"]).empty() ? "[]" : str(p2["flags_json"]))) if (!reset.count(str(f))) flags.insert(str(f));
    if (gids.size() > 1 && p2["exam_version"].is_null()) flags.insert("version_missing");
    for (const auto& f : duplicate_flags(paper_id, eid, nullptr, p2["student_id"])) flags.insert(f);
    if (p2["student_id"].is_null()) flags.insert("student_unknown");
    db.execute("UPDATE scanned_papers SET flags_json = ? WHERE id = ?", {json(flags).dump(), paper_id});
    grade_paper(paper_id);
    return scan_paper(paper_id);
}

json Services::scan_delete(const std::vector<long long>& ids) {
    db.transaction([&] { for (auto p : ids) db.execute("DELETE FROM scanned_papers WHERE id = ?", {p}); });
    return {{"deleted", ids.size()}};
}

json Services::scan_approve(long long exam_id, const std::vector<long long>* paper_ids) {
    const json exam = exam_row(exam_id);
    json rows = db.all("SELECT id, student_id, status, exam_version FROM scanned_papers WHERE exam_id = ? AND status = 'needs_review'", {exam_id});
    std::set<long long> wanted;
    if (paper_ids) wanted.insert(paper_ids->begin(), paper_ids->end());
    json approved = json::array(), skipped = json::array();
    for (const auto& r : rows) {
        const long long id = r["id"].get<long long>();
        if (paper_ids && !wanted.count(id)) continue;
        if (db.scalar("SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND flag = 'ambiguous' AND final_answer IS NULL", {id}).get<long long>())
            skipped.push_back({{"id", id}, {"reason", "unresolved"}});
        else if (r["student_id"].is_null()) skipped.push_back({{"id", id}, {"reason", "no_student"}});
        else if (group_ids(exam).size() > 1 && r["exam_version"].is_null()) skipped.push_back({{"id", id}, {"reason", "no_version"}});
        else { scan_review(id, nullptr, nullptr, true); approved.push_back(id); }
    }
    return {{"approved", approved}, {"skipped", skipped}};
}

json Services::scan_rematch(long long exam_id) {
    exam_row(exam_id);
    const ReadParams params = read_params();
    long long matched = 0;
    for (const auto& p : db.all("SELECT * FROM scanned_papers WHERE exam_id = ? AND status IN ('processed', 'needs_review')", {exam_id})) {
        const long long id = p["id"].get<long long>();
        const std::string number = str(p["student_number_read"]);
        std::set<std::string> flags;
        for (const auto& f : json::parse(str(p["flags_json"]).empty() ? "[]" : str(p["flags_json"]))) if (f != "student_unknown" && f != "student_not_enrolled") flags.insert(str(f));
        if (flags.count("student_id_unreadable") || number.empty() || number.find('?') != std::string::npos) continue;
        if (!p["student_id"].is_null()) {
            const json cur = db.scalar("SELECT student_number FROM students WHERE id = ?", {p["student_id"]});
            if (!p["reviewed_at"].is_null() || (cur.is_string() && lstrip_zeros(str(cur)) != lstrip_zeros(number))) continue;  // chosen by hand
        }
        const json st = match_student(number, exam_id);
        if (st.is_null()) flags.insert("student_unknown");
        else if (st.contains("_not_enrolled")) flags.insert("student_not_enrolled");
        const long long open = db.scalar(R"(SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND final_answer IS NULL
                                           AND (flag = 'ambiguous' OR (flag = 'ok' AND confidence < ?)))", {id, params.review_confidence}).get<long long>();
        db.execute("UPDATE scanned_papers SET student_id = ?, flags_json = ?, status = ? WHERE id = ?",
                   {st.is_null() ? json(nullptr) : st["id"], json(flags).dump(), !flags.empty() || open ? "needs_review" : "processed", id});
        if (!st.is_null()) ++matched;
        grade_paper(id);
    }
    return {{"matched", matched}};
}

json Services::scan_apply_unclear(long long exam_id) {
    exam_row(exam_id);
    const ReadParams params = read_params();
    const std::string unclear = "(flag = 'ambiguous' OR (flag = 'ok' AND confidence < ?))";
    long long changed = 0;
    for (const auto& p : db.all("SELECT * FROM scanned_papers WHERE exam_id = ? AND status IN ('processed', 'needs_review')", {exam_id})) {
        const long long id = p["id"].get<long long>();
        long long n = 0;
        db.transaction([&] {
            if (params.unclear_policy == "wrong")
                n = db.execute("UPDATE recognized_answers SET final_answer = '' WHERE paper_id = ? AND final_answer IS NULL AND " + unclear, {id, params.review_confidence});
            else
                n = db.execute("UPDATE recognized_answers SET final_answer = NULL WHERE paper_id = ? AND final_answer = '' AND corrected = 0 AND " + unclear, {id, params.review_confidence});
            const long long open = db.scalar("SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND final_answer IS NULL AND " + unclear, {id, params.review_confidence}).get<long long>();
            const json flags = json::parse(str(p["flags_json"]).empty() ? "[]" : str(p["flags_json"]));
            db.execute("UPDATE scanned_papers SET status = ? WHERE id = ?", {open || !flags.empty() ? "needs_review" : "processed", id});
        });
        if (n) { ++changed; grade_paper(id); }
    }
    return {{"papers_changed", changed}, {"policy", params.unclear_policy}};
}

json Services::scan_set_cells(long long paper_id, const json& answers, const json& student_number, const json& version) {
    scan_review(paper_id, answers.is_null() ? json::object() : answers, student_number, false, version);
    const long long eid = db.scalar("SELECT exam_id FROM scanned_papers WHERE id = ?", {paper_id}).get<long long>();
    const std::vector<long long> only = {paper_id};
    return scan_grid(eid, &only)["rows"][0];
}

json Services::scan_grid(long long exam_id, const std::vector<long long>* paper_ids) {
    const json exam = exam_row(exam_id);
    const json layout = exam_layout(exam);
    const ReadParams params = read_params();
    const auto letters = group_ids(exam);
    json vkeys = json::object();
    for (const auto& v : letters) vkeys[v] = key_rows(exam_id, v);
    json questions = json::array();
    for (const auto& q : layout["answers"]) {
        const std::string qk = std::to_string(q["question"].get<long long>());
        questions.push_back({{"q", q["question"]}, {"options", q["options"].size()}, {"key", vkeys["A"].contains(qk) ? vkeys["A"][qk]["correct"] : json("")}});
    }
    json papers = scan_list(exam_id);
    std::map<long long, std::map<long long, json>> answers;
    if (paper_ids) {
        std::set<long long> want(paper_ids->begin(), paper_ids->end());
        json kept = json::array();
        for (const auto& p : papers) if (want.count(p["id"].get<long long>())) kept.push_back(p);
        papers = kept;
    }
    json rows = json::array();
    if (paper_ids) {
        if (!papers.empty()) {
            json ids = json::array();
            for (const auto& p : papers) ids.push_back(p["id"]);
            rows = db.all("SELECT * FROM recognized_answers WHERE paper_id IN (" + place(ids.size()) + ")", ids);
        }
    } else {
        rows = db.all("SELECT a.* FROM recognized_answers a JOIN scanned_papers p ON p.id = a.paper_id WHERE p.exam_id = ?", {exam_id});
    }
    for (const auto& r : rows) answers[r["paper_id"].get<long long>()][r["question_no"].get<long long>()] = r;
    auto argmax = [](const json& ratios) { size_t b = 0; for (size_t i = 1; i < ratios.size(); ++i) if (ratios[i].get<double>() > ratios[b].get<double>()) b = i; return b; };
    json out_rows = json::array();
    for (const auto& p : papers) {
        json cells = json::array();
        const auto& pa = answers[p["id"].get<long long>()];
        for (const auto& q : questions) {
            const auto it = pa.find(q["q"].get<long long>());
            if (it == pa.end()) { cells.push_back({{"v", nullptr}, {"k", "none"}}); continue; }
            const json& r = it->second;
            const std::string flag = str(r["flag"]);
            const bool unclear_read = flag == "ambiguous" || (flag == "ok" && num(r["confidence"]) < params.review_confidence);
            json v;
            std::string kind;
            if (!r["final_answer"].is_null()) {
                v = r["final_answer"];
                const std::string fv = str(v);
                kind = num(r["corrected"]) != 0 ? "edited" : fv.empty() ? "blank" : fv.size() > 1 ? "multiple" : "ok";
                if (kind == "blank" && unclear_read) {  // decided automatically ("count unclear as wrong")
                    const json ratios = json::parse(str(r["fill_ratios_json"]));
                    const std::string det = str(r["detected"]);
                    cells.push_back({{"v", ""}, {"k", "blank"}, {"u", 1}, {"c", !det.empty() ? det : std::string(1, "ABCDE"[ratios.empty() ? 0 : argmax(ratios)])}});
                    continue;
                }
            } else if (flag == "ambiguous") { v = nullptr; kind = "unclear"; }
            else {
                v = r["detected"];
                kind = flag == "blank" ? "blank" : flag == "multiple" ? "multiple" : "ok";
                if (kind == "ok" && num(r["confidence"]) < params.review_confidence) kind = "unclear";
            }
            json cell = {{"v", v}, {"k", kind}};
            if (flag == "ambiguous" && r["final_answer"].is_null()) {
                const json ratios = json::parse(str(r["fill_ratios_json"]));
                cell["c"] = ratios.empty() ? "" : std::string(1, "ABCDE"[argmax(ratios)]);
            }
            cells.push_back(cell);
        }
        std::string id_problem;
        for (const auto& f : p["flags"]) { const std::string fs = str(f); if (fs.rfind("student_", 0) == 0 || fs == "duplicate_student") { id_problem = fs; break; } }
        json row = json::object();
        for (const char* k : {"id", "status", "flags", "file_name", "page_index", "student_number_read", "student_id", "full_name", "student_number", "score",
                              "percentage", "grade", "error_message", "sheet_serial", "exam_version"}) row[k] = p[k];
        row["id_problem"] = id_problem.empty() ? json(nullptr) : json(id_problem);
        row["cells"] = cells;
        out_rows.push_back(row);
    }
    json keys = json::object();
    for (const auto& v : letters) {
        json m = json::object();
        for (auto it = vkeys[v].begin(); it != vkeys[v].end(); ++it) m[it.key()] = it.value()["correct"];
        keys[v] = m;
    }
    return {{"exam_id", exam_id}, {"questions", questions}, {"rows", out_rows}, {"versions", letters}, {"key_by", key_by(exam)}, {"keys", keys}};
}

}  // namespace uniomr
